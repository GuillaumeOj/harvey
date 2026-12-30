//! The online copy of a prepared database into the live one (feature `restore`, Harvey.app only, #65).
//! See `docs/database.md` § Restore copy.
//!
//! Under one [`MaintenanceGuard`] of kind `Restore`: [`copy_into_live`], then [`MaintenanceGuard::finish`]. The copy is
//! one SQLite transaction on the live database. Before it commits, the live database is unchanged; after it, it holds
//! the prepared content, and its `maintenance` row still says `restoring`. A crash on either side is therefore a stale
//! row, which [`recover`](crate::maintenance::recover) resets.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::backup::{Backup, StepResult};
use sqlx::{Connection, SqliteConnection};

use crate::connect::{open_for_copy, prepared_options};
use crate::error::DbError;
use crate::maintenance::{MaintenanceGuard, MaintenanceOp};

/// Replaces the content of the live database (the one `guard` holds) with the prepared file, through SQLite's online
/// backup API, all pages in one step. Other connections may stay open: a reader keeps its snapshot to the end of its
/// transaction, and its next one sees the new content.
///
/// The prepared file must be migrated, and closed by everyone else. First, in one transaction on that file only:
/// - its `maintenance` row becomes the live one: `restoring`, at the live generation. After the copy, clients still see
///   a restore, and `finish` gives the live generation + 1;
/// - its `change_log` counter (`sqlite_sequence`) is raised to the live one, never lowered, so no id is used twice.
///
/// A live database that is busy is waited for `busy_timeout`, then tried again with the retry policy of the guard's
/// `Db`; then the result is `DbError::Busy`.
///
/// The guard comes back with the result, for `finish` or another try. It is taken by value because the copy runs on a
/// blocking thread that dropping this future does not stop: the thread keeps the lock to the end of the copy, then
/// releases it as a dropped guard does.
///
/// # Errors
///
/// The live database is unchanged after any of them: `DbError::Other("db.restore_guard")` when `guard` is not a
/// `Restore` one, `DbError::Other("db.copy_panicked")`, `DbError::Busy`, or the SQLite error of either database.
///
/// # Panics
///
/// When the runtime shuts down before the copy starts.
pub async fn copy_into_live(
    guard: MaintenanceGuard,
    prepared: PathBuf,
    busy_timeout: Duration,
) -> (MaintenanceGuard, Result<(), DbError>) {
    if guard.op() != MaintenanceOp::Restore {
        return (guard, Err(DbError::Other("db.restore_guard")));
    }
    if let Err(e) = carry_live_state(&guard, &prepared, busy_timeout).await {
        return (guard, Err(e));
    }
    tokio::task::spawn_blocking(move || {
        // The guard outlives a panic: SQLite rolls back an unfinished copy.
        let copied = AssertUnwindSafe(|| copy(&guard, &prepared, busy_timeout));
        let result = catch_unwind(copied).unwrap_or(Err(DbError::Other("db.copy_panicked")));
        (guard, result)
    })
    .await
    .unwrap_or_else(|e| std::panic::resume_unwind(e.into_panic()))
}

/// A connection that may write to a prepared file before [`copy_into_live`]: foreign keys on, `journal_mode = DELETE`, so
/// that the file stays alone. Nothing else may have it open. Close it before the copy.
///
/// # Errors
///
/// The SQLite error, `Busy` when another connection has the file open in WAL mode included. A missing file is not
/// created.
pub async fn open_prepared(
    prepared: &Path,
    busy_timeout: Duration,
) -> Result<SqliteConnection, DbError> {
    Ok(SqliteConnection::connect_with(&prepared_options(prepared, busy_timeout)).await?)
}

/// Writes into the prepared file what the live database must keep: the `maintenance` row and the `change_log` counter.
async fn carry_live_state(
    guard: &MaintenanceGuard,
    prepared: &Path,
    busy_timeout: Duration,
) -> Result<(), DbError> {
    let last_id: i64 = sqlx::query_scalar(
        "SELECT coalesce(max(seq), 0) FROM sqlite_sequence WHERE name = 'change_log'",
    )
    .fetch_one(guard.writer())
    .await?;

    let mut conn = open_prepared(prepared, busy_timeout).await?;
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await?;
    guard.copy_row_to(&mut tx).await?;
    let raised =
        sqlx::query("UPDATE sqlite_sequence SET seq = max(seq, ?1) WHERE name = 'change_log'")
            .bind(last_id)
            .execute(&mut *tx)
            .await?;
    // No row until the first insert into `change_log`.
    if raised.rows_affected() == 0 {
        sqlx::query("INSERT INTO sqlite_sequence (name, seq) VALUES ('change_log', ?1)")
            .bind(last_id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    conn.close().await?;
    Ok(())
}

/// Blocking. The same retries as [`write`](fn@crate::tx::write).
fn copy(guard: &MaintenanceGuard, prepared: &Path, busy_timeout: Duration) -> Result<(), DbError> {
    let (source, mut live) = open_for_copy(prepared, &guard.data_dir().database(), busy_timeout)?;
    let mut retries = 0;
    loop {
        match step_all(&source, &mut live) {
            Err(e) if e.is_busy() => match guard.retry().next_delay(&mut retries) {
                Some(delay) => std::thread::sleep(delay),
                None => return Err(DbError::Busy),
            },
            other => return other,
        }
    }
}

/// One attempt. Dropping the `Backup` rolls back a step that did not end in `Done`.
fn step_all(source: &rusqlite::Connection, live: &mut rusqlite::Connection) -> Result<(), DbError> {
    match Backup::new(source, live)?.step(-1)? {
        StepResult::Done => Ok(()),
        StepResult::Busy | StepResult::Locked => Err(DbError::Busy),
        _ => Err(DbError::Other("db.copy_incomplete")),
    }
}
