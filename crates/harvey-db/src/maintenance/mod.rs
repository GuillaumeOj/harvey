//! The maintenance lock and the generation counter (#35). See `docs/database.md` § Maintenance lock and generation.
//!
//! Two signals keep other processes away from a database that a migration or a restore is rewriting:
//! - the **lock**: an advisory `flock(2)` on `<data dir>/maintenance.lock` (std `File::try_lock`), held exclusively
//!   by Harvey.app for the whole operation and only probed (shared, released at once) by everyone else. The
//!   kernel releases it when its holder dies. The file's existence means nothing: only the lock state counts;
//! - the **row**: `maintenance.state` says which operation runs, and `maintenance.generation` goes up by one at the
//!   end of every operation, telling every process to reopen its pools.
//!
//! **Ordering invariant.** The holder takes the lock *before* it writes `state = migrating|restoring`, and writes
//! `state = idle` with the generation bump *before* it releases the lock. So a row that is not idle while the lock is
//! free only exists after a crash (or a guard dropped with no runtime): clients treat it as maintenance until
//! [`recover`] (app startup) resets it.
//!
//! This module holds the shared types and helpers, and the client side ([`ManagedDb`], no feature gate). The holder
//! (`MaintenanceGuard`, `recover`) is behind the feature `maintenance-holder`; [`MaintenanceHooks`] (the migration
//! runner's hooks) behind `migrate`.

use std::fs::{File, TryLockError};
use std::io::ErrorKind;

use sqlx::{Row as _, SqliteConnection, SqliteExecutor};

use crate::error::DbError;
use crate::paths::DataDir;

mod client;
#[cfg(feature = "maintenance-holder")]
mod holder;
#[cfg(feature = "migrate")]
mod hooks;

pub use client::ManagedDb;
#[cfg(feature = "maintenance-holder")]
pub use holder::{MaintenanceGuard, Recovery, recover};
#[cfg(feature = "migrate")]
pub use hooks::MaintenanceHooks;

/// What holds the database: the value of the row's `state` while it runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MaintenanceOp {
    /// `state = 'migrating'`.
    Migration,
    /// `state = 'restoring'`.
    Restore,
}

impl MaintenanceOp {
    /// The row's `state` value.
    #[must_use]
    pub const fn state(self) -> &'static str {
        match self {
            Self::Migration => "migrating",
            Self::Restore => "restoring",
        }
    }

    /// For logs.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Migration => "migration",
            Self::Restore => "restore",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MaintenanceStatus {
    Idle,
    Held(MaintenanceOp),
}

impl MaintenanceStatus {
    fn from_state(state: &str) -> Result<Self, DbError> {
        match state {
            "idle" => Ok(Self::Idle),
            "migrating" => Ok(Self::Held(MaintenanceOp::Migration)),
            "restoring" => Ok(Self::Held(MaintenanceOp::Restore)),
            _ => Err(DbError::Other("db.maintenance_state")),
        }
    }
}

/// The `maintenance.generation` counter: bumped at the end of every migration and restore.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Generation(pub i64);

/// The `maintenance` row (`id = 1`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Row {
    pub status: MaintenanceStatus,
    pub generation: Generation,
}

impl Row {
    /// What a missing row stands for: the holder inserts it again.
    const NEVER_RUN: Self = Self {
        status: MaintenanceStatus::Idle,
        generation: Generation(0),
    };
}

/// Reads the row in one query; `None` when it is missing.
pub(crate) async fn read_row<'e>(conn: impl SqliteExecutor<'e>) -> Result<Option<Row>, DbError> {
    let Some(row) = sqlx::query("SELECT state, generation FROM maintenance WHERE id = 1")
        .fetch_optional(conn)
        .await?
    else {
        return Ok(None);
    };
    let state: String = row.try_get(0)?;
    Ok(Some(Row {
        status: MaintenanceStatus::from_state(&state)?,
        generation: Generation(row.try_get(1)?),
    }))
}

/// The row as `conn` sees it: what runs, and the generation. A missing row is idle at generation 0. It says nothing about
/// the lock, and never reconnects: to run operations, use [`ManagedDb`].
pub async fn read_state(
    conn: &mut SqliteConnection,
) -> Result<(MaintenanceStatus, Generation), DbError> {
    let row = read_row(conn).await?.unwrap_or(Row::NEVER_RUN);
    Ok((row.status, row.generation))
}

/// `Maintenance` unless the row is idle. For a write transaction, once it is open (`BEGIN IMMEDIATE`): the holder marks
/// the row in a write transaction of its own, so a writer that passed [`ManagedDb::check`] before the lock either
/// commits before the operation starts or is refused here. A missing row counts as idle, as in [`ManagedDb::check`].
///
/// The holder's own writes (`MaintenanceGuard`, `recover`) and the migrations do not call it.
///
/// # Errors
///
/// `Maintenance`, or the error of the query.
pub async fn ensure_idle(conn: impl SqliteExecutor<'_>) -> Result<(), DbError> {
    match read_row(conn).await? {
        Some(Row {
            status: MaintenanceStatus::Held(_),
            ..
        }) => Err(DbError::Maintenance),
        _ => Ok(()),
    }
}

/// Opens the lock file for the holder, creating it (`0600`) if missing.
#[cfg(feature = "maintenance-holder")]
pub(crate) fn open_for_holder(data_dir: &DataDir) -> Result<File, DbError> {
    Ok(crate::atomic_file::open_lock_file(
        &data_dir.maintenance_lock(),
    )?)
}

/// Opens the lock file read-only for a client; `None` when it does not exist (no maintenance has ever run).
pub(crate) fn open_for_client(data_dir: &DataDir) -> Result<Option<File>, DbError> {
    match File::open(data_dir.maintenance_lock()) {
        Ok(f) => Ok(Some(f)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// True when another open file description holds the lock exclusively. Takes a shared lock and releases it at once:
/// it never blocks. A holder that tries to lock during that instant sees `WouldBlock`; [`lock_exclusive`] retries for
/// a few milliseconds so a probe is never mistaken for a holder.
pub(crate) fn is_held(file: &File) -> Result<bool, DbError> {
    match file.try_lock_shared() {
        Ok(()) => {
            file.unlock()?;
            Ok(false)
        }
        Err(TryLockError::WouldBlock) => Ok(true),
        Err(TryLockError::Error(e)) => Err(e.into()),
    }
}

/// How long [`lock_exclusive`] keeps trying while the lock is taken: a client probe holds a shared lock for
/// microseconds, a holder for the whole operation.
#[cfg(feature = "maintenance-holder")]
const PROBE_GRACE: std::time::Duration = std::time::Duration::from_millis(50);

/// Takes the exclusive lock without waiting on a holder: still taken after [`PROBE_GRACE`] (another open file
/// description holds it) → `Maintenance`. The short retry only rides out a client's shared probe.
#[cfg(feature = "maintenance-holder")]
pub(crate) async fn lock_exclusive(file: &File) -> Result<(), DbError> {
    const STEP: std::time::Duration = std::time::Duration::from_millis(2);
    let deadline = tokio::time::Instant::now() + PROBE_GRACE;
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(()),
            Err(TryLockError::WouldBlock) if tokio::time::Instant::now() < deadline => {
                tokio::time::sleep(STEP).await;
            }
            Err(TryLockError::WouldBlock) => return Err(DbError::Maintenance),
            Err(TryLockError::Error(e)) => return Err(e.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn dir() -> (tempfile::TempDir, DataDir) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        std::fs::create_dir_all(dir.dir()).unwrap();
        (tmp, dir)
    }

    #[test]
    fn missing_file_is_none_for_a_client() {
        let (_tmp, dir) = dir();
        assert!(open_for_client(&dir).unwrap().is_none());
        assert!(!dir.maintenance_lock().exists());
    }

    #[cfg(feature = "maintenance-holder")]
    #[test]
    fn holder_creates_the_file_owner_only() {
        let (_tmp, dir) = dir();
        let f = open_for_holder(&dir).unwrap();
        let mode = std::fs::metadata(dir.maintenance_lock())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
        drop(f);
        // Opening again keeps the file.
        open_for_holder(&dir).unwrap();
    }

    #[cfg(feature = "maintenance-holder")]
    #[tokio::test]
    async fn probe_sees_the_exclusive_lock_of_another_open() {
        let (_tmp, dir) = dir();
        let holder = open_for_holder(&dir).unwrap();
        let client = open_for_client(&dir).unwrap().unwrap();
        assert!(!is_held(&client).unwrap());
        // A probe never keeps the holder out.
        lock_exclusive(&holder).await.unwrap();
        assert!(is_held(&client).unwrap());
        // flock is per open file description: a second holder open is refused too.
        let other = open_for_holder(&dir).unwrap();
        assert_eq!(lock_exclusive(&other).await, Err(DbError::Maintenance));
        holder.unlock().unwrap();
        assert!(!is_held(&client).unwrap());
        lock_exclusive(&other).await.unwrap();
        other.unlock().unwrap();

        // A shared lock that goes away within the grace (a client probe) does not refuse the holder.
        // Current-thread runtime: the task makes its first try at `yield_now`, while the probe holds the lock.
        client.try_lock_shared().unwrap();
        let task = tokio::spawn(async move { lock_exclusive(&holder).await });
        tokio::task::yield_now().await;
        client.unlock().unwrap();
        task.await.unwrap().unwrap();
    }

    #[test]
    fn op_and_status_names() {
        for op in [MaintenanceOp::Migration, MaintenanceOp::Restore] {
            assert_eq!(
                MaintenanceStatus::from_state(op.state()),
                Ok(MaintenanceStatus::Held(op))
            );
        }
        assert_eq!(MaintenanceOp::Migration.name(), "migration");
        assert_eq!(MaintenanceOp::Restore.name(), "restore");
        assert_eq!(
            MaintenanceStatus::from_state("idle"),
            Ok(MaintenanceStatus::Idle)
        );
        assert_eq!(
            MaintenanceStatus::from_state("Jeanne"),
            Err(DbError::Other("db.maintenance_state"))
        );
    }

    #[tokio::test]
    async fn read_row_states() {
        use sqlx::{Connection, Executor};
        let mut c = sqlx::SqliteConnection::connect("sqlite::memory:")
            .await
            .unwrap();
        c.execute(
            "CREATE TABLE maintenance (id INTEGER PRIMARY KEY, state TEXT, generation INTEGER)",
        )
        .await
        .unwrap();
        assert_eq!(read_row(&mut c).await.unwrap(), None);
        assert_eq!(ensure_idle(&mut c).await, Ok(()));
        c.execute("INSERT INTO maintenance VALUES (1, 'restoring', 7)")
            .await
            .unwrap();
        assert_eq!(
            read_row(&mut c).await.unwrap(),
            Some(Row {
                status: MaintenanceStatus::Held(MaintenanceOp::Restore),
                generation: Generation(7)
            })
        );
        assert_eq!(ensure_idle(&mut c).await, Err(DbError::Maintenance));
        c.execute("UPDATE maintenance SET state = 'idle'")
            .await
            .unwrap();
        assert_eq!(ensure_idle(&mut c).await, Ok(()));
        c.execute("UPDATE maintenance SET state = 'bogus'")
            .await
            .unwrap();
        assert_eq!(
            read_row(&mut c).await,
            Err(DbError::Other("db.maintenance_state"))
        );
    }
}
