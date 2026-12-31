//! A [`RestoreService`] over a real live database, with a fake host, a scriptable hook and a clock that can act.

#![allow(dead_code)]

use std::collections::BTreeMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use harvey_core::backup::restore::{
    AlwaysLocal, CloudDownload, Paused, RestoreFuture, RestoreHook, RestoreHost, RestoreParts,
    RestorePreview, RestoreRegistry, RestoreService, RestoreSource,
};
use harvey_core::backup::{BackupKey, BackupRunner, FakeKeyStore, FakePlatform, KeyStore};
use harvey_core::{Clock, CoreError, Ctx, FakeClock, UtcInstant};
use harvey_db::connect::{DbConfig, user_version};
use harvey_db::time::TimeZone;
use harvey_db::{
    DataDir, Db, LATEST_SCHEMA_VERSION, ManagedDb, OpenRole, Recovery, RetryPolicy, migrate,
    recover,
};
use sha2::{Digest, Sha256};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{AssertSqlSafe, ConnectOptions, Executor, SqliteConnection};
use tokio::sync::Semaphore;

use crate::backup_common::{APP, Fixture, T0, active};

pub const LATEST: u32 = LATEST_SCHEMA_VERSION;
pub const COUNTER: &str = "test.counter";
pub const FAILED: CoreError = CoreError::Conflict { key: "test.hook" };

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Event {
    Paused,
    PoolsClosed,
    Restored,
    Maintenance(bool),
    RestartRequired,
    Resumed,
}

pub type Events = Arc<Mutex<Vec<Event>>>;

/// The whole sequence of a commit that ends well.
pub const FULL: [Event; 6] = [
    Event::Paused,
    Event::Maintenance(true),
    Event::PoolsClosed,
    Event::Restored,
    Event::Maintenance(false),
    Event::Resumed,
];

/// The one of a commit that fails under the lock.
pub const FAILED_UNDER_LOCK: [Event; 5] = [
    Event::Paused,
    Event::Maintenance(true),
    Event::PoolsClosed,
    Event::Maintenance(false),
    Event::Resumed,
];

pub struct FakeHost {
    pub dir: DataDir,
    pub events: Events,
    pub refuse: Mutex<Option<CoreError>>,
    /// `pause` waits for a permit: none left holds a commit at its first step.
    pub gate: Semaphore,
}

struct Resume(Events);

impl Drop for Resume {
    fn drop(&mut self) {
        self.0.lock().unwrap().push(Event::Resumed);
    }
}

impl RestoreHost for FakeHost {
    fn pause(&self) -> RestoreFuture<'_, Paused> {
        Box::pin(async move {
            let _permit = self.gate.acquire().await.unwrap();
            if let Some(error) = *self.refuse.lock().unwrap() {
                return Err(error);
            }
            self.events.lock().unwrap().push(Event::Paused);
            Ok(Box::new(Resume(Arc::clone(&self.events))) as Paused)
        })
    }

    fn close_pools(&self) -> RestoreFuture<'_, ()> {
        assert!(lock_held(&self.dir), "the pools close under the lock");
        self.events.lock().unwrap().push(Event::PoolsClosed);
        Box::pin(async { Ok(()) })
    }

    fn restored(&self) {
        assert!(!lock_held(&self.dir), "the database answers");
        self.events.lock().unwrap().push(Event::Restored);
    }

    fn maintenance_changed(&self, active: bool) {
        assert_eq!(lock_held(&self.dir), active);
        self.events.lock().unwrap().push(Event::Maintenance(active));
    }

    fn restart_required(&self) {
        self.events.lock().unwrap().push(Event::RestartRequired);
    }
}

pub fn lock_held(dir: &DataDir) -> bool {
    std::fs::File::open(dir.maintenance_lock()).is_ok_and(|f| f.try_lock_shared().is_err())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    BeforeCopy,
    LiveCounters,
    RaiseCounters,
    AfterRestore,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum How {
    Error,
    Panic,
    Hang,
}

type Action = Box<dyn FnMut() + Send>;

/// One numbering counter, kept in `settings`, and failures on demand.
#[derive(Default)]
pub struct TestHook {
    pub fail: Mutex<Option<(Step, How)>>,
    pub ran: Mutex<Vec<Step>>,
    /// Runs last in `raise_counters`.
    pub action: Mutex<Option<Action>>,
    /// Does nothing at all: the restored content is then exactly the backup's.
    pub quiet: AtomicBool,
    /// The mark key; the default one when `None`.
    pub key: Mutex<Option<&'static str>>,
}

impl TestHook {
    async fn step(&self, step: Step) -> Result<(), CoreError> {
        self.ran.lock().unwrap().push(step);
        let how = self.fail.lock().unwrap().filter(|(s, _)| *s == step);
        match how {
            None => Ok(()),
            Some((_, How::Error)) => Err(FAILED),
            Some((_, How::Panic)) => panic!("asked for by the test"),
            Some((_, How::Hang)) => std::future::pending().await,
        }
    }

    pub fn has_run(&self, step: Step) -> bool {
        self.ran.lock().unwrap().contains(&step)
    }
}

impl RestoreHook for TestHook {
    fn name(&self) -> &'static str {
        "test"
    }

    fn before_copy<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
        prepared: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            if self.quiet.load(Ordering::SeqCst) {
                return Ok(());
            }
            // Read-only, as documented.
            assert!(live.execute("DELETE FROM settings").await.is_err());
            // Of the prepared copy, which is at this build's schema.
            assert!(counter(prepared).await >= 0);
            self.step(Step::BeforeCopy).await
        })
    }

    fn live_counters<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, Vec<(String, i64)>> {
        Box::pin(async move {
            if self.quiet.load(Ordering::SeqCst) {
                return Ok(Vec::new());
            }
            self.step(Step::LiveCounters).await?;
            let key = self.key.lock().unwrap().unwrap_or(COUNTER);
            Ok(vec![(key.to_owned(), counter(live).await)])
        })
    }

    fn raise_counters<'a>(
        &'a self,
        prepared: &'a mut SqliteConnection,
        marks: &'a BTreeMap<String, i64>,
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            if self.quiet.load(Ordering::SeqCst) {
                return Ok(());
            }
            let raised = counter(prepared).await.max(marks[COUNTER]);
            prepared.execute(AssertSqlSafe(set_counter(raised))).await?;
            if let Some(action) = &mut *self.action.lock().unwrap() {
                action();
            }
            self.step(Step::RaiseCounters).await
        })
    }

    fn after_restore<'a>(&'a self, ctx: &'a Ctx) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            assert!(!lock_held(ctx.db().data_dir()));
            self.step(Step::AfterRestore).await
        })
    }
}

pub fn set_counter(n: i64) -> String {
    format!(
        "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
         SELECT '{COUNTER}', '{n}', 't', 't', id, id FROM user WHERE true \
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json"
    )
}

pub async fn counter(c: &mut SqliteConnection) -> i64 {
    sqlx::query_scalar(
        "SELECT coalesce(max(CAST(value_json AS INTEGER)), 0) FROM settings WHERE key = ?",
    )
    .bind(COUNTER)
    .fetch_one(c)
    .await
    .unwrap()
}

/// A [`FakeClock`] that runs `act` at each `now()` once armed.
#[derive(Clone)]
pub struct ActingClock {
    pub inner: FakeClock,
    pub armed: Arc<AtomicBool>,
    pub act: Arc<Mutex<Option<Action>>>,
}

impl fmt::Debug for ActingClock {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ActingClock")
    }
}

impl Clock for ActingClock {
    fn now(&self) -> UtcInstant {
        if self.armed.load(Ordering::SeqCst)
            && let Some(act) = &mut *self.act.lock().unwrap()
        {
            act();
        }
        self.inner.now()
    }

    fn time_zone(&self) -> TimeZone {
        self.inner.time_zone()
    }
}

pub struct Env {
    pub fx: Fixture,
    pub clock: ActingClock,
    pub host: Arc<FakeHost>,
    pub hook: Arc<TestHook>,
    pub platform: Arc<FakePlatform>,
    /// The backups to the folder, over the same service. No folder is set.
    pub runner: BackupRunner,
    pub svc: RestoreService,
}

/// SQLite's own wait. Long enough for a loaded machine, short enough for the tests that wait it out.
const BUSY: Duration = Duration::from_millis(500);

pub fn config(dir: &DataDir) -> DbConfig {
    DbConfig {
        busy_timeout: BUSY,
        retry: RetryPolicy {
            max_retries: 1,
            ..RetryPolicy::default()
        },
        ..DbConfig::new(
            dir.clone(),
            OpenRole::App {
                latest_version: LATEST,
            },
        )
    }
}

impl Env {
    pub async fn new() -> Self {
        Self::with(RestoreRegistry::default(), Arc::new(AlwaysLocal)).await
    }

    /// `registry` gets the [`TestHook`] too.
    pub async fn with(registry: RestoreRegistry, cloud: Arc<dyn CloudDownload>) -> Self {
        let fx = Fixture::new();
        fx.migrated(LATEST).await.close().await;
        Self::over(fx, registry, cloud)
    }

    pub fn over(fx: Fixture, mut registry: RestoreRegistry, cloud: Arc<dyn CloudDownload>) -> Self {
        let clock = ActingClock {
            inner: fx.clock.clone(),
            armed: Arc::default(),
            act: Arc::default(),
        };
        let host = Arc::new(FakeHost {
            dir: fx.dir.clone(),
            events: Events::default(),
            refuse: Mutex::default(),
            gate: Semaphore::new(1),
        });
        let hook = Arc::new(TestHook::default());
        registry.register_hook(Arc::clone(&hook) as _);
        let platform = Arc::new(FakePlatform::new());
        let runner = fx.runner(Arc::clone(&platform) as _, |_| {});
        let svc = RestoreService::new(RestoreParts {
            config: config(&fx.dir),
            backup: fx.svc.clone(),
            clock: Arc::new(clock.clone()),
            host: Arc::clone(&host) as _,
            locator: Arc::new(runner.clone()),
            cloud,
            registry,
        });
        Self {
            fx,
            clock,
            host,
            hook,
            platform,
            runner,
            svc,
        }
    }

    pub fn root(&self) -> &Path {
        self.fx.root.path()
    }

    pub fn live(&self) -> PathBuf {
        self.fx.dir.database()
    }

    /// Runs `sql` on the live database.
    pub async fn exec(&self, sql: &str) {
        exec(&self.live(), sql).await;
    }

    pub async fn live_conn(&self) -> SqliteConnection {
        conn(&self.live()).await
    }

    /// A backup of the live database, as a file outside the data directory.
    pub async fn backup(&self) -> PathBuf {
        self.save(&self.fx).await
    }

    async fn save(&self, fx: &Fixture) -> PathBuf {
        let db = Db::open(DbConfig::new(
            fx.dir.clone(),
            OpenRole::Client {
                expected_version: version(&fx.dir.database()).await,
            },
        ))
        .await
        .unwrap();
        let backup = fx.svc.snapshot_encrypted(APP, &db).await.unwrap();
        db.close().await;
        let path = self.root().join("b.harvey-backup");
        std::fs::copy(backup.path(), &path).unwrap();
        path
    }

    /// A backup of another database, at schema `version` and changed by `sql`, with this Mac's key.
    pub async fn backup_of(&self, version: u32, sql: &str) -> PathBuf {
        let key = self.fx.svc.ensure_key(APP).await.unwrap();
        self.backup_with(version, sql, &key).await
    }

    /// The same with another Mac's `key`.
    pub async fn backup_with(&self, version: u32, sql: &str, key: &BackupKey) -> PathBuf {
        let keys = Arc::new(FakeKeyStore::new());
        keys.store(key).unwrap();
        let other = Fixture::build(active(key.id().as_str()), Arc::clone(&keys), keys);
        other.migrated(version).await.close().await;
        exec(&other.dir.database(), sql).await;
        self.save(&other).await
    }

    pub fn pick(&self, path: &Path) -> RestoreSource {
        let token = self.svc.begin_pick(APP).unwrap().picked(path.to_owned());
        RestoreSource::Picked { token }
    }

    pub async fn prepare(&self, path: &Path) -> Result<RestorePreview, CoreError> {
        self.svc.prepare(APP, self.pick(path), |_| {}).await
    }

    pub async fn prepared(&self, path: &Path) -> String {
        self.prepare(path).await.unwrap().prepared_id.to_string()
    }

    pub async fn commit(&self, id: &str) -> Result<(), CoreError> {
        self.svc.commit(APP, id).await
    }

    pub fn take_events(&self) -> Vec<Event> {
        std::mem::take(&mut *self.host.events.lock().unwrap())
    }

    pub fn safety_copies(&self) -> Vec<PathBuf> {
        self.fx.safety_copies()
    }

    /// Waits for the threads of a cancelled prepare to let go.
    pub async fn assert_no_plaintext(&self) {
        for _ in 0..500 {
            if self.fx.temp_files() == 0 {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("plaintext left in tmp/");
    }

    pub async fn row(&self) -> (String, i64) {
        row(&self.live()).await
    }
}

/// The next start of the app. Returns what it found, once the database answers.
pub async fn start(dir: &DataDir) -> Recovery {
    let clock: Arc<dyn Clock> = Arc::new(FakeClock::new(T0));
    let db = Db::open(config(dir)).await.unwrap();
    migrate::run(&db, &migrate::NoopHooks).await.unwrap();
    let found = recover(&db, clock).await.unwrap();
    db.close().await;
    let managed = ManagedDb::open(config(dir)).await.unwrap();
    managed.check().await.unwrap();
    managed.close().await;
    found
}

pub async fn conn(path: &Path) -> SqliteConnection {
    SqliteConnectOptions::new()
        .filename(path)
        .busy_timeout(Duration::from_secs(5))
        // The SQL of the tests holds values, and one test reads the logs.
        .disable_statement_logging()
        .connect()
        .await
        .unwrap()
}

pub async fn exec(path: &Path, sql: &str) {
    use sqlx::Connection;
    let mut c = conn(path).await;
    c.execute(AssertSqlSafe(sql.to_owned())).await.unwrap();
    c.close().await.unwrap();
}

pub async fn number(path: &Path, sql: &str) -> i64 {
    sqlx::query_scalar(AssertSqlSafe(sql.to_owned()))
        .fetch_one(&mut conn(path).await)
        .await
        .unwrap()
}

pub async fn version(path: &Path) -> u32 {
    user_version(&mut conn(path).await).await.unwrap()
}

pub async fn row(path: &Path) -> (String, i64) {
    sqlx::query_as("SELECT state, generation FROM maintenance WHERE id = 1")
        .fetch_one(&mut conn(path).await)
        .await
        .unwrap()
}

/// `n` people and as many `change_log` rows, all named after `tag`.
pub fn people(tag: &str, n: u32) -> String {
    format!(
        "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {n}) \
         INSERT INTO person (id, last_name, search_name, created_at, updated_at, created_by, updated_by) \
         SELECT '{tag}' || i, '{tag} ' || i, '{tag}', 't', 't', u.id, u.id FROM n, user u; {}",
        changes(tag, n)
    )
}

pub fn changes(tag: &str, n: u32) -> String {
    format!(
        "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {n}) \
         INSERT INTO change_log (entity, entity_id, action, source, user_id, at) \
         SELECT '{tag}', i, 'create', 'app', u.id, 't' FROM n, user u;"
    )
}

/// Row count and SHA-256 of every table, and of the schema. Not `maintenance`, which every commit changes.
pub type Content = BTreeMap<String, (usize, String)>;

pub async fn content(path: &Path) -> Content {
    let mut c = conn(path).await;
    let mut out = Content::new();
    let mut add = |name: String, rows: Vec<String>| {
        let hash = Sha256::digest(rows.join("\n").as_bytes());
        let hex = hash.iter().map(|b| format!("{b:02x}")).collect();
        out.insert(name, (rows.len(), hex));
    };
    let schema = sqlx::query_scalar(
        "SELECT type || name || coalesce(sql, '') FROM sqlite_schema ORDER BY type, name",
    )
    .fetch_all(&mut c)
    .await
    .unwrap();
    add("(schema)".to_owned(), schema);
    let tables: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' \
         AND name NOT IN ('maintenance', 'sqlite_schema')",
    )
    .fetch_all(&mut c)
    .await
    .unwrap();
    for table in tables {
        let columns: String = sqlx::query_scalar(
            "SELECT group_concat('quote(\"' || name || '\")', ' || ''|'' || ') FROM pragma_table_info(?)",
        )
        .bind(&table)
        .fetch_one(&mut c)
        .await
        .unwrap();
        let rows = sqlx::query_scalar(AssertSqlSafe(format!(
            "SELECT {columns} FROM \"{table}\" ORDER BY 1"
        )))
        .fetch_all(&mut c)
        .await
        .unwrap();
        add(table, rows);
    }
    out
}
