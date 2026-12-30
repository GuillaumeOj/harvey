//! `harvey-writer`: one stand-in process of the multi-process concurrency harness (spec #38 §1,
//! `docs/testing-concurrency.md`).
//!
//! It opens the live database through the real factory (`ManagedDb::open`, `check()` before each operation) and
//! writes through the real mutation pipeline (`Ctx::write` + `WriteTx::record`). One mode per `--scenario`; a
//! summary JSON line on stdout ([`protocol::Summary`]), logs on stderr. Test code only: built with `test-util` and
//! `migrate`.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use harvey_core::backup::restore::{
    AlwaysLocal, NoBackupList, Paused, RestoreFuture, RestoreHook, RestoreHost, RestoreParts,
    RestoreRegistry, RestoreService, RestoreSource,
};
use harvey_core::backup::{BackupService, FakeKeyStore};
use harvey_core::migrate::{HookFuture, MigrationHooks, MigrationOutcome, NoopHooks, run_with};
use harvey_core::settings::{DeviceStore, REGISTRY, SettingsService};
use harvey_core::{
    Actor, Change, Clock, CoreError, Ctx, Id, SEEDED_USER_ID, Source, SystemClock, UtcInstant,
};
use harvey_db::{
    DataDir, Db, DbConfig, DbError, Generation, MaintenanceHooks, ManagedDb, OpenRole,
};
use serde_json::{Map, Value, json};
use sqlx::{Row as _, SqliteConnection};

#[path = "../concurrency/protocol.rs"]
mod protocol;

use protocol::{IN_TX_FILE, Outcome, ReadHold, SAFETY_DB_FILE, Snapshot, Summary};

const USAGE: &str = "usage: harvey-writer --data-dir <dir> --scenario <mode> [--role app|mcp|widget] \
[--schema-version <n>] [--ops <n>] [--duration-ms <ms>] [--rate <ops/s>] [--burst <k>] [--seed <u64>] \
[--writer-id <text>] [--go-file <path>] [--stop-file <path>] [--hold-ms <ms>] [--delay-ms <ms>] [--gap-ms <ms>]";

/// Sleep after a `Maintenance` refusal before trying the same `seq` again.
const MAINTENANCE_BACKOFF: Duration = Duration::from_millis(20);
/// Sleep after any other failed operation.
const ERROR_BACKOFF: Duration = Duration::from_millis(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Setup,
    Write,
    ReadHold,
    MaintainMigrate,
    Restore,
    Crash,
}

impl Mode {
    fn parse(s: &str) -> Option<Self> {
        match s {
            "setup" => Some(Self::Setup),
            "write" => Some(Self::Write),
            "read-hold" => Some(Self::ReadHold),
            "maintain-migrate" => Some(Self::MaintainMigrate),
            "restore" => Some(Self::Restore),
            "crash" => Some(Self::Crash),
            _ => None,
        }
    }

    /// The client-side modes, which run on a `ManagedDb` opened before the barrier.
    const fn is_client(self) -> bool {
        matches!(self, Self::Write | Self::ReadHold | Self::Crash)
    }
}

#[derive(Debug)]
struct Args {
    data_dir: PathBuf,
    mode: Mode,
    role: Source,
    schema_version: u32,
    ops: Option<u64>,
    duration: Option<Duration>,
    rate: u32,
    burst: u32,
    seed: u64,
    writer_id: String,
    go_file: Option<PathBuf>,
    stop_file: Option<PathBuf>,
    hold: Duration,
    delay: Duration,
    gap: Duration,
}

impl Args {
    /// The seeded user acting through this process's channel.
    const fn actor(&self) -> Actor {
        Actor {
            source: self.role,
            user_id: SEEDED_USER_ID,
        }
    }

    /// `App { latest_version }` for the app, `Client { expected_version }` for mcp and the widget.
    const fn open_role(&self) -> OpenRole {
        match self.role {
            Source::App => OpenRole::App {
                latest_version: self.schema_version,
            },
            Source::Mcp | Source::Widget => OpenRole::Client {
                expected_version: self.schema_version,
            },
        }
    }
}

/// Hand-rolled: every flag takes one value; an unknown flag, a missing value or a bad number is a usage error.
fn parse_args(mut raw: impl Iterator<Item = String>) -> Result<Args, String> {
    const FLAGS: [&str; 15] = [
        "--data-dir",
        "--scenario",
        "--role",
        "--schema-version",
        "--ops",
        "--duration-ms",
        "--rate",
        "--burst",
        "--seed",
        "--writer-id",
        "--go-file",
        "--hold-ms",
        "--delay-ms",
        "--stop-file",
        "--gap-ms",
    ];
    let mut map = BTreeMap::new();
    while let Some(flag) = raw.next() {
        if !FLAGS.contains(&flag.as_str()) {
            return Err(format!("unknown argument {flag}"));
        }
        let value = raw.next().ok_or_else(|| format!("{flag} needs a value"))?;
        map.insert(flag, value);
    }
    let text = |k: &str| map.get(k).cloned();
    let num = |k: &str| -> Result<Option<u64>, String> {
        text(k)
            .map(|v| v.parse().map_err(|_| format!("{k}: not a number")))
            .transpose()
    };
    let small = |k: &str| -> Result<Option<u32>, String> {
        num(k)?
            .map(|v| u32::try_from(v).map_err(|_| format!("{k}: too large")))
            .transpose()
    };
    let ms = |k: &str| num(k).map(|v| v.map(Duration::from_millis));
    let mode = text("--scenario").ok_or("--scenario is required")?;
    let mode = Mode::parse(&mode).ok_or_else(|| format!("unknown scenario {mode}"))?;
    // `Source` deserialises from its stored text: `app`, `mcp`, `widget`.
    let role: Source = match text("--role") {
        Some(r) => {
            serde_json::from_value(r.clone().into()).map_err(|_| format!("unknown role {r}"))?
        }
        None => Source::App,
    };
    Ok(Args {
        data_dir: text("--data-dir").ok_or("--data-dir is required")?.into(),
        mode,
        role,
        schema_version: small("--schema-version")?.unwrap_or(protocol::VERSION_N),
        ops: num("--ops")?,
        duration: ms("--duration-ms")?,
        rate: small("--rate")?.unwrap_or(0),
        burst: small("--burst")?.unwrap_or(1).max(1),
        seed: num("--seed")?.unwrap_or(1),
        writer_id: text("--writer-id").unwrap_or_else(|| role.as_str().to_owned()),
        go_file: text("--go-file").map(PathBuf::from),
        stop_file: text("--stop-file").map(PathBuf::from),
        hold: ms("--hold-ms")?.unwrap_or_default(),
        delay: ms("--delay-ms")?.unwrap_or_default(),
        gap: ms("--gap-ms")?.unwrap_or_default(),
    })
}

fn main() -> ExitCode {
    let args = match parse_args(std::env::args().skip(1)) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("harvey-writer: {e}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .expect("tokio runtime");
    let mut summary = Summary::new(&args.writer_id, args.role, args.seed);
    let result = rt.block_on(run(&args, &mut summary));
    // Also when the process ends before the barrier (an open error, a schema mismatch): the harness never waits on
    // a writer that is gone.
    signal_ready(&args);
    match result {
        Ok(()) => {
            println!(
                "{}",
                serde_json::to_string(&summary).expect("summary serialises")
            );
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("harvey-writer[{}]: {e}", args.writer_id);
            ExitCode::FAILURE
        }
    }
}

/// Connect (client modes), wait for the go file, run the mode; `elapsed_ms` counts from the go file.
async fn run(args: &Args, summary: &mut Summary) -> Result<(), String> {
    let data_dir = DataDir::from_path(&args.data_dir).map_err(|e| format!("data dir: {e}"))?;
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    let managed = if args.mode.is_client() {
        let config = DbConfig::new(data_dir.clone(), args.open_role());
        let Some(managed) = open_managed(config, summary).await? else {
            // Built for another schema version: reported, nothing to do.
            return Ok(());
        };
        summary.saw(managed.generation());
        Some(managed)
    } else {
        None
    };
    wait_for_go(args).await;
    let started = Instant::now();
    let result = match (args.mode, &managed) {
        (Mode::Setup | Mode::MaintainMigrate, _) => migrate(args, &data_dir, &clock, summary).await,
        (Mode::Restore, _) => restore(args, &data_dir, &clock, summary).await,
        (Mode::Write, Some(m)) => {
            write_loop(args, m, &clock, summary).await;
            Ok(())
        }
        (Mode::Crash, Some(m)) => {
            write_loop(args, m, &clock, summary).await;
            crash(args, m, &clock, summary.committed + 1).await
        }
        (Mode::ReadHold, Some(m)) => read_hold(args, m, &clock, summary).await,
        (Mode::Write | Mode::Crash | Mode::ReadHold, None) => {
            unreachable!("client modes open first")
        }
    };
    if let Some(m) = managed {
        m.close().await;
    }
    summary.elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    result
}

/// `ManagedDb::open` with the loop's rules: `Maintenance` is counted and retried, `SchemaMismatch` is counted and
/// gives `None`, anything else fails the process.
async fn open_managed(
    config: DbConfig,
    summary: &mut Summary,
) -> Result<Option<ManagedDb>, String> {
    loop {
        match ManagedDb::open(config.clone()).await {
            Ok(managed) => return Ok(Some(managed)),
            Err(DbError::Maintenance) => {
                summary.maintenance_rejections += 1;
                tokio::time::sleep(MAINTENANCE_BACKOFF).await;
            }
            Err(DbError::SchemaMismatch { .. }) => {
                summary.schema_mismatch += 1;
                return Ok(None);
            }
            Err(e) => return Err(format!("open: {e}")),
        }
    }
}

/// Writes the ready file ([`protocol::ready_file`]; no-op without `--go-file`). Idempotent.
fn signal_ready(args: &Args) {
    if let Some(go) = &args.go_file
        && let Err(e) = std::fs::write(protocol::ready_file(go, &args.writer_id), b"ready")
    {
        eprintln!("harvey-writer[{}]: ready file: {e}", args.writer_id);
    }
}

/// With `--go-file`: signals ready, then polls for the go file. Then sleeps `--delay-ms`.
async fn wait_for_go(args: &Args) {
    if let Some(go) = &args.go_file {
        signal_ready(args);
        while !go.exists() {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    }
    tokio::time::sleep(args.delay).await;
}

/// `setup` and `maintain-migrate`: the app migrates to `--schema-version` under the real maintenance hooks, holding
/// the lock at least `--hold-ms` before the migration transaction.
async fn migrate(
    args: &Args,
    data_dir: &DataDir,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) -> Result<(), String> {
    let db = open_app(data_dir, args.schema_version).await?;
    // Not on a new database: no `maintenance` row before the first migration.
    if let Some(g) = generation(&db).await {
        summary.saw(g);
    }
    let hooks = HoldHooks {
        inner: MaintenanceHooks::new(&db, Arc::clone(clock), &NoopHooks),
        hold: args.hold,
    };
    let outcome = run_with(&db, &hooks, &protocol::up_to(args.schema_version)).await;
    let generation_after = generation(&db).await;
    db.close().await;
    summary.outcome = Some(match outcome.map_err(|e| format!("migrate: {e}"))? {
        MigrationOutcome::UpToDate { version } => Outcome {
            from: version,
            to: version,
        },
        MigrationOutcome::Migrated { from, to, .. } => Outcome { from, to },
    });
    if let Some(g) = generation_after {
        summary.saw(g);
    }
    Ok(())
}

/// [`MaintenanceHooks`] plus a hook-free sleep after `acquire`: the hold is the test's knob, not the write path.
struct HoldHooks<'a> {
    inner: MaintenanceHooks<'a>,
    hold: Duration,
}

impl MigrationHooks for HoldHooks<'_> {
    fn acquire_maintenance(&self) -> HookFuture<'_> {
        Box::pin(async move {
            self.inner.acquire_maintenance().await?;
            tokio::time::sleep(self.hold).await;
            Ok(())
        })
    }

    fn pre_migration_snapshot<'a>(&'a self, db: &'a Db, from: u32, to: u32) -> HookFuture<'a> {
        self.inner.pre_migration_snapshot(db, from, to)
    }

    fn release_maintenance(&self) -> HookFuture<'_> {
        self.inner.release_maintenance()
    }
}

/// `restore`: the real restore engine, while the other processes write. A backup of the live database; `--gap-ms`
/// later, its prepare and its commit, which holds the lock `--hold-ms` between the safety copy and the copy into the
/// live database (generation + 1). Leaves the safety copy, decrypted, in [`SAFETY_DB_FILE`].
async fn restore(
    args: &Args,
    data_dir: &DataDir,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) -> Result<(), String> {
    let actor = args.actor();
    let settings = SettingsService::new(&REGISTRY, Arc::new(Device::default()));
    let backup = BackupService::new(
        data_dir.clone(),
        Arc::new(FakeKeyStore::new()),
        Arc::new(settings),
        Arc::clone(clock),
        "0.1.0",
    );
    let mut registry = RestoreRegistry::default();
    registry.register_hook(Arc::new(Hold(args.hold)));
    let service = RestoreService::new(RestoreParts {
        config: DbConfig::new(data_dir.clone(), args.open_role()),
        backup: backup.clone(),
        clock: Arc::clone(clock),
        host: Arc::new(Host),
        locator: Arc::new(NoBackupList),
        cloud: Arc::new(AlwaysLocal),
        registry,
    });

    let db = open_app(data_dir, args.schema_version).await?;
    if let Some(g) = generation(&db).await {
        summary.saw(g);
    }
    let made = backup
        .snapshot_encrypted(actor, &db)
        .await
        .map_err(|e| format!("backup: {e}"))?;
    tokio::time::sleep(args.gap).await;
    let pick = service
        .begin_pick(actor)
        .map_err(|e| format!("pick: {e}"))?;
    let token = pick.picked(made.path().to_owned());
    let preview = service
        .prepare(actor, RestoreSource::Picked { token }, |_| {})
        .await
        .map_err(|e| format!("prepare: {e}"))?;
    summary.committed = preview
        .record_counts
        .iter()
        .find(|r| r.table == "concurrency_item")
        .map_or(0, |r| u64::from(r.count));
    service
        .commit(actor, &preview.prepared_id.to_string())
        .await
        .map_err(|e| format!("commit: {e}"))?;
    if let Some(g) = generation(&db).await {
        summary.saw(g);
    }
    db.close().await;

    let mut copies =
        std::fs::read_dir(data_dir.snapshots_dir()).map_err(|e| format!("snapshots: {e}"))?;
    let (Some(Ok(copy)), None) = (copies.next(), copies.next()) else {
        return Err("not exactly one safety copy".to_owned());
    };
    let copy = File::open(copy.path()).map_err(|e| format!("safety copy: {e}"))?;
    let plain = backup
        .open_backup(actor, copy, None)
        .await
        .map_err(|e| format!("open safety copy: {e}"))?;
    std::fs::copy(plain.path(), args.data_dir.join(SAFETY_DB_FILE))
        .map_err(|e| format!("keep safety copy: {e}"))?;
    Ok(())
}

/// Keeps the maintenance going at the point where a write that slipped through would be lost: after the safety copy,
/// before the copy into the live database.
struct Hold(Duration);

impl RestoreHook for Hold {
    fn name(&self) -> &'static str {
        "hold"
    }

    fn before_copy<'a>(
        &'a self,
        _: &'a mut SqliteConnection,
        _: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async {
            tokio::time::sleep(self.0).await;
            Ok(())
        })
    }
}

/// The restoring process has no pool, feed nor window of its own.
struct Host;

impl RestoreHost for Host {
    fn pause(&self) -> RestoreFuture<'_, Paused> {
        Box::pin(async { Ok(Box::new(()) as Paused) })
    }

    fn close_pools(&self) -> RestoreFuture<'_, ()> {
        Box::pin(async { Ok(()) })
    }

    fn maintenance_changed(&self, _: bool) {}
}

/// Device settings in memory: the restore needs the reference of its key.
#[derive(Default)]
struct Device(Mutex<Map<String, Value>>);

impl DeviceStore for Device {
    fn load(&self, _: UtcInstant) -> Result<Map<String, Value>, CoreError> {
        Ok(self.0.lock().map_err(|_| CoreError::Internal)?.clone())
    }

    fn save(&self, values: &Map<String, Value>) -> Result<(), CoreError> {
        self.0
            .lock()
            .map_err(|_| CoreError::Internal)?
            .clone_from(values);
        Ok(())
    }
}

/// A plain app-role `Db` (the holder side works on one, not on a `ManagedDb`).
async fn open_app(data_dir: &DataDir, version: u32) -> Result<Db, String> {
    Db::open(DbConfig::new(
        data_dir.clone(),
        OpenRole::App {
            latest_version: version,
        },
    ))
    .await
    .map_err(|e| format!("open: {e}"))
}

/// The `maintenance` row's generation; `None` when there is no table or row yet.
async fn generation(db: &Db) -> Option<Generation> {
    harvey_db::read(db, |c| {
        Box::pin(async move {
            sqlx::query_scalar::<_, i64>("SELECT generation FROM maintenance WHERE id = 1")
                .fetch_optional(c)
                .await
                .map_err(DbError::from)
        })
    })
    .await
    .ok()
    .flatten()
    .map(Generation)
}

/// The writer loop: until `--ops` transactions committed, `--duration-ms` elapsed or `--stop-file` exists (whichever
/// comes first; neither of the first two given = one transaction) of `--burst` rows each. `seq` advances only on a commit.
async fn write_loop(
    args: &Args,
    managed: &ManagedDb,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) {
    let started = Instant::now();
    let mut payloads = Filler(args.seed);
    let ops = match (args.ops, args.duration) {
        (None, None) => Some(1),
        (ops, _) => ops,
    };
    let mut done = 0u64;
    loop {
        if ops.is_some_and(|n| done >= n)
            || args.duration.is_some_and(|d| started.elapsed() >= d)
            || args.stop_file.as_ref().is_some_and(|f| f.exists())
        {
            return;
        }
        if args.rate > 0 {
            #[allow(clippy::cast_precision_loss)] // An op count: far below 2^53.
            let due = started + Duration::from_secs_f64(done as f64 / f64::from(args.rate));
            tokio::time::sleep_until(due.into()).await;
        }
        let db = match managed.check().await {
            Ok(db) => db,
            Err(DbError::Maintenance) => {
                summary.maintenance_rejections += 1;
                tokio::time::sleep(MAINTENANCE_BACKOFF).await;
                continue;
            }
            Err(DbError::SchemaMismatch { .. }) => {
                summary.schema_mismatch += 1;
                return;
            }
            Err(e) => {
                if e.is_busy() {
                    summary.busy_retries += 1;
                } else {
                    summary.error(format!("check: {e}"));
                }
                tokio::time::sleep(ERROR_BACKOFF).await;
                continue;
            }
        };
        summary.saw(managed.generation());
        let rows: Vec<Item> = (0..u64::from(args.burst))
            .map(|i| Item {
                id: Id::new(),
                seq: summary.committed + 1 + i,
                payload: payloads.text(),
            })
            .collect();
        let ctx = Ctx::new(db, Arc::clone(clock), args.actor());
        match insert(&ctx, &args.writer_id, &rows, None).await {
            Ok(()) => {
                summary.committed += rows.len() as u64;
                done += 1;
            }
            Err(CoreError::Maintenance) => {
                summary.maintenance_rejections += 1;
                tokio::time::sleep(MAINTENANCE_BACKOFF).await;
            }
            Err(CoreError::SchemaMismatch) => {
                summary.schema_mismatch += 1;
                return;
            }
            // A write that stayed busy after all of `RetryPolicy`'s retries.
            Err(CoreError::Storage) => {
                summary.busy_retries += 1;
                tokio::time::sleep(ERROR_BACKOFF).await;
            }
            Err(e) => {
                summary.error(format!("write: {e}"));
                tokio::time::sleep(ERROR_BACKOFF).await;
            }
        }
    }
}

/// `crash`: one more write that, after its `INSERT` and before returning, writes `<data dir>/in-tx` (the uncommitted
/// `seq`) and never returns. The harness `SIGKILL`s the process.
async fn crash(
    args: &Args,
    managed: &ManagedDb,
    clock: &Arc<dyn Clock>,
    seq: u64,
) -> Result<(), String> {
    let db = managed.check().await.map_err(|e| format!("check: {e}"))?;
    let ctx = Ctx::new(db, Arc::clone(clock), args.actor());
    let item = Item {
        id: Id::new(),
        seq,
        payload: Filler(args.seed ^ seq).text(),
    };
    let marker = args.data_dir.join(IN_TX_FILE);
    insert(&ctx, &args.writer_id, &[item], Some(&marker))
        .await
        .map_err(|e| format!("crash write returned: {e}"))
}

/// One `concurrency_item` row to insert.
#[derive(Debug)]
struct Item {
    id: Id,
    seq: u64,
    payload: String,
}

/// One write transaction: every row and its `change_log` row. With `crash_marker`, the closure writes the marker
/// after the inserts and then waits forever, holding the transaction open.
async fn insert(
    ctx: &Ctx,
    writer: &str,
    rows: &[Item],
    crash_marker: Option<&Path>,
) -> Result<(), CoreError> {
    ctx.write(|tx| {
        Box::pin(async move {
            for item in rows {
                let seq = i64::try_from(item.seq).map_err(|_| CoreError::Internal)?;
                let now: UtcInstant = tx.now();
                sqlx::query(
                    "INSERT INTO concurrency_item (id, writer, seq, payload, created_at) \
                     VALUES (?, ?, ?, ?, ?)",
                )
                .bind(item.id)
                .bind(writer)
                .bind(seq)
                .bind(&item.payload)
                .bind(now)
                .execute(tx.conn())
                .await?;
                tx.record(Change::create(
                    "concurrency_item",
                    item.id,
                    json!({
                        "id": item.id.to_string(),
                        "writer": writer,
                        "seq": seq,
                        "payload": item.payload,
                        "created_at": now.to_string(),
                    }),
                ))
                .await?;
            }
            if let Some(marker) = crash_marker {
                let seq = rows.last().map_or(0, |r| r.seq);
                std::fs::write(marker, seq.to_string()).map_err(|_| CoreError::Internal)?;
                std::future::pending::<()>().await;
            }
            Ok(())
        })
    })
    .await
}

/// `read-hold`: one read transaction; a snapshot, sleep `--hold-ms`, a snapshot again. Both and the hold window
/// (wall clock) go in the summary.
async fn read_hold(
    args: &Args,
    managed: &ManagedDb,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) -> Result<(), String> {
    let db = managed.check().await.map_err(|e| format!("check: {e}"))?;
    let ctx = Ctx::new(db, Arc::clone(clock), args.actor());
    let hold = args.hold;
    let read = ctx
        .read(|c| {
            Box::pin(async move {
                let first = snapshot(&mut *c).await?;
                let hold_from = clock.now().to_string();
                tokio::time::sleep(hold).await;
                let hold_to = clock.now().to_string();
                let second = snapshot(&mut *c).await?;
                Ok(ReadHold {
                    first,
                    second,
                    hold_from,
                    hold_to,
                })
            })
        })
        .await
        .map_err(|e| format!("read: {e}"))?;
    summary.read_hold = Some(read);
    Ok(())
}

async fn snapshot(c: &mut sqlx::SqliteConnection) -> Result<Snapshot, CoreError> {
    let row = sqlx::query(
        "SELECT count(*), coalesce(sum(seq), 0), coalesce(max(id), ''), \
         (SELECT count(*) FROM change_log) FROM concurrency_item",
    )
    .fetch_one(c)
    .await?;
    Ok(Snapshot {
        count: row.get(0),
        seq_sum: row.get(1),
        max_id: row.get(2),
        change_log: row.get(3),
    })
}

/// Seeded filler text for `payload` (xorshift64): no personal data, reproducible from `--seed`.
#[derive(Debug)]
struct Filler(u64);

impl Filler {
    fn next(&mut self) -> u64 {
        let mut x = self.0.max(1);
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    /// 16 to 79 hex characters.
    fn text(&mut self) -> String {
        #[allow(clippy::cast_possible_truncation)] // `% 64`.
        let len = 16 + (self.next() % 64) as usize;
        let mut s = String::with_capacity(len + 16);
        while s.len() < len {
            let _ = write!(s, "{:016x}", self.next());
        }
        s.truncate(len);
        s
    }
}
