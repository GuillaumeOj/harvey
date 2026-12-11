//! The holder side of the maintenance lock (#35), in process: `MaintenanceGuard`, `recover`, `MaintenanceHooks`.
//! Child-process tests and the client (`ManagedDb`) are in `tests/maintenance.rs`.

mod common;

use std::fs::{File, TryLockError};
use std::future::Future;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use common::*;
use harvey_db::maintenance::{Generation, MaintenanceOp};
use harvey_db::migrate::{HookFuture, MigrationHooks, NoopHooks, run, run_with, testing};
use harvey_db::time::{Clock, FakeClock, UtcInstant, fixtures};
use harvey_db::{
    DataDir, Db, DbError, LATEST_SCHEMA_VERSION, MIGRATIONS, MaintenanceGuard, MaintenanceHooks,
    Migration, Recovery, recover,
};
use jiff::SignedDuration;
use sqlx::{AssertSqlSafe, Connection, Executor};

const T0: UtcInstant = fixtures::DST_START;

struct Env {
    tmp: tempfile::TempDir,
    dir: DataDir,
    db: Db,
    clock: FakeClock,
}

impl Env {
    /// An app database migrated to the embedded schema, and a clock stopped at `T0`.
    async fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let dir = data_dir(tmp.path());
        let db = testing::migrated_to(dir.clone(), LATEST_SCHEMA_VERSION, MIGRATIONS)
            .await
            .unwrap();
        Self {
            tmp,
            dir,
            db,
            clock: FakeClock::new(T0),
        }
    }

    fn clock(&self) -> Arc<dyn Clock> {
        Arc::new(self.clock.clone())
    }

    fn root(&self) -> &Path {
        self.tmp.path()
    }

    async fn acquire(&self, op: MaintenanceOp) -> Result<MaintenanceGuard, DbError> {
        MaintenanceGuard::acquire(&self.dir, &self.db, op, self.clock()).await
    }
}

/// `(state, started_at, generation, updated_at)`, read outside the `Db`; `None` when the row is missing.
async fn row(root: &Path) -> Option<(String, Option<String>, i64, String)> {
    let mut c = raw_conn(root).await;
    let row = sqlx::query_as(
        "SELECT state, started_at, generation, updated_at FROM maintenance WHERE id = 1",
    )
    .fetch_optional(&mut c)
    .await
    .unwrap();
    c.close().await.unwrap();
    row
}

async fn exec(root: &Path, sql: &str) {
    let mut c = raw_conn(root).await;
    c.execute(AssertSqlSafe(sql.to_owned())).await.unwrap();
    c.close().await.unwrap();
}

/// What a client sees: a shared probe through its own open file description.
fn lock_held(dir: &DataDir) -> bool {
    let Ok(f) = File::open(dir.maintenance_lock()) else {
        return false;
    };
    match f.try_lock_shared() {
        Ok(()) => false,
        Err(TryLockError::WouldBlock) => true,
        Err(TryLockError::Error(e)) => panic!("{e}"),
    }
}

/// Polls `check` (no fixed sleep for the result itself) until it holds, for at most 5 s.
async fn eventually<F: Future<Output = bool>>(mut check: impl FnMut() -> F) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !check().await {
        assert!(Instant::now() < deadline, "condition not met in time");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

fn idle_at(generation: i64, at: UtcInstant) -> Option<(String, Option<String>, i64, String)> {
    Some(("idle".into(), None, generation, at.to_string()))
}

#[tokio::test]
async fn acquire_takes_the_lock_and_writes_the_row() {
    let env = Env::new().await;
    assert!(!env.dir.maintenance_lock().exists());
    let guard = env.acquire(MaintenanceOp::Restore).await.unwrap();
    assert_eq!(guard.op(), MaintenanceOp::Restore);
    assert_eq!(guard.generation_before(), Generation(0));
    assert!(lock_held(&env.dir));
    assert_eq!(
        row(env.root()).await,
        Some(("restoring".into(), Some(T0.to_string()), 0, T0.to_string()))
    );
    guard.finish().await.unwrap();
}

#[tokio::test]
async fn a_second_acquire_fails_at_once() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Migration).await.unwrap();
    // Another open file description in the same process: refused, never blocked.
    assert_eq!(
        env.acquire(MaintenanceOp::Restore).await.unwrap_err(),
        DbError::Maintenance
    );
    assert_eq!(
        recover(&env.dir, &env.db, env.clock()).await,
        Err(DbError::Maintenance)
    );
    // The refused attempt did not touch the row.
    assert_eq!(row(env.root()).await.unwrap().0, "migrating");
    guard.finish().await.unwrap();
}

#[tokio::test]
async fn finish_bumps_and_resets_then_unlocks() {
    let env = Env::new().await;
    for expected in 1..=2 {
        let guard = env.acquire(MaintenanceOp::Migration).await.unwrap();
        assert_eq!(guard.generation_before(), Generation(expected - 1));
        env.clock.advance(SignedDuration::from_secs(90));
        let finished_at = env.clock.now();
        assert_eq!(guard.finish().await.unwrap(), Generation(expected));
        assert_eq!(row(env.root()).await, idle_at(expected, finished_at));
        assert!(!lock_held(&env.dir));
    }
}

#[tokio::test]
async fn finish_reasserts_an_overwritten_row() {
    let env = Env::new().await;
    exec(env.root(), "UPDATE maintenance SET generation = 5").await;
    let guard = env.acquire(MaintenanceOp::Restore).await.unwrap();
    assert_eq!(guard.generation_before(), Generation(5));
    // A restored file brings an older generation and a non-idle state.
    exec(
        env.root(),
        "UPDATE maintenance SET generation = 2, state = 'restoring', started_at = 'x'",
    )
    .await;
    assert_eq!(guard.finish().await.unwrap(), Generation(6));
    assert_eq!(row(env.root()).await, idle_at(6, T0));

    // A newer generation wins too.
    let guard = env.acquire(MaintenanceOp::Restore).await.unwrap();
    exec(env.root(), "UPDATE maintenance SET generation = 40").await;
    assert_eq!(guard.finish().await.unwrap(), Generation(41));
}

#[tokio::test]
async fn finish_reinserts_a_deleted_row() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Restore).await.unwrap();
    exec(env.root(), "DELETE FROM maintenance").await;
    assert_eq!(guard.finish().await.unwrap(), Generation(1));
    assert_eq!(row(env.root()).await, idle_at(1, T0));
}

#[tokio::test]
async fn acquire_on_a_missing_row_inserts_it() {
    let env = Env::new().await;
    exec(env.root(), "DELETE FROM maintenance").await;
    let guard = env.acquire(MaintenanceOp::Migration).await.unwrap();
    assert_eq!(guard.generation_before(), Generation(0));
    assert_eq!(row(env.root()).await.unwrap().0, "migrating");
    assert_eq!(guard.finish().await.unwrap(), Generation(1));
}

#[tokio::test]
async fn a_failed_row_write_releases_the_lock() {
    let env = Env::new().await;
    env.db.close().await;
    assert_eq!(
        env.acquire(MaintenanceOp::Migration).await.unwrap_err(),
        DbError::Other("db.pool_closed")
    );
    assert!(!lock_held(&env.dir));
}

#[tokio::test]
async fn a_failed_finish_still_releases_the_lock() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Migration).await.unwrap();
    env.db.close().await;
    assert_eq!(
        guard.finish().await.unwrap_err(),
        DbError::Other("db.pool_closed")
    );
    assert!(!lock_held(&env.dir));
    // The row is left for recovery.
    assert_eq!(row(env.root()).await.unwrap().0, "migrating");
}

#[tokio::test]
async fn debug_has_no_path() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Migration).await.unwrap();
    let text = format!("{guard:?}");
    assert_eq!(
        text,
        "MaintenanceGuard { op: Migration, generation_before: Generation(0), held: true }"
    );
    let hooks = MaintenanceHooks::new(&env.dir, &env.db, env.clock(), &NoopHooks);
    let text = format!("{hooks:?}");
    assert!(!text.contains(env.root().to_str().unwrap()), "{text}");
    guard.finish().await.unwrap();
}

#[tokio::test]
async fn drop_inside_a_runtime_bumps_then_unlocks() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Restore).await.unwrap();

    // Block the bump write: while it waits, the lock must stay held (write first, then release).
    let mut blocker = raw_conn(env.root()).await;
    blocker.execute("BEGIN IMMEDIATE").await.unwrap();
    drop(guard);
    for _ in 0..20 {
        tokio::task::yield_now().await;
        assert!(lock_held(&env.dir));
    }
    assert_eq!(row(env.root()).await.unwrap().0, "restoring");
    blocker.execute("COMMIT").await.unwrap();

    eventually(|| async { !lock_held(&env.dir) }).await;
    // The lock is released only after the write: the row is already idle and bumped.
    assert_eq!(row(env.root()).await, idle_at(1, T0));
}

#[tokio::test]
async fn a_cancelled_finish_falls_back_to_drop() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Migration).await.unwrap();
    let mut blocker = raw_conn(env.root()).await;
    blocker.execute("BEGIN IMMEDIATE").await.unwrap();
    // The write waits on the blocker (5 s busy timeout): the timeout cancels `finish` half-way.
    let cancelled = tokio::time::timeout(Duration::from_millis(50), guard.finish()).await;
    assert!(cancelled.is_err());
    assert!(lock_held(&env.dir));
    blocker.execute("COMMIT").await.unwrap();
    eventually(|| async { !lock_held(&env.dir) }).await;
    assert_eq!(row(env.root()).await, idle_at(1, T0));
}

#[tokio::test]
async fn drop_without_a_runtime_only_unlocks() {
    let env = Env::new().await;
    let guard = env.acquire(MaintenanceOp::Migration).await.unwrap();
    // A plain thread has no current runtime.
    std::thread::spawn(move || drop(guard)).join().unwrap();
    assert!(!lock_held(&env.dir));
    assert_eq!(row(env.root()).await.unwrap().0, "migrating");
    assert_eq!(
        recover(&env.dir, &env.db, env.clock()).await,
        Ok(Recovery::Recovered(MaintenanceOp::Migration))
    );
    assert_eq!(row(env.root()).await, idle_at(1, T0));
}

#[tokio::test]
async fn recover_leaves_a_clean_row_alone() {
    let env = Env::new().await;
    let before = row(env.root()).await;
    assert_eq!(
        recover(&env.dir, &env.db, env.clock()).await,
        Ok(Recovery::Clean)
    );
    assert_eq!(row(env.root()).await, before);
    assert!(env.dir.maintenance_lock().exists());
    assert!(!lock_held(&env.dir));
}

#[tokio::test]
async fn recover_resets_a_stale_row() {
    let env = Env::new().await;
    exec(
        env.root(),
        "UPDATE maintenance SET state = 'restoring', started_at = 'x', generation = 3",
    )
    .await;
    env.clock.advance(SignedDuration::from_secs(60));
    let now = env.clock.now();
    assert_eq!(
        recover(&env.dir, &env.db, env.clock()).await,
        Ok(Recovery::Recovered(MaintenanceOp::Restore))
    );
    assert_eq!(row(env.root()).await, idle_at(4, now));
    assert!(!lock_held(&env.dir));
    // Once recovered, a second run is clean.
    assert_eq!(
        recover(&env.dir, &env.db, env.clock()).await,
        Ok(Recovery::Clean)
    );
}

#[tokio::test]
async fn recover_without_a_row_or_a_table_is_clean() {
    let env = Env::new().await;
    exec(env.root(), "DELETE FROM maintenance").await;
    assert_eq!(
        recover(&env.dir, &env.db, env.clock()).await,
        Ok(Recovery::Clean)
    );
    assert_eq!(row(env.root()).await, None);

    // A fresh database (version 0): no table yet, the runner creates it.
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), LATEST_SCHEMA_VERSION).await;
    assert_eq!(
        recover(&data_dir(tmp.path()), &db, env.clock()).await,
        Ok(Recovery::Clean)
    );
}

#[tokio::test]
async fn recover_reports_a_write_error_and_unlocks() {
    let env = Env::new().await;
    env.db.close().await;
    assert_eq!(
        recover(&env.dir, &env.db, env.clock()).await,
        Err(DbError::Other("db.pool_closed"))
    );
    assert!(!lock_held(&env.dir));
}

// ---- MaintenanceHooks with the #32 runner ----

/// The embedded migrations plus one more version, which fails when `broken`.
fn plus_one(broken: bool) -> Vec<Migration<'static>> {
    let mut set = MIGRATIONS.to_vec();
    set.push(Migration {
        version: LATEST_SCHEMA_VERSION + 1,
        name: "extra",
        sql: if broken {
            "SELEKT"
        } else {
            "CREATE TABLE extra (x INTEGER) STRICT"
        },
    });
    set
}

/// A snapshot double that probes the lock from inside the run, like another process would.
struct ProbingSnapshot {
    dir: DataDir,
    clock: Arc<dyn Clock>,
    fail: bool,
    seen: Mutex<Vec<(bool, Option<DbError>)>>,
}

impl ProbingSnapshot {
    fn new(env: &Env, fail: bool) -> Self {
        Self {
            dir: env.dir.clone(),
            clock: env.clock(),
            fail,
            seen: Mutex::default(),
        }
    }
}

impl MigrationHooks for ProbingSnapshot {
    fn acquire_maintenance(&self) -> HookFuture<'_> {
        unreachable!("only the snapshot is delegated")
    }

    fn pre_migration_snapshot<'a>(&'a self, db: &'a Db, _: u32, _: u32) -> HookFuture<'a> {
        Box::pin(async move {
            let second = MaintenanceGuard::acquire(
                &self.dir,
                db,
                MaintenanceOp::Restore,
                self.clock.clone(),
            )
            .await
            .err();
            self.seen
                .lock()
                .unwrap()
                .push((lock_held(&self.dir), second));
            if self.fail {
                Err(DbError::Other("test.snapshot_failed"))
            } else {
                Ok(())
            }
        })
    }

    fn release_maintenance(&self) -> HookFuture<'_> {
        unreachable!("only the snapshot is delegated")
    }
}

#[tokio::test]
async fn hooks_hold_the_lock_during_the_run_and_bump_after() {
    let env = Env::new().await;
    let snapshot = ProbingSnapshot::new(&env, false);
    let hooks = MaintenanceHooks::new(&env.dir, &env.db, env.clock(), &snapshot);
    run_with(&env.db, &hooks, &plus_one(false)).await.unwrap();
    assert_eq!(
        *snapshot.seen.lock().unwrap(),
        vec![(true, Some(DbError::Maintenance))]
    );
    assert!(!lock_held(&env.dir));
    assert_eq!(row(env.root()).await, idle_at(1, T0));
}

#[tokio::test]
async fn hooks_release_and_bump_after_a_failed_migration() {
    let env = Env::new().await;
    let snapshot = ProbingSnapshot::new(&env, false);
    let hooks = MaintenanceHooks::new(&env.dir, &env.db, env.clock(), &snapshot);
    assert_eq!(
        run_with(&env.db, &hooks, &plus_one(true)).await,
        Err(DbError::MigrationFailed {
            version: LATEST_SCHEMA_VERSION + 1
        })
    );
    assert!(!lock_held(&env.dir));
    assert_eq!(row(env.root()).await, idle_at(1, T0));
}

#[tokio::test]
async fn hooks_release_and_bump_after_a_failed_snapshot() {
    let env = Env::new().await;
    let snapshot = ProbingSnapshot::new(&env, true);
    let hooks = MaintenanceHooks::new(&env.dir, &env.db, env.clock(), &snapshot);
    assert_eq!(
        run_with(&env.db, &hooks, &plus_one(false)).await,
        Err(DbError::SnapshotFailed)
    );
    assert!(!lock_held(&env.dir));
    assert_eq!(row(env.root()).await, idle_at(1, T0));
}

#[tokio::test]
async fn hooks_refuse_a_run_while_another_holder_has_the_lock() {
    let env = Env::new().await;
    let other = env.acquire(MaintenanceOp::Restore).await.unwrap();
    let hooks = MaintenanceHooks::new(&env.dir, &env.db, env.clock(), &NoopHooks);
    assert_eq!(
        run_with(&env.db, &hooks, &plus_one(false)).await,
        Err(DbError::Maintenance)
    );
    // Release without a guard in the slot does nothing.
    hooks.release_maintenance().await.unwrap();
    assert!(lock_held(&env.dir));
    assert_eq!(other.finish().await.unwrap(), Generation(1));
}

#[tokio::test]
async fn hooks_finish_a_guard_left_by_a_cancelled_run() {
    let env = Env::new().await;
    let hooks = MaintenanceHooks::new(&env.dir, &env.db, env.clock(), &NoopHooks);
    // A run cancelled after `acquire_maintenance` never calls `release_maintenance`: the guard stays in the slot.
    hooks.acquire_maintenance().await.unwrap();
    assert!(lock_held(&env.dir));
    // The next run with the same hooks is not refused by that stale guard: it is finished, then re-acquired.
    hooks.acquire_maintenance().await.unwrap();
    assert_eq!(row(env.root()).await.unwrap().2, 1);
    hooks.release_maintenance().await.unwrap();
    assert!(!lock_held(&env.dir));
    assert_eq!(row(env.root()).await, idle_at(2, T0));
}

#[tokio::test]
async fn hooks_on_a_fresh_database_bump_once_the_table_exists() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = data_dir(tmp.path());
    let db = open_app(tmp.path(), LATEST_SCHEMA_VERSION).await;
    let clock: Arc<dyn Clock> = Arc::new(FakeClock::new(T0));
    let hooks = MaintenanceHooks::new(&dir, &db, clock.clone(), &NoopHooks);
    run(&db, &hooks).await.unwrap();
    assert!(!lock_held(&dir));
    // The seeded row (generation 0) is bumped by the release.
    assert_eq!(row(tmp.path()).await, idle_at(1, T0));

    // A failed first migration leaves no table: nothing to write, the lock is still released.
    let tmp = tempfile::tempdir().unwrap();
    let dir = data_dir(tmp.path());
    let db = open_app(tmp.path(), 1).await;
    let hooks = MaintenanceHooks::new(&dir, &db, clock, &NoopHooks);
    let broken = [Migration {
        version: 1,
        name: "broken",
        sql: "SELEKT",
    }];
    assert_eq!(
        run_with(&db, &hooks, &broken).await,
        Err(DbError::MigrationFailed { version: 1 })
    );
    assert!(!lock_held(&dir));
}
