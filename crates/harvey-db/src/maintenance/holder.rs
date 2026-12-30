//! The holder side (feature `maintenance-holder`, Harvey.app only): [`MaintenanceGuard`] and [`recover`].
//!
//! Both keep the ordering invariant of the module: lock, then row; row back to idle with the bump, then unlock.

use std::fmt;
use std::fs::File;
use std::sync::Arc;

use sqlx::{SqliteConnection, SqlitePool};

use super::{
    Generation, MaintenanceOp, MaintenanceStatus, Row, lock_exclusive, open_for_holder, read_row,
};
use crate::connect::Db;
use crate::error::DbError;
use crate::log;
use crate::paths::DataDir;
use crate::time::{Clock, UtcInstant};
use crate::tx::{RetryPolicy, write_on};

/// Holds the maintenance lock and the row's non-idle state for one migration or restore.
///
/// Call [`finish`](Self::finish) when the operation ends, on success and on error. Dropping the guard without it is a
/// best-effort safety net: inside a Tokio runtime, a spawned task does the `finish` write and only then releases the
/// lock; with no runtime the lock is released and the row stays non-idle until [`recover`].
pub struct MaintenanceGuard {
    /// `None` once `finish` or `Drop` took it.
    held: Option<Held>,
    data_dir: DataDir,
    op: MaintenanceOp,
    generation_before: Generation,
}

/// What the guard owns while it holds the lock. The lock is the `File`: closing it releases the `flock`.
struct Held {
    file: File,
    writer: SqlitePool,
    retry: RetryPolicy,
    clock: Arc<dyn Clock>,
}

impl Held {
    /// The `finish` write: the row back to idle with the bump (nothing when there is no table: a failed first
    /// migration). The lock stays held: the caller unlocks afterwards.
    async fn finish_write(&self, before: Generation) -> Result<Generation, DbError> {
        let now = self.clock.now();
        write_on(&self.writer, &self.retry, |c| {
            Box::pin(async move {
                if has_table(c).await? {
                    write_idle(c, before, now).await
                } else {
                    Ok(before)
                }
            })
        })
        .await
    }

    /// Releases the flock (closing the file would too; unlocking first does not wait on the close).
    fn unlock(self) {
        let _ = self.file.unlock();
    }
}

impl MaintenanceGuard {
    /// Creates the lock file (`0600`) if missing and takes the exclusive lock without blocking (held by another
    /// process or another open of the file → `Maintenance`). Then, in one `BEGIN IMMEDIATE` transaction, reads
    /// `generation_before` and sets `state = op`, `started_at = now`, `updated_at = now`. If that write fails, the
    /// lock is released and the error returned.
    ///
    /// On a database that has no `maintenance` table yet (version 0, before the first migration), only the lock is
    /// taken: `generation_before` is 0, and no client can open such a database anyway (`NotInitialised`).
    ///
    /// The lock file is the one of `db`'s own data directory, so the lock and the row are always about the same
    /// database.
    pub async fn acquire(
        db: &Db,
        op: MaintenanceOp,
        clock: Arc<dyn Clock>,
    ) -> Result<Self, DbError> {
        let file = open_for_holder(db.data_dir())?;
        lock_exclusive(&file).await?;
        let now = clock.now();
        // The guard owns the lock before the row write: if this future is cancelled from here on, its `Drop` writes
        // the row back to idle before releasing the lock.
        let mut guard = Self {
            held: Some(Held {
                file,
                writer: db.writer.clone(),
                retry: db.retry.clone(),
                clock,
            }),
            data_dir: db.data_dir().clone(),
            op,
            generation_before: Generation(0),
        };
        guard.generation_before =
            crate::tx::write(db, |c| Box::pin(async move { mark_held(c, op, now).await }))
                .await
                // Rolled back: the row was not touched, so release without a write.
                .inspect_err(|_| guard.unlock())?;
        Ok(guard)
    }

    #[must_use]
    pub fn op(&self) -> MaintenanceOp {
        self.op
    }

    #[must_use]
    pub fn generation_before(&self) -> Generation {
        self.generation_before
    }

    /// Where the `Db` of this guard is: what `restore` copies to.
    #[must_use]
    pub fn data_dir(&self) -> &DataDir {
        &self.data_dir
    }

    /// The retry policy of the `Db` of this guard.
    #[cfg(feature = "restore")]
    pub(crate) fn retry(&self) -> &RetryPolicy {
        &self.held().retry
    }

    /// The writer of the live database, held by this guard.
    #[cfg(feature = "restore")]
    pub(crate) fn writer(&self) -> &SqlitePool {
        &self.held().writer
    }

    /// Copies the live row, as this guard marked it, over the one of another database: once that database has replaced
    /// the live one, the row is still held, at the same generation.
    #[cfg(feature = "restore")]
    pub(crate) async fn copy_row_to(&self, other: &mut SqliteConnection) -> Result<(), DbError> {
        let (state, started_at, generation, updated_at): (String, Option<String>, i64, String) =
            sqlx::query_as(
                "SELECT state, started_at, generation, updated_at FROM maintenance WHERE id = 1",
            )
            .fetch_one(self.writer())
            .await?;
        sqlx::query(
            "INSERT INTO maintenance (id, state, started_at, generation, updated_at) VALUES (1, ?1, ?2, ?3, ?4) \
             ON CONFLICT (id) DO UPDATE SET state = excluded.state, started_at = excluded.started_at, \
             generation = excluded.generation, updated_at = excluded.updated_at",
        )
        .bind(state)
        .bind(started_at)
        .bind(generation)
        .bind(updated_at)
        .execute(other)
        .await?;
        Ok(())
    }

    fn held(&self) -> &Held {
        self.held.as_ref().expect("held until finish or drop")
    }

    /// Writes `generation = max(before, current) + 1`, `state = 'idle'`, `started_at = NULL`, `updated_at = now` as an
    /// upsert (a restored row with an older generation or a non-idle state, or a missing row, is re-asserted), then
    /// releases the lock. Returns the new generation.
    ///
    /// On a write error the lock is still released and the error returned; the row is left for [`recover`]. With no
    /// `maintenance` table (a failed first migration) nothing is written and `generation_before` is returned.
    ///
    /// Cancel-safe: `Held` stays in the guard until the write returns, so a `finish` future dropped half-way falls
    /// back to `Drop` (write, then unlock) instead of freeing the lock with the row still non-idle.
    pub async fn finish(mut self) -> Result<Generation, DbError> {
        let written = self.held().finish_write(self.generation_before).await;
        self.unlock();
        written
    }

    /// Releases the lock without a write, if still held.
    fn unlock(&mut self) {
        if let Some(held) = self.held.take() {
            held.unlock();
        }
    }
}

impl Drop for MaintenanceGuard {
    fn drop(&mut self) {
        let Some(held) = self.held.take() else {
            return;
        };
        let (op, before) = (self.op.name(), self.generation_before);
        log(&format!(
            "{op} guard dropped without finish (generation {})",
            before.0
        ));
        match tokio::runtime::Handle::try_current() {
            // The file moves into the task and is closed only after the write: the ordering invariant holds.
            Ok(handle) => {
                handle.spawn(async move {
                    if let Err(e) = held.finish_write(before).await {
                        log(&format!("{op} release after drop failed: {e}"));
                    }
                    held.unlock();
                });
            }
            // No runtime: close the file only. The row stays non-idle until `recover`.
            Err(_) => drop(held),
        }
    }
}

/// No file, pool or path: the op, the generation and whether the lock is still held.
impl fmt::Debug for MaintenanceGuard {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MaintenanceGuard")
            .field("op", &self.op)
            .field("generation_before", &self.generation_before)
            .field("held", &self.held.is_some())
            .finish()
    }
}

/// What [`recover`] found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Recovery {
    /// The row was idle, or there is no row (or table) yet: a database that was never migrated, where the runner
    /// creates it.
    Clean,
    /// The row said this operation was running with the lock free (a crash): it was reset to idle and bumped.
    Recovered(MaintenanceOp),
}

/// App startup, after migrating and before any client opens (#65): takes the exclusive lock of `db`'s data directory
/// without blocking (held → `Maintenance`); if the row says `migrating` / `restoring`, logs it, resets it to idle and
/// bumps the generation; then releases the lock. Creates the lock file if missing.
///
/// A clean row is only read: an ordinary start neither waits for another process's write nor holds the lock meanwhile.
pub async fn recover(db: &Db, clock: Arc<dyn Clock>) -> Result<Recovery, DbError> {
    let file = open_for_holder(db.data_dir())?;
    lock_exclusive(&file).await?;
    let result = recover_locked(db, clock.now()).await;
    let _ = file.unlock();
    result
}

/// The caller holds the lock, so nobody else changes the row between the read and the write.
async fn recover_locked(db: &Db, now: UtcInstant) -> Result<Recovery, DbError> {
    let stale = crate::tx::read(db, |c| {
        Box::pin(async move {
            if !has_table(c).await? {
                return Ok(None);
            }
            Ok::<_, DbError>(match read_row(&mut *c).await? {
                Some(Row {
                    status: MaintenanceStatus::Held(op),
                    generation,
                }) => Some((op, generation)),
                _ => None,
            })
        })
    })
    .await?;
    let Some((op, before)) = stale else {
        return Ok(Recovery::Clean);
    };
    let after = crate::tx::write(db, |c| {
        Box::pin(async move { write_idle(c, before, now).await })
    })
    .await?;
    log(&format!(
        "recovered a stale {} (generation {} to {})",
        op.name(),
        before.0,
        after.0
    ));
    Ok(Recovery::Recovered(op))
}

async fn has_table(c: &mut SqliteConnection) -> Result<bool, DbError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'maintenance')",
    )
    .fetch_one(c)
    .await?)
}

/// Upserts the held state, keeping the generation (0 for a missing row), and returns it. Without a table, writes
/// nothing and returns 0.
async fn mark_held(
    c: &mut SqliteConnection,
    op: MaintenanceOp,
    now: UtcInstant,
) -> Result<Generation, DbError> {
    if !has_table(c).await? {
        return Ok(Generation(0));
    }
    let before = sqlx::query_scalar(
        "INSERT INTO maintenance (id, state, started_at, generation, updated_at) VALUES (1, ?1, ?2, 0, ?2) \
         ON CONFLICT (id) DO UPDATE SET state = excluded.state, started_at = excluded.started_at, \
         updated_at = excluded.updated_at \
         RETURNING generation",
    )
    .bind(op.state())
    .bind(now)
    .fetch_one(c)
    .await?;
    Ok(Generation(before))
}

/// The upsert back to idle: `generation = max(before, current) + 1` (or `before + 1` for a missing row). Returns the
/// new generation. The table must exist.
async fn write_idle(
    c: &mut SqliteConnection,
    before: Generation,
    now: UtcInstant,
) -> Result<Generation, DbError> {
    let generation = sqlx::query_scalar(
        "INSERT INTO maintenance (id, state, started_at, generation, updated_at) VALUES (1, 'idle', NULL, ?1 + 1, ?2) \
         ON CONFLICT (id) DO UPDATE SET state = 'idle', started_at = NULL, \
         generation = max(?1, maintenance.generation) + 1, updated_at = excluded.updated_at \
         RETURNING generation",
    )
    .bind(before.0)
    .bind(now)
    .fetch_one(c)
    .await?;
    Ok(Generation(generation))
}
