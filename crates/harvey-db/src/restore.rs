//! The online copy of a prepared database into the live one (feature `restore`, Harvey.app only, #65).
//! See `docs/database.md` § Restore copy.
//!
//! Under one [`MaintenanceGuard`] of kind `Restore`: [`mark_prepared`], then [`copy_into_live`], then
//! [`MaintenanceGuard::finish`]. The copy is one SQLite transaction on the live database. Before it commits, the live
//! database is unchanged; after it, it holds the prepared content, `change_log` counter included, and its `maintenance`
//! row still says `restoring`. A crash on either side is therefore a stale row, which
//! [`recover`](crate::maintenance::recover) resets.

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::backup::{Backup, StepResult};
use sqlx::{Connection, SqliteConnection};

use crate::connect::{open_for_copy, prepared_options};
use crate::error::DbError;
use crate::maintenance::{MaintenanceGuard, MaintenanceOp};
use crate::tx::RetryPolicy;

/// Makes the prepared file ready for [`copy_into_live`], in one transaction on that file:
/// - its `maintenance` row becomes the live one: `restoring`, at the live generation. After the copy, clients still see
///   a restore, and `finish` gives the live generation + 1;
/// - its `change_log` counter (`sqlite_sequence`) is raised to the live one, never lowered, so no id is used twice.
///
/// The live database is only read. The file must be migrated, and closed by everyone else. Call it last, after anything
/// else that changes the file, and again for each guard: the copy refuses a file marked under an earlier one.
///
/// # Errors
///
/// `DbError::Other("db.restore_guard")` when `guard` is not a `Restore` one; else the SQLite error of either database.
/// The prepared file is then unchanged.
pub async fn mark_prepared(
    guard: &MaintenanceGuard,
    prepared: &Path,
    busy_timeout: Duration,
) -> Result<(), DbError> {
    require_restore(guard)?;
    let (started_at, updated_at, last_id): (Option<String>, String, i64) = sqlx::query_as(
        "SELECT started_at, updated_at, \
         coalesce((SELECT max(seq) FROM sqlite_sequence WHERE name = 'change_log'), 0) \
         FROM maintenance WHERE id = 1",
    )
    .fetch_one(guard.writer().0)
    .await?;

    let mut conn =
        SqliteConnection::connect_with(&prepared_options(prepared, busy_timeout)).await?;
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query(
        "INSERT INTO maintenance (id, state, started_at, generation, updated_at) VALUES (1, ?1, ?2, ?3, ?4) \
         ON CONFLICT (id) DO UPDATE SET state = excluded.state, started_at = excluded.started_at, \
         generation = excluded.generation, updated_at = excluded.updated_at",
    )
    .bind(MaintenanceOp::Restore.state())
    .bind(started_at)
    .bind(guard.generation_before().0)
    .bind(updated_at)
    .execute(&mut *tx)
    .await?;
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

/// Replaces the content of the live database (the one whose lock `guard` holds) with the file of [`mark_prepared`],
/// through SQLite's online backup API, all pages in one step. Other connections may stay open: a reader keeps its
/// snapshot to the end of its transaction, and its next one sees the new content.
///
/// A live database that is busy is waited for `busy_timeout`, then tried again with the retry policy of the guard's
/// `Db`; then the result is `DbError::Busy`.
///
/// The guard comes back with the result, for `finish`. It is taken by value because the copy runs on a blocking thread
/// that dropping this future does not stop: the thread keeps the lock to the end of the copy, then releases it as a
/// dropped guard does.
///
/// # Errors
///
/// The live database is unchanged after any of them. `DbError::Other("db.restore_guard")` when `guard` is not a
/// `Restore` one, `DbError::Other("db.copy_not_marked")` when the file was not marked under this guard, `DbError::Busy`,
/// or the SQLite error.
///
/// # Panics
///
/// When the runtime shuts down before the copy starts.
pub async fn copy_into_live(
    guard: MaintenanceGuard,
    prepared: PathBuf,
    busy_timeout: Duration,
) -> (MaintenanceGuard, Result<(), DbError>) {
    let copy = tokio::task::spawn_blocking(move || {
        let result = copy(&guard, &prepared, busy_timeout);
        (guard, result)
    });
    match copy.await {
        Ok(done) => done,
        Err(e) => match e.try_into_panic() {
            Ok(panic) => std::panic::resume_unwind(panic),
            Err(e) => panic!("the restore copy did not run: {e}"),
        },
    }
}

fn require_restore(guard: &MaintenanceGuard) -> Result<(), DbError> {
    match guard.op() {
        MaintenanceOp::Restore => Ok(()),
        MaintenanceOp::Migration => Err(DbError::Other("db.restore_guard")),
    }
}

fn copy(guard: &MaintenanceGuard, prepared: &Path, busy_timeout: Duration) -> Result<(), DbError> {
    require_restore(guard)?;
    let (source, mut live) = open_for_copy(prepared, &guard.data_dir().database(), busy_timeout)?;
    let marked: bool = source.query_row(
        "SELECT EXISTS (SELECT 1 FROM maintenance WHERE id = 1 AND state = ?1 AND generation = ?2)",
        (MaintenanceOp::Restore.state(), guard.generation_before().0),
        |row| row.get(0),
    )?;
    if !marked {
        return Err(DbError::Other("db.copy_not_marked"));
    }
    retry_busy(guard.writer().1, || step_all(&source, &mut live))
}

/// One attempt. Dropping the `Backup` rolls back a step that did not end in `Done`.
fn step_all(source: &rusqlite::Connection, live: &mut rusqlite::Connection) -> Result<(), DbError> {
    match Backup::new(source, live)?.step(-1)? {
        StepResult::Done => Ok(()),
        StepResult::Busy | StepResult::Locked => Err(DbError::Busy),
        _ => Err(DbError::Other("db.copy_incomplete")),
    }
}

/// The blocking counterpart of the retries of [`write`](fn@crate::tx::write).
fn retry_busy(
    retry: &RetryPolicy,
    mut attempt: impl FnMut() -> Result<(), DbError>,
) -> Result<(), DbError> {
    let mut retries = 0;
    loop {
        match attempt() {
            Err(e) if e.is_busy() => {}
            other => return other,
        }
        if retries >= retry.max_retries {
            return Err(DbError::Busy);
        }
        std::thread::sleep(retry.delay(retries));
        retries += 1;
    }
}
