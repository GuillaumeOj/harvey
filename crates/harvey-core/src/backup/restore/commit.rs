//! Commit: the prepared copy replaces the content of the live database. The steps are numbered as in the spec of #65.

use std::collections::BTreeMap;
use std::panic::AssertUnwindSafe;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::FutureExt;
use harvey_backup::{BackupKey, LiveDb, PreparedCopy};
use harvey_db::restore::{copy_into_live, open_prepared};
use harvey_db::{Db, HighWaterMarks, MaintenanceGuard, MaintenanceOp, read_only_pool, recover};
use sqlx::{Connection, SqliteConnection};

use super::hooks::log_failure;
use super::prepare::{database, query};
use super::{RestoreHook, RestoreParts};
use crate::backup::service::blocking;
use crate::{Actor, CoreError, Ctx};

/// How long one [`after_restore`](RestoreHook::after_restore) may run before it is dropped.
pub const AFTER_RESTORE_LIMIT: Duration = Duration::from_secs(5 * 60);

/// How long a commit waits for a backup that is reading the live database: a copy on the local disk, never the write to
/// the user's folder, which may block for good.
const BACKUP_LIMIT: Duration = Duration::from_secs(10);

/// `pre-restore-YYYYMMDD-HHMMSS.harvey-backup`
const SAFETY_COPY: &str = "pre-restore";

const SAFETY_COPY_FAILED: CoreError = CoreError::Validation {
    field: "backup",
    key: "backup.safety_copy_failed",
};

/// Whether the database answers again.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Ended {
    Idle,
    /// The row still says `restoring`: every client is refused until the next start recovers.
    Stuck,
}

/// An error means that the live content is unchanged.
pub(super) async fn run(
    parts: &RestoreParts,
    actor: Actor,
    prepared: &PreparedCopy,
) -> Result<(), CoreError> {
    let started = Instant::now();
    // First: a Keychain prompt must not keep the other processes in maintenance.
    let key = parts.backup.ensure_key(actor).await?;
    // Before the lock too: the other processes do not wait for a backup.
    let replacing = parts.backup.replace_live_db(BACKUP_LIMIT).await?;
    // Not a `Db` of the app: the guard works through its pools, and the app's are about to close.
    let db = Db::open(parts.config.clone()).await.map_err(database)?;
    let result = replace(parts, actor, key, &db, prepared).await;
    drop(replacing);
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
    // 3 to 7.
    let (guard, result) = under_lock(parts, actor, key, guard, prepared).await;
    // 8. On success and on error.
    let ended = end(guard, db, parts).await;
    // 9. In this order: the windows drop the old content before they may write again, and the feed's « refetch everything » must come after the end of the maintenance.
    if ended == Ended::Idle {
        if result.is_ok() {
            host.restored();
        }
        host.maintenance_changed(false);
    } else {
        host.restart_required();
    }
    drop(paused);
    result.map(|()| ended)
}

/// Steps 3 to 7. The guard always comes back, even when a hook or the host panics.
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
        let copied = parts.backup.save_safety_copy(actor, key, SAFETY_COPY).await;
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
    let before = AssertUnwindSafe(before).catch_unwind().await;
    let before = before.unwrap_or_else(|_| {
        tracing::error!("restore panicked");
        Err(CoreError::Internal)
    });
    if let Err(error) = before {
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
    let mut live = pool.acquire().await.map_err(query)?.detach();
    let mut conn = open_prepared(&prepared.database(), busy_timeout)
        .await
        .map_err(database)?;
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(query)?;

    for hook in hooks {
        hook.before_copy(&mut live, &mut tx)
            .await
            .inspect_err(|e| log_failure(&**hook, e))?;
    }
    let marks = raise_marks(parts, &mut live).await?;
    for hook in hooks {
        hook.raise_counters(&mut tx, &marks)
            .await
            .inspect_err(|e| log_failure(&**hook, e))?;
    }

    tx.commit().await.map_err(query)?;
    conn.close().await.map_err(query)?;
    live.close().await.map_err(query)?;
    Ok(())
}

/// The live counters go to the file outside the database first: if everything else is lost, the numbers are not.
async fn raise_marks(
    parts: &RestoreParts,
    live: &mut SqliteConnection,
) -> Result<BTreeMap<String, i64>, CoreError> {
    let mut counters = Vec::new();
    for hook in &parts.registry.hooks {
        let found = hook.live_counters(live).await;
        counters.extend(found.inspect_err(|e| log_failure(&**hook, e))?);
    }
    let file = HighWaterMarks::new(parts.config.data_dir.clone());
    let now = parts.clock.now();
    blocking(move || {
        let counters: Vec<(&str, i64)> = counters.iter().map(|(k, n)| (k.as_str(), *n)).collect();
        file.raise(&counters, now).map_err(database)
    })
    .await
}

/// Step 8: ends the maintenance. When `finish` fails, `recover` is tried here rather than left to the next start: until
/// the row is idle, the whole app is refused.
async fn end(guard: MaintenanceGuard, db: &Db, parts: &RestoreParts) -> Ended {
    let Err(error) = guard.finish().await else {
        return Ended::Idle;
    };
    tracing::error!(%error, "maintenance not finished");
    let Err(error) = recover(db, Arc::clone(&parts.clock)).await else {
        return Ended::Idle;
    };
    tracing::error!(%error, "maintenance not recovered");
    Ended::Stuck
}

/// Step 10. Each hook ends alone: an error, a panic or a hook that never ends does not keep the next one from running.
async fn after_restore(hooks: Vec<Arc<dyn RestoreHook>>, ctx: Ctx) {
    for hook in hooks {
        let run = AssertUnwindSafe(hook.after_restore(&ctx)).catch_unwind();
        match tokio::time::timeout(AFTER_RESTORE_LIMIT, run).await {
            Ok(Ok(Ok(()))) => {}
            Ok(Ok(Err(error))) => log_failure(&*hook, &error),
            Ok(Err(_)) => tracing::error!(hook = hook.name(), "restore hook panicked"),
            Err(_) => tracing::error!(hook = hook.name(), "restore hook stopped: too long"),
        }
    }
    ctx.db().close().await;
}
