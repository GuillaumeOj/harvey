//! Commit: the prepared copy replaces the content of the live database. The steps are numbered as in the spec of #65.

use std::collections::BTreeMap;
use std::panic::AssertUnwindSafe;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::FutureExt;
use harvey_backup::{BackupKey, LiveDb, PreparedCopy};
use harvey_db::restore::{copy_into_live, open_prepared};
use harvey_db::{
    Db, DbError, HighWaterMarks, MaintenanceGuard, MaintenanceOp, read_only_pool, recover,
};
use sqlx::{Connection, SqliteConnection};

use super::hooks::log_failure;
use super::prepare::database;
use super::{Inner, RestoreHook, RestoreParts};
use crate::backup::service::blocking;
use crate::{Actor, CoreError, Ctx};

/// How long one [`after_restore`](RestoreHook::after_restore) may run before it is dropped.
pub const AFTER_RESTORE_LIMIT: Duration = Duration::from_secs(5 * 60);

/// `pre-restore-YYYYMMDD-HHMMSS.harvey-backup`
const SAFETY_COPY: &str = "pre-restore";

const SAFETY_COPY_FAILED: CoreError = CoreError::Validation {
    field: "backup",
    key: "backup.safety_copy_failed",
};

/// How long to wait for a guard that a panic dropped: its own task ends the maintenance.
const RECOVER_TRIES: u32 = 100;
const RECOVER_STEP: Duration = Duration::from_millis(50);

/// Whether the database answers again.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Ended {
    Idle,
    /// The row still says `restoring`: every client is refused until the next start recovers.
    Stuck,
}

/// An error means that the live content is unchanged.
pub(super) async fn run(
    inner: &Inner,
    actor: Actor,
    prepared: &PreparedCopy,
) -> Result<(), CoreError> {
    let parts = &inner.parts;
    let started = Instant::now();
    // First: a Keychain prompt must not keep the other processes in maintenance.
    let key = parts.backup.ensure_key(actor).await?;
    // Not a `Db` of the app: the guard works through its pools, and the app's are about to close.
    let db = Db::open(parts.config.clone()).await.map_err(database)?;
    let result = replace(parts, actor, key, &db, prepared).await;
    let duration_ms = started.elapsed().as_millis();
    match result {
        Ok(Ended::Idle) => {
            tracing::info!(duration_ms, "restore done");
            let ctx = Ctx::new(Arc::new(db), Arc::clone(&parts.clock), actor);
            // Nobody waits for them: not the user, not the next prepare.
            tokio::spawn(after_restore(parts.registry.hooks.clone(), ctx));
            Ok(())
        }
        Ok(Ended::Stuck) => {
            db.close().await;
            tracing::error!(
                duration_ms,
                "restore done, but the maintenance did not end: Harvey must restart"
            );
            Ok(())
        }
        Err(error) => {
            db.close().await;
            tracing::warn!(%error, duration_ms, "restore failed, live database unchanged");
            Err(error)
        }
    }
}

/// Steps 1 to 9.
async fn replace(
    parts: &RestoreParts,
    actor: Actor,
    key: BackupKey,
    db: &Db,
    prepared: &PreparedCopy,
) -> Result<Ended, CoreError> {
    let host = &parts.host;
    // 1. Until the end of this function.
    let paused = host.pause().await?;
    // 2.
    let guard = MaintenanceGuard::acquire(db, MaintenanceOp::Restore, Arc::clone(&parts.clock))
        .await
        .map_err(database)?;
    host.maintenance_changed(true);
    // 3 to 7. A panic (a hook's) drops the guard, which then ends the maintenance on a task of its own.
    let steps = AssertUnwindSafe(under_lock(parts, actor, key, guard, prepared)).catch_unwind();
    let (guard, result) = match steps.await {
        Ok((guard, result)) => (Some(guard), result),
        Err(_) => {
            tracing::error!("restore panicked");
            (None, Err(CoreError::Internal))
        }
    };
    // 8. On success and on error.
    let ended = end(guard, db, parts).await;
    // 9.
    drop(paused);
    if ended == Ended::Idle {
        host.maintenance_changed(false);
    }
    result.map(|()| ended)
}

/// Steps 3 to 7. The guard always comes back.
async fn under_lock(
    parts: &RestoreParts,
    actor: Actor,
    key: BackupKey,
    guard: MaintenanceGuard,
    prepared: &PreparedCopy,
) -> (MaintenanceGuard, Result<(), CoreError>) {
    let before = async {
        // 3.
        parts.host.close_pools().await?;
        // 4. Under the lock: a write made after this copy would be in neither database.
        let copied = parts.backup.save_local_copy(actor, key, SAFETY_COPY).await;
        let live_db = copied.map_err(|error| {
            tracing::error!(%error, "safety copy failed");
            SAFETY_COPY_FAILED
        })?;
        if live_db == LiveDb::Failed {
            tracing::warn!("the live database is damaged; its safety copy is sound");
        }
        // 5 and 6.
        carry_over(parts, prepared).await
    };
    if let Err(error) = before.await {
        return (guard, Err(error));
    }
    // 7.
    let (guard, copied) =
        copy_into_live(guard, prepared.database(), parts.config.busy_timeout).await;
    (guard, copied.map_err(database))
}

/// Steps 5 and 6: what the live database must hand over to the prepared copy. All or nothing in the copy, so that a
/// failed commit can be tried again. The `maintenance` row and the `change_log` ids are `copy_into_live`'s.
async fn carry_over(parts: &RestoreParts, prepared: &PreparedCopy) -> Result<(), CoreError> {
    let hooks = &parts.registry.hooks;
    let busy_timeout = parts.config.busy_timeout;
    let pool = read_only_pool(&parts.config.data_dir, busy_timeout)
        .await
        .map_err(database)?;
    let mut live = pool.acquire().await?.detach();
    let mut conn = open_prepared(&prepared.database(), busy_timeout)
        .await
        .map_err(database)?;
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await?;

    for hook in hooks {
        hook.before_copy(&mut live, &mut tx)
            .await
            .map_err(|e| log_failure(&**hook, e))?;
    }
    let marks = raise_marks(parts, hooks, &mut live).await?;
    for hook in hooks {
        hook.raise_counters(&mut tx, &marks)
            .await
            .map_err(|e| log_failure(&**hook, e))?;
    }

    tx.commit().await.map_err(|e| database(e.into()))?;
    conn.close().await?;
    live.close().await?;
    Ok(())
}

/// The live counters go to the file outside the database first: if everything else is lost, the numbers are not.
async fn raise_marks(
    parts: &RestoreParts,
    hooks: &[Arc<dyn RestoreHook>],
    live: &mut SqliteConnection,
) -> Result<BTreeMap<String, i64>, CoreError> {
    let mut counters = Vec::new();
    for hook in hooks {
        let found = hook.live_counters(live).await;
        counters.extend(found.map_err(|e| log_failure(&**hook, e))?);
    }
    let file = HighWaterMarks::new(parts.config.data_dir.clone());
    let now = parts.clock.now();
    blocking(move || {
        let counters: Vec<(&str, i64)> = counters.iter().map(|(k, n)| (k.as_str(), *n)).collect();
        file.raise(&counters, now).map_err(database)
    })
    .await
}

/// Step 8: ends the maintenance. When `finish` fails, or without a guard, `recover` is tried here rather than left to the
/// next start: until the row is idle, the whole app is refused.
async fn end(guard: Option<MaintenanceGuard>, db: &Db, parts: &RestoreParts) -> Ended {
    if let Some(guard) = guard {
        match guard.finish().await {
            Ok(_) => return Ended::Idle,
            Err(error) => tracing::error!(%error, "maintenance not finished"),
        }
    }
    for _ in 0..RECOVER_TRIES {
        match recover(db, Arc::clone(&parts.clock)).await {
            Ok(_) => return Ended::Idle,
            // The guard dropped by the panic still holds the lock.
            Err(DbError::Maintenance) => tokio::time::sleep(RECOVER_STEP).await,
            Err(error) => {
                tracing::error!(%error, "maintenance not recovered");
                break;
            }
        }
    }
    Ended::Stuck
}

/// Step 10. Each hook ends alone: an error, a panic or a hook that never ends does not keep the next one from running.
async fn after_restore(hooks: Vec<Arc<dyn RestoreHook>>, ctx: Ctx) {
    for hook in hooks {
        let run = AssertUnwindSafe(hook.after_restore(&ctx)).catch_unwind();
        match tokio::time::timeout(AFTER_RESTORE_LIMIT, run).await {
            Ok(Ok(Ok(()))) => {}
            Ok(Ok(Err(error))) => {
                log_failure(&*hook, error);
            }
            Ok(Err(_)) => tracing::error!(hook = hook.name(), "restore hook panicked"),
            Err(_) => tracing::error!(hook = hook.name(), "restore hook stopped: too long"),
        }
    }
    ctx.db().close().await;
}
