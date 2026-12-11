//! The client side of the maintenance lock (#35): `ManagedDb` against a holder in another process (real child
//! processes, re-executing this test binary) and in this one. The holder alone is in `tests/maintenance_holder.rs`.

mod common;

use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use common::*;
use harvey_db::migrate::testing;
use harvey_db::time::{Clock, FakeClock, fixtures};
use harvey_db::{
    DataDir, Db, DbConfig, DbError, Generation, LATEST_SCHEMA_VERSION, MIGRATIONS,
    MaintenanceGuard, MaintenanceOp, MaintenanceStatus, ManagedDb, OpenRole, Recovery, recover,
};
use sqlx::{AssertSqlSafe, Connection, Executor};

const LATEST: u32 = LATEST_SCHEMA_VERSION;

/// Env vars of the child: its role and the root of the data directory.
const CHILD_ROLE: &str = "HARVEY_DB_TEST_CHILD_ROLE";
const CHILD_ROOT: &str = "HARVEY_DB_TEST_CHILD_ROOT";
const READY: &str = "child-ready";

fn clock() -> Arc<dyn Clock> {
    Arc::new(FakeClock::new(fixtures::DST_START))
}

/// A database migrated to the embedded schema, closed again; returns its temp root.
async fn migrated() -> tempfile::TempDir {
    let tmp = tempfile::tempdir().unwrap();
    testing::migrated_to(data_dir(tmp.path()), LATEST, MIGRATIONS)
        .await
        .unwrap()
        .close()
        .await;
    tmp
}

fn client_config(root: &Path) -> DbConfig {
    DbConfig::new(
        data_dir(root),
        OpenRole::Client {
            expected_version: LATEST,
        },
    )
}

async fn client(root: &Path) -> ManagedDb {
    ManagedDb::open(client_config(root)).await.unwrap()
}

async fn exec(root: &Path, sql: &str) {
    let mut c = raw_conn(root).await;
    c.execute(AssertSqlSafe(sql.to_owned())).await.unwrap();
    c.close().await.unwrap();
}

async fn state(root: &Path) -> (String, i64) {
    let mut c = raw_conn(root).await;
    let row = sqlx::query_as("SELECT state, generation FROM maintenance WHERE id = 1")
        .fetch_one(&mut c)
        .await
        .unwrap();
    c.close().await.unwrap();
    row
}

/// The `Db` works: one read on its reader pool and one write.
async fn works(db: &Db) {
    let n: i64 = harvey_db::read(db, async move |c| {
        Ok(sqlx::query_scalar("SELECT count(*) FROM maintenance")
            .fetch_one(&mut *c)
            .await?)
    })
    .await
    .unwrap();
    assert_eq!(n, 1);
    harvey_db::write(db, async move |c| {
        sqlx::query("PRAGMA user_version").execute(&mut *c).await?;
        Ok(())
    })
    .await
    .unwrap();
}

// ---- Child processes ----

/// A holder in another process: re-runs this binary on [`child_process_role`] only. Killed on drop, so a failing
/// test never leaves it behind.
struct Holder {
    child: Child,
    /// The child's stdout, line by line, from a reader thread: waits have a deadline instead of blocking forever.
    lines: Receiver<String>,
}

/// How long the child may take to get ready or to exit.
const CHILD_DEADLINE: Duration = Duration::from_secs(30);

impl Holder {
    /// Starts the child and waits for its ready line: from then on it holds the lock and the row says `role`'s op.
    fn start(root: &Path, role: &str) -> Self {
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "child_process_role",
                "--ignored",
                "--nocapture",
                "--test-threads=1",
            ])
            .env(CHILD_ROLE, role)
            .env(CHILD_ROOT, root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let (tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in stdout.lines() {
                let Ok(line) = line else { break };
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let holder = Self { child, lines };
        let deadline = Instant::now() + CHILD_DEADLINE;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            // libtest prints `test child_process_role ... ` without a newline first: the marker ends the line.
            match holder.lines.recv_timeout(left) {
                Ok(line) if line.ends_with(READY) => return holder,
                Ok(_) => {}
                Err(RecvTimeoutError::Timeout) => panic!("the child was not ready in time"),
                Err(RecvTimeoutError::Disconnected) => {
                    panic!("the child exited before it was ready")
                }
            }
        }
    }

    /// Closes the child's stdin: it calls `finish()` and exits. Waits for it.
    fn finish(mut self) {
        drop(self.child.stdin.take());
        // Its stdout closes when it exits.
        let deadline = Instant::now() + CHILD_DEADLINE;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(left) {
                Ok(_) => {}
                Err(RecvTimeoutError::Timeout) => panic!("the child did not finish in time"),
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
        assert!(self.child.wait().unwrap().success(), "the child failed");
    }

    /// SIGKILL: no `finish`, no `Drop`. Waits for it.
    fn kill(mut self) {
        self.child.kill().unwrap();
        self.child.wait().unwrap();
    }
}

impl Drop for Holder {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

/// The child's side. Not a test of its own: ignored, and a no-op unless the parent set [`CHILD_ROLE`].
/// Roles: `restore`, `migration`, `migration-new-schema` (also sets `user_version` to `LATEST + 1` under the guard).
#[tokio::test]
#[ignore = "child process of the tests in this file"]
async fn child_process_role() {
    let (Ok(role), Ok(root)) = (std::env::var(CHILD_ROLE), std::env::var(CHILD_ROOT)) else {
        return;
    };
    let root = Path::new(&root);
    let db = open_app(root, LATEST).await;
    let op = match role.as_str() {
        "restore" => MaintenanceOp::Restore,
        "migration" | "migration-new-schema" => MaintenanceOp::Migration,
        other => panic!("unknown role {other}"),
    };
    let guard = MaintenanceGuard::acquire(&data_dir(root), &db, op, clock())
        .await
        .unwrap();
    if role == "migration-new-schema" {
        harvey_db::write(&db, async move |c| {
            sqlx::query(AssertSqlSafe(format!(
                "PRAGMA user_version = {}",
                LATEST + 1
            )))
            .execute(&mut *c)
            .await?;
            Ok(())
        })
        .await
        .unwrap();
    }
    println!("{READY}");
    std::io::stdout().flush().unwrap();
    // Until the parent closes stdin (or kills us).
    std::io::stdin().read_to_end(&mut Vec::new()).unwrap();
    guard.finish().await.unwrap();
    db.close().await;
}

#[tokio::test]
async fn a_holder_in_another_process_keeps_clients_out_then_they_reconnect() {
    let tmp = migrated().await;
    let root = tmp.path();
    let managed = client(root).await;
    let before = managed.check().await.unwrap();
    assert_eq!(managed.generation(), Generation(0));
    assert_eq!(managed.status().await, Ok(MaintenanceStatus::Idle));

    let holder = Holder::start(root, "restore");
    assert_eq!(managed.check().await.err(), Some(DbError::Maintenance));
    assert_eq!(
        managed.status().await,
        Ok(MaintenanceStatus::Held(MaintenanceOp::Restore))
    );
    // A second holder (this process) is refused at once.
    let app = open_app(root, LATEST).await;
    assert_eq!(
        MaintenanceGuard::acquire(&data_dir(root), &app, MaintenanceOp::Migration, clock())
            .await
            .err(),
        Some(DbError::Maintenance)
    );
    // A client that starts now stands aside too, and keeps nothing open.
    assert_eq!(
        ManagedDb::open(client_config(root)).await.err(),
        Some(DbError::Maintenance)
    );

    holder.finish();
    let after = managed.check().await.unwrap();
    assert!(!Arc::ptr_eq(&before, &after), "a new Db after the bump");
    assert_eq!(managed.generation(), Generation(1));
    works(&after).await;
    // An operation still holding the old one runs to its end: a reconnect does not close it under it.
    works(&before).await;
    drop(before);
    // Same generation: the same Db.
    assert!(Arc::ptr_eq(&after, &managed.check().await.unwrap()));
    assert_eq!(managed.status().await, Ok(MaintenanceStatus::Idle));
    managed.close().await;
    app.close().await;
}

#[tokio::test]
async fn a_new_schema_after_maintenance_is_a_mismatch_for_an_old_client() {
    let tmp = migrated().await;
    let root = tmp.path();
    let managed = client(root).await;
    let holder = Holder::start(root, "migration-new-schema");
    assert_eq!(
        managed.status().await,
        Ok(MaintenanceStatus::Held(MaintenanceOp::Migration))
    );
    holder.finish();
    let mismatch = DbError::SchemaMismatch {
        found: LATEST + 1,
        expected: LATEST,
    };
    assert_eq!(managed.check().await.err(), Some(mismatch.clone()));
    // No Db is kept: the next call tries the reopen again, and the status cannot be read.
    assert_eq!(managed.check().await.err(), Some(mismatch));
    assert_eq!(
        managed.status().await,
        Err(DbError::Other("db.pool_closed"))
    );
    assert_eq!(managed.generation(), Generation(0));
    // Back to the expected version (a downgrade restore, say): the client continues.
    exec(root, &format!("PRAGMA user_version = {LATEST}")).await;
    works(&managed.check().await.unwrap()).await;
    assert_eq!(managed.generation(), Generation(1));
    managed.close().await;
}

#[tokio::test]
async fn a_killed_holder_leaves_a_stale_row_until_recover() {
    let tmp = migrated().await;
    let root = tmp.path();
    let managed = client(root).await;
    let before = managed.check().await.unwrap();

    Holder::start(root, "restore").kill();
    // The kernel released the lock; the row still says restoring.
    let probe = std::fs::File::open(data_dir(root).maintenance_lock()).unwrap();
    probe.try_lock().unwrap();
    probe.unlock().unwrap();
    assert_eq!(state(root).await, ("restoring".into(), 0));
    assert_eq!(managed.check().await.err(), Some(DbError::Maintenance));
    assert_eq!(
        managed.status().await,
        Ok(MaintenanceStatus::Held(MaintenanceOp::Restore))
    );

    let app = open_app(root, LATEST).await;
    assert_eq!(
        recover(&data_dir(root), &app, clock()).await,
        Ok(Recovery::Recovered(MaintenanceOp::Restore))
    );
    assert_eq!(state(root).await, ("idle".into(), 1));
    let after = managed.check().await.unwrap();
    assert!(!Arc::ptr_eq(&before, &after));
    assert_eq!(managed.generation(), Generation(1));
    works(&after).await;
    managed.close().await;
    app.close().await;
}

// ---- In process ----

#[tokio::test]
async fn a_missing_lock_file_is_not_maintenance() {
    let tmp = migrated().await;
    let dir: DataDir = data_dir(tmp.path());
    let managed = client(tmp.path()).await;
    assert!(!dir.maintenance_lock().exists());
    works(&managed.check().await.unwrap()).await;
    assert_eq!(managed.status().await, Ok(MaintenanceStatus::Idle));
    assert!(
        !dir.maintenance_lock().exists(),
        "a client never creates it"
    );
    managed.close().await;
}

#[tokio::test]
async fn the_apps_own_guard_is_maintenance_for_its_managed_db() {
    let tmp = migrated().await;
    let root = tmp.path();
    let app = open_app(root, LATEST).await;
    let managed = ManagedDb::open(app_config(root, LATEST)).await.unwrap();
    let guard = MaintenanceGuard::acquire(&data_dir(root), &app, MaintenanceOp::Restore, clock())
        .await
        .unwrap();
    assert_eq!(managed.check().await.err(), Some(DbError::Maintenance));
    assert_eq!(
        managed.status().await,
        Ok(MaintenanceStatus::Held(MaintenanceOp::Restore))
    );
    assert_eq!(guard.finish().await, Ok(Generation(1)));
    managed.check().await.unwrap();
    assert_eq!(managed.generation(), Generation(1));
    managed.close().await;
    app.close().await;
}

#[tokio::test]
async fn lock_held_with_an_unreadable_row_is_a_migration() {
    let tmp = migrated().await;
    let root = tmp.path();
    let managed = client(root).await;
    managed.close().await;
    // No open Db and the lock free: the status cannot be read.
    assert_eq!(
        managed.status().await,
        Err(DbError::Other("db.pool_closed"))
    );
    let app = open_app(root, LATEST).await;
    let guard = MaintenanceGuard::acquire(&data_dir(root), &app, MaintenanceOp::Restore, clock())
        .await
        .unwrap();
    assert_eq!(
        managed.status().await,
        Ok(MaintenanceStatus::Held(MaintenanceOp::Migration))
    );
    guard.finish().await.unwrap();
    // After `close`, `check` opens again.
    managed.check().await.unwrap();
    assert_eq!(managed.generation(), Generation(1));
    managed.close().await;
    app.close().await;
}

#[tokio::test]
async fn concurrent_callers_reconnect_once() {
    let tmp = migrated().await;
    let root = tmp.path();
    let managed = client(root).await;
    let before = managed.check().await.unwrap();
    exec(root, "UPDATE maintenance SET generation = 5").await;
    let (a, b, c) = tokio::join!(managed.check(), managed.check(), managed.check());
    let (a, b, c) = (a.unwrap(), b.unwrap(), c.unwrap());
    assert!(Arc::ptr_eq(&a, &b) && Arc::ptr_eq(&b, &c));
    assert!(!Arc::ptr_eq(&a, &before));
    assert_eq!(managed.generation(), Generation(5));
    managed.close().await;
}

#[tokio::test]
async fn a_stale_row_seen_on_reopen_is_maintenance() {
    let tmp = migrated().await;
    let root = tmp.path();
    let managed = client(root).await;
    managed.close().await;
    exec(
        root,
        "UPDATE maintenance SET state = 'migrating', generation = 3",
    )
    .await;
    // The reopen succeeds and is kept, but the row is not idle.
    assert_eq!(managed.check().await.err(), Some(DbError::Maintenance));
    assert_eq!(managed.generation(), Generation(3));
    exec(root, "UPDATE maintenance SET state = 'idle'").await;
    managed.check().await.unwrap();
    managed.close().await;
}

#[tokio::test]
async fn a_missing_row_is_idle_at_generation_zero() {
    let tmp = migrated().await;
    let root = tmp.path();
    exec(root, "UPDATE maintenance SET generation = 2").await;
    let managed = client(root).await;
    assert_eq!(managed.generation(), Generation(2));
    exec(root, "DELETE FROM maintenance").await;
    managed.check().await.unwrap();
    assert_eq!(managed.generation(), Generation(0));
    assert_eq!(managed.status().await, Ok(MaintenanceStatus::Idle));
    managed.close().await;
}

#[tokio::test]
async fn app_role_refuses_a_schema_that_needs_a_migration() {
    let tmp = migrated().await;
    let root = tmp.path();
    let managed = ManagedDb::open(app_config(root, LATEST)).await.unwrap();
    exec(
        root,
        &format!(
            "PRAGMA user_version = {}; UPDATE maintenance SET generation = 1",
            LATEST - 1
        ),
    )
    .await;
    assert_eq!(
        managed.check().await.err(),
        Some(DbError::SchemaMismatch {
            found: LATEST - 1,
            expected: LATEST
        })
    );
    managed.close().await;
}

#[tokio::test]
async fn open_errors_come_from_the_factory() {
    let tmp = tempfile::tempdir().unwrap();
    assert_eq!(
        ManagedDb::open(client_config(tmp.path())).await.err(),
        Some(DbError::NotInitialised)
    );
}

#[tokio::test]
async fn debug_names_no_path() {
    let tmp = migrated().await;
    let managed = client(tmp.path()).await;
    let text = format!("{managed:?}");
    assert_eq!(text, "ManagedDb { generation: Generation(0), open: true }");
    managed.close().await;
}

#[tokio::test]
async fn a_reconnect_inside_a_write_on_the_old_db_does_not_wait_on_it() {
    let tmp = migrated().await;
    let root = tmp.path();
    let managed = client(root).await;
    let old = managed.check().await.unwrap();
    exec(root, "UPDATE maintenance SET generation = 6").await;
    // The write holds the old writer connection while a nested call reconnects.
    let fresh = harvey_db::write(&old, async |_c| managed.check().await)
        .await
        .unwrap();
    assert!(!Arc::ptr_eq(&old, &fresh));
    assert_eq!(managed.generation(), Generation(6));
    works(&fresh).await;
    managed.close().await;
}
