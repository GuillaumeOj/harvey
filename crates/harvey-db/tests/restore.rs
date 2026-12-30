//! The online copy of a prepared database into the live one (#65), with real second connections and child processes.
//! The first tests check what the design assumes of SQLite: a WAL destination stays WAL, open readers carry on.

mod common;

use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus};
use std::sync::Arc;
use std::time::Duration;

use common::*;
use harvey_db::migrate::testing;
use harvey_db::restore::{copy_into_live, mark_prepared};
use harvey_db::time::{Clock, FakeClock, fixtures};
use harvey_db::{
    Db, DbConfig, DbError, Generation, LATEST_SCHEMA_VERSION, MIGRATIONS, MaintenanceGuard,
    MaintenanceOp, ManagedDb, OpenRole, Recovery, recover,
};
use sqlx::{AssertSqlSafe, Executor, SqliteConnection};

const LATEST: u32 = LATEST_SCHEMA_VERSION;
/// SQLite's own wait, per attempt: short, so the busy tests stay fast.
const BUSY: Duration = Duration::from_millis(50);

fn clock() -> Arc<dyn Clock> {
    Arc::new(FakeClock::new(fixtures::DST_START))
}

/// Adds `n` rows of `change_log` marked `tag`.
fn changes(tag: &str, n: u32) -> String {
    format!(
        "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {n}) \
         INSERT INTO change_log (entity, entity_id, action, source, user_id, at) \
         SELECT '{tag}', i, 'create', 'app', (SELECT id FROM user), 't' FROM n;"
    )
}

/// About 4 MiB in a table the live database does not have.
const BULK: &str = "CREATE TABLE bulk (b BLOB) STRICT; \
     WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1024) \
     INSERT INTO bulk SELECT randomblob(4000) FROM n;";

/// A live database (generation 5, 10 changes marked `live`) and a prepared one (3 marked `backup`, plus `bulk`).
struct Env {
    tmp: tempfile::TempDir,
    db: Db,
}

impl Env {
    async fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        for root in [tmp.path().to_owned(), prepared_root(tmp.path())] {
            testing::migrated_to(data_dir(&root), LATEST, MIGRATIONS)
                .await
                .unwrap()
                .close()
                .await;
        }
        exec(tmp.path(), &changes("live", 10)).await;
        exec(tmp.path(), "UPDATE maintenance SET generation = 5").await;
        exec(&prepared_root(tmp.path()), &changes("backup", 3)).await;
        exec(&prepared_root(tmp.path()), BULK).await;
        let db = open_live(tmp.path()).await;
        Self { tmp, db }
    }

    fn root(&self) -> &Path {
        self.tmp.path()
    }

    fn prepared(&self) -> PathBuf {
        prepared_file(self.root())
    }

    async fn acquire(&self, op: MaintenanceOp) -> MaintenanceGuard {
        MaintenanceGuard::acquire(&data_dir(self.root()), &self.db, op, clock())
            .await
            .unwrap()
    }

    /// Lock, mark, copy.
    async fn copy(&self) -> (MaintenanceGuard, Result<(), DbError>) {
        let guard = self.acquire(MaintenanceOp::Restore).await;
        mark_prepared(&guard, &self.prepared(), BUSY).await.unwrap();
        copy_into_live(guard, self.prepared(), BUSY).await
    }

    /// The live database still holds its own 10 changes, whole, in WAL mode.
    async fn assert_unchanged(&self) {
        let mut c = raw_conn(self.root()).await;
        assert_eq!(tags(&mut c).await, "live:10");
        assert_eq!(text(&mut c, "PRAGMA integrity_check").await, "ok");
        assert_eq!(text(&mut c, "PRAGMA journal_mode").await, "wal");
        assert_eq!(count(&mut c, IS_BULK).await, 0);
    }
}

const IS_BULK: &str = "SELECT count(*) FROM sqlite_schema WHERE name = 'bulk'";

fn prepared_root(root: &Path) -> PathBuf {
    root.join("prepared")
}

fn prepared_file(root: &Path) -> PathBuf {
    data_dir(&prepared_root(root)).database()
}

async fn open_live(root: &Path) -> Db {
    Db::open(DbConfig {
        busy_timeout: BUSY,
        retry: fast_retry(),
        ..app_config(root, LATEST)
    })
    .await
    .unwrap()
}

async fn text(c: &mut SqliteConnection, sql: &str) -> String {
    sqlx::query_scalar(AssertSqlSafe(sql.to_owned()))
        .fetch_one(c)
        .await
        .unwrap()
}

async fn count(c: &mut SqliteConnection, sql: &str) -> i64 {
    sqlx::query_scalar(AssertSqlSafe(sql.to_owned()))
        .fetch_one(c)
        .await
        .unwrap()
}

/// `<tag>:<rows>` of `change_log`.
async fn tags(c: &mut SqliteConnection) -> String {
    text(
        c,
        "SELECT group_concat(t, ',') FROM \
         (SELECT entity || ':' || count(*) AS t FROM change_log GROUP BY entity ORDER BY entity)",
    )
    .await
}

async fn row(root: &Path) -> (String, i64) {
    let mut c = raw_conn(root).await;
    sqlx::query_as("SELECT state, generation FROM maintenance WHERE id = 1")
        .fetch_one(&mut c)
        .await
        .unwrap()
}

/// Same schema and, table by table, the same rows, `maintenance` and `sqlite_sequence` included.
async fn assert_identical(root: &Path, prepared: &Path) {
    let mut c = raw_conn(root).await;
    sqlx::query("ATTACH ? AS p")
        .bind(prepared.to_str().unwrap())
        .execute(&mut c)
        .await
        .unwrap();
    let schema = |db: &str| {
        format!(
            "SELECT group_concat(type || name || tbl_name || coalesce(sql, ''), ';') FROM {db}.sqlite_schema"
        )
    };
    assert_eq!(
        text(&mut c, &schema("main")).await,
        text(&mut c, &schema("p")).await
    );
    assert_eq!(
        count(&mut c, "PRAGMA main.user_version").await,
        count(&mut c, "PRAGMA p.user_version").await
    );
    let tables: Vec<String> =
        sqlx::query_scalar("SELECT name FROM main.sqlite_schema WHERE type = 'table'")
            .fetch_all(&mut c)
            .await
            .unwrap();
    assert!(tables.len() > 5 && tables.iter().any(|t| t == "bulk"));
    for t in tables {
        let differences = format!(
            "SELECT (SELECT count(*) FROM main.\"{t}\") <> (SELECT count(*) FROM p.\"{t}\") \
             OR EXISTS (SELECT * FROM main.\"{t}\" EXCEPT SELECT * FROM p.\"{t}\") \
             OR EXISTS (SELECT * FROM p.\"{t}\" EXCEPT SELECT * FROM main.\"{t}\")"
        );
        assert_eq!(count(&mut c, &differences).await, 0, "{t}");
    }
    assert_eq!(text(&mut c, "PRAGMA main.integrity_check").await, "ok");
}

// ---- What SQLite does ----

#[tokio::test]
async fn the_live_database_becomes_the_prepared_one_and_stays_wal() {
    let env = Env::new().await;
    let (guard, result) = env.copy().await;
    assert_eq!(result, Ok(()));
    assert_identical(env.root(), &env.prepared()).await;
    // Bytes 18 and 19 of the header are what a new connection goes by: 2 is WAL. The prepared file has 1 (DELETE), so
    // SQLite kept the destination's mode instead of copying the source's.
    env.db.close().await;
    drop(guard);
    let header = |path: &Path| std::fs::read(path).unwrap()[18..20].to_vec();
    assert_eq!(header(&env.prepared()), [1, 1]);
    let mut c = raw_conn(env.root()).await;
    assert_eq!(text(&mut c, "PRAGMA journal_mode").await, "wal");
    c.execute("PRAGMA wal_checkpoint(TRUNCATE)").await.unwrap();
    assert_eq!(header(&data_dir(env.root()).database()), [2, 2]);
}

#[tokio::test]
async fn a_reader_open_during_the_copy_keeps_its_snapshot_then_sees_the_new_content() {
    let env = Env::new().await;
    let mut reader = raw_conn(env.root()).await;
    reader.execute("BEGIN").await.unwrap();
    assert_eq!(tags(&mut reader).await, "live:10");
    // A second one, idle, with a statement prepared on the old schema.
    let mut idle = raw_conn(env.root()).await;
    assert_eq!(tags(&mut idle).await, "live:10");

    let (guard, result) = env.copy().await;
    // Neither kept the copy waiting.
    assert_eq!(result, Ok(()));
    assert_eq!(tags(&mut reader).await, "live:10");
    assert_eq!(count(&mut reader, IS_BULK).await, 0);
    reader.execute("COMMIT").await.unwrap();
    for c in [&mut reader, &mut idle] {
        assert_eq!(tags(c).await, "backup:3");
        assert_eq!(count(c, "SELECT count(*) FROM bulk").await, 1024);
    }
    guard.finish().await.unwrap();
    // The same connections can still write.
    idle.execute("UPDATE user SET display_name = 'y'")
        .await
        .unwrap();
}

#[tokio::test]
async fn a_client_is_refused_until_finish_then_reconnects() {
    let env = Env::new().await;
    let client = ManagedDb::open(DbConfig::new(
        data_dir(env.root()),
        OpenRole::Client {
            expected_version: LATEST,
        },
    ))
    .await
    .unwrap();
    let (guard, result) = env.copy().await;
    assert_eq!(result, Ok(()));
    assert_eq!(client.check().await.unwrap_err(), DbError::Maintenance);
    assert_eq!(row(env.root()).await, ("restoring".into(), 5));
    assert_eq!(guard.finish().await, Ok(Generation(6)));
    let db = client.check().await.unwrap();
    assert_eq!(client.generation(), Generation(6));
    let n: i64 = harvey_db::read::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            Ok(sqlx::query_scalar("SELECT count(*) FROM bulk")
                .fetch_one(&mut *c)
                .await?)
        })
    })
    .await
    .unwrap();
    assert_eq!(n, 1024);
}

// ---- Marks ----

#[tokio::test]
async fn change_log_ids_keep_growing() {
    let env = Env::new().await;
    let (guard, result) = env.copy().await;
    assert_eq!(result, Ok(()));
    guard.finish().await.unwrap();
    exec(env.root(), &changes("after", 1)).await;
    let mut c = raw_conn(env.root()).await;
    // The live database had used 1 to 10, the backup 1 to 3.
    let id = "SELECT id FROM change_log WHERE entity = 'after'";
    assert_eq!(count(&mut c, id).await, 11);
}

#[tokio::test]
async fn the_change_log_counter_is_set_when_the_backup_has_none_and_never_lowered() {
    let seq = "SELECT seq FROM sqlite_sequence WHERE name = 'change_log'";
    for (sql, expected) in [
        ("DELETE FROM sqlite_sequence", 10),
        ("UPDATE sqlite_sequence SET seq = 40", 40),
    ] {
        let env = Env::new().await;
        exec(&prepared_root(env.root()), sql).await;
        let guard = env.acquire(MaintenanceOp::Restore).await;
        // Marking twice changes nothing more.
        for _ in 0..2 {
            mark_prepared(&guard, &env.prepared(), BUSY).await.unwrap();
        }
        let mut c = raw_conn(&prepared_root(env.root())).await;
        assert_eq!(count(&mut c, seq).await, expected, "{sql}");
        assert_eq!(
            row(&prepared_root(env.root())).await,
            ("restoring".into(), 5)
        );
        guard.finish().await.unwrap();
    }
}

#[tokio::test]
async fn an_unmarked_file_or_a_migration_guard_is_refused() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Restore).await;
    let (guard, result) = copy_into_live(guard, env.prepared(), BUSY).await;
    assert_eq!(result, Err(DbError::Other("db.copy_not_marked")));
    mark_prepared(&guard, &env.prepared(), BUSY).await.unwrap();
    guard.finish().await.unwrap();

    // Marked under an earlier guard: the live counters may have moved since.
    let guard = env.acquire(MaintenanceOp::Restore).await;
    let (guard, result) = copy_into_live(guard, env.prepared(), BUSY).await;
    assert_eq!(result, Err(DbError::Other("db.copy_not_marked")));
    guard.finish().await.unwrap();

    let guard = env.acquire(MaintenanceOp::Migration).await;
    let wrong = Err(DbError::Other("db.restore_guard"));
    assert_eq!(mark_prepared(&guard, &env.prepared(), BUSY).await, wrong);
    let (guard, result) = copy_into_live(guard, env.prepared(), BUSY).await;
    assert_eq!(result, wrong);
    guard.finish().await.unwrap();
    env.assert_unchanged().await;
}

// ---- Failures ----

#[tokio::test]
async fn a_busy_live_database_ends_in_busy_and_a_later_copy_works() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Restore).await;
    mark_prepared(&guard, &env.prepared(), BUSY).await.unwrap();
    let mut writer = raw_conn(env.root()).await;
    writer.execute("BEGIN IMMEDIATE").await.unwrap();
    let (guard, result) = copy_into_live(guard, env.prepared(), BUSY).await;
    assert_eq!(result, Err(DbError::Busy));
    env.assert_unchanged().await;

    // The writer lets go while the next copy is waiting: one of its attempts gets through.
    let release = tokio::spawn(async move {
        tokio::time::sleep(BUSY * 2).await;
        writer.execute("ROLLBACK").await.unwrap();
    });
    let (guard, result) = copy_into_live(guard, env.prepared(), BUSY).await;
    assert_eq!(result, Ok(()));
    release.await.unwrap();
    assert_identical(env.root(), &env.prepared()).await;
    guard.finish().await.unwrap();
}

#[tokio::test]
async fn a_failed_copy_leaves_the_live_database_unchanged_and_leaks_nothing() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Restore).await;
    let missing = env.root().join("Jeanne.sqlite");
    let mark = mark_prepared(&guard, &missing, BUSY).await.unwrap_err();
    let (guard, result) = copy_into_live(guard, missing.clone(), BUSY).await;
    let copy = result.unwrap_err();
    assert!(!missing.exists());
    for e in [mark, copy] {
        assert!(e.is_storage_unavailable(), "{e:?}");
        assert_no_leak(&e, &["Jeanne", env.root().to_str().unwrap()]);
    }

    // SQLite cannot change the page size of a WAL database: refused, not half copied.
    exec(
        &prepared_root(env.root()),
        "PRAGMA journal_mode = DELETE; PRAGMA page_size = 8192; VACUUM;",
    )
    .await;
    mark_prepared(&guard, &env.prepared(), BUSY).await.unwrap();
    let (guard, result) = copy_into_live(guard, env.prepared(), BUSY).await;
    assert!(result.unwrap_err().is_storage_unavailable());

    env.assert_unchanged().await;
    assert_eq!(guard.finish().await, Ok(Generation(6)));
}

#[tokio::test]
async fn dropping_the_copy_future_keeps_the_lock_to_the_end_of_the_copy() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Restore).await;
    mark_prepared(&guard, &env.prepared(), BUSY).await.unwrap();
    // Keeps the blocking thread waiting, so the drop comes before the copy.
    let mut writer = raw_conn(env.root()).await;
    writer.execute("BEGIN IMMEDIATE").await.unwrap();
    let copy = copy_into_live(guard, env.prepared(), Duration::from_secs(10));
    assert!(tokio::time::timeout(BUSY, copy).await.is_err());
    assert!(lock_held(&data_dir(env.root())));
    writer.execute("ROLLBACK").await.unwrap();
    for _ in 0..1000 {
        if !lock_held(&data_dir(env.root())) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    // Copied, then released as a dropped guard is: idle first.
    assert!(!lock_held(&data_dir(env.root())));
    assert_eq!(row(env.root()).await, ("idle".into(), 6));
    assert_eq!(tags(&mut raw_conn(env.root()).await).await, "backup:3");
}

// ---- Another process: it dies, or its disk is full, in the middle of the copy ----

const CHILD_ROOT: &str = "HARVEY_DB_TEST_RESTORE_ROOT";
/// The child's exit codes. libtest exits with 101 when a test fails.
const COPIED: i32 = 40;
const FAILED: i32 = 41;

/// Runs [`child_copies_and_dies`] in a child process, after `setup` in its shell.
async fn child(root: &Path, setup: &str) -> ExitStatus {
    let mut cmd = Command::new("/bin/sh");
    cmd.args(["-c", &format!("{setup}\nexec \"$0\" \"$@\"")])
        .arg(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "child_copies_and_dies",
            "--ignored",
            "--nocapture",
        ])
        .env(CHILD_ROOT, root)
        // `cargo llvm-cov`: the size limit would cut the child's profile short, and the report fails on a broken one.
        .env("LLVM_PROFILE_FILE", "/dev/null");
    tokio::task::spawn_blocking(move || cmd.status().unwrap())
        .await
        .unwrap()
}

/// Copies, then exits at once: no `finish`, no `Drop`, no checkpoint.
#[tokio::test]
#[ignore = "run by the tests below, in a child process"]
async fn child_copies_and_dies() {
    let Some(root) = std::env::var_os(CHILD_ROOT).map(PathBuf::from) else {
        return;
    };
    let db = open_live(&root).await;
    let guard = MaintenanceGuard::acquire(&data_dir(&root), &db, MaintenanceOp::Restore, clock())
        .await
        .unwrap();
    let prepared = prepared_file(&root);
    mark_prepared(&guard, &prepared, BUSY).await.unwrap();
    let (_guard, result) = copy_into_live(guard, prepared, BUSY).await;
    std::process::exit(match result {
        Ok(()) => COPIED,
        Err(e) if e.is_storage_unavailable() => FAILED,
        Err(e) => panic!("{e}"),
    });
}

/// A file size limit of 1 MiB (in blocks of 512 bytes): the 4 MiB copy stops part of the way through the `-wal`.
const LIMIT: &str = "ulimit -c 0; ulimit -f 2048";

fn wal_size(root: &Path) -> u64 {
    let mut wal = data_dir(root).database().into_os_string();
    wal.push("-wal");
    std::fs::metadata(wal).map_or(0, |m| m.len())
}

/// The next start of the app: the stale row is reset, one generation up.
async fn assert_recovers(env: &Env) {
    assert!(!lock_held(&data_dir(env.root())));
    assert_eq!(row(env.root()).await, ("restoring".into(), 5));
    assert_eq!(
        recover(&data_dir(env.root()), &env.db, clock()).await,
        Ok(Recovery::Recovered(MaintenanceOp::Restore))
    );
    assert_eq!(row(env.root()).await, ("idle".into(), 6));
}

#[tokio::test]
async fn a_process_killed_during_the_copy_leaves_the_live_database_unchanged() {
    let env = Env::new().await;
    // Writing past the limit kills the process (SIGXFSZ).
    let status = child(env.root(), LIMIT).await;
    assert!(status.signal().is_some(), "{status:?}");
    // It died during the copy, not before: the pages it wrote are there, without a commit.
    assert!(wal_size(env.root()) > 900 * 1024);
    env.assert_unchanged().await;
    assert_recovers(&env).await;
    env.assert_unchanged().await;
}

#[tokio::test]
async fn a_write_error_during_the_copy_leaves_the_live_database_unchanged() {
    let env = Env::new().await;
    // With the signal ignored, the write fails instead, as on a full disk.
    let status = child(env.root(), &format!("trap '' XFSZ; {LIMIT}")).await;
    assert_eq!(status.code(), Some(FAILED));
    assert!(wal_size(env.root()) > 900 * 1024);
    env.assert_unchanged().await;
    assert_recovers(&env).await;
}

#[tokio::test]
async fn a_process_killed_after_the_copy_leaves_the_new_content_and_recover_bumps() {
    let env = Env::new().await;
    let status = child(env.root(), ":").await;
    assert_eq!(status.code(), Some(COPIED));
    assert_identical(env.root(), &env.prepared()).await;
    assert_recovers(&env).await;
    exec(env.root(), &changes("after", 1)).await;
    let mut c = raw_conn(env.root()).await;
    assert_eq!(count(&mut c, "SELECT max(id) FROM change_log").await, 11);
}
