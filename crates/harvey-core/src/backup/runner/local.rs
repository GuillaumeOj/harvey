//! The regular local copies, in `snapshots/`: whenever the data changed, with or without a folder (decisions 11 to 16 of
//! #64). Nothing here fails a backup: what goes wrong is a warning.

use std::sync::{Arc, MutexGuard, PoisonError};

use harvey_backup::{BackupFailure, EncryptedBackup, LiveDb, rotate_local_copies};
use tokio::sync::OwnedSemaphorePermit;

use super::{Current, Inner, MaintenanceState, usable_generation};
use crate::backup::scheduler::BackupHistory;
use crate::{Ctx, UtcInstant};

impl Inner {
    /// A local copy and nothing else, when no folder is set. On its own task: it goes on when the caller is dropped.
    pub(super) async fn run_local(
        self: Arc<Self>,
        ctx: &Ctx,
        work: OwnedSemaphorePermit,
        state: MaintenanceState,
    ) {
        let ctx = ctx.clone();
        let run = tokio::spawn(async move {
            let _work = work;
            // A task again: a panic must not leave the run without an end, or it would start again every minute.
            let copy = tokio::spawn({
                let inner = Arc::clone(&self);
                async move { inner.copy_if_changed(&ctx, state).await }
            });
            if copy.await.is_err() {
                tracing::warn!("local copy not made: the task failed");
            }
            *self.last_local_run() = Some(self.service.now());
        });
        // It cannot panic, short of the end of the runtime.
        let _ = run.await;
    }

    async fn copy_if_changed(self: &Arc<Self>, ctx: &Ctx, state: MaintenanceState) {
        let Ok(generation) = usable_generation(state) else {
            tracing::warn!("local copy not made: database in maintenance");
            return;
        };
        let current = self.current(ctx, generation).await;
        if self.is_local_copy_current(current.as_ref()).await {
            return;
        }
        // No status shows it: without a folder, there is no attempt to read it from.
        let copied = self.snapshot_and_keep(ctx, generation).await;
        if copied.is_err_and(|failure| failure == BackupFailure::IntegrityFailed) {
            tracing::warn!("live database damaged");
        }
    }

    /// Makes a snapshot and keeps it in `snapshots/`. An error is the snapshot's: when it cannot be kept, it is still
    /// good for the folder.
    pub(super) async fn snapshot_and_keep(
        self: &Arc<Self>,
        ctx: &Ctx,
        generation: Option<i64>,
    ) -> Result<Arc<EncryptedBackup>, BackupFailure> {
        let backup = self.snapshot(ctx).await.inspect_err(|failure| {
            tracing::warn!(reason = failure.key(), "local copy not made");
        })?;
        let keeping = tokio::task::spawn_blocking({
            let (inner, backup) = (Arc::clone(self), Arc::clone(&backup));
            move || inner.keep(&backup, generation)
        });
        if keeping.await.is_err() {
            tracing::warn!("local copy not kept: the task failed");
        }
        Ok(backup)
    }

    /// The file, then its record, then the rotation. Blocking.
    fn keep(&self, backup: &EncryptedBackup, generation: Option<i64>) {
        let data_dir = self.service.data_dir();
        let time_zone = self.service.clock().time_zone();
        let copy = match backup.save_local_copy(data_dir, &time_zone, generation) {
            Ok(copy) => copy,
            Err(error) => {
                tracing::warn!(%error, "local copy not kept");
                return;
            }
        };
        let name = copy.name.clone();
        let is_doubtful = backup.live_db() == LiveDb::Failed;
        self.log().set_local_copy(copy, is_doubtful);
        if is_doubtful {
            tracing::warn!("live database damaged; a local copy was made");
        }
        if let Err(reason) = self.may_delete(backup.live_db()) {
            tracing::warn!(%reason, "local copy kept; old ones not rotated");
            return;
        }
        let doubtful = self.log().doubtful_copies().clone();
        let rotated = rotate_local_copies(data_dir, &name, &doubtful);
        if rotated.is_ok() {
            self.log().forget_missing_copies(data_dir);
        }
        match rotated {
            Ok(done) if done.left > 0 => tracing::warn!(
                deleted = done.deleted,
                left = done.left,
                "local copy kept; some old ones not deleted"
            ),
            Ok(done) => tracing::info!(deleted = done.deleted, "local copy kept"),
            Err(error) => tracing::warn!(%error, "local copy kept; old ones not rotated"),
        }
    }

    /// Whether the last local copy has everything that `current` has, and is still there.
    pub(super) async fn is_local_copy_current(&self, current: Option<&Current>) -> bool {
        let last = self.log().local_copy().cloned();
        let (Some(current), Some(last)) = (current, last) else {
            return false;
        };
        let state = last.generation.map(|generation| Current {
            generation,
            last_change_log_id: last.last_change_log_id,
            key_id: last.key_id.clone(),
        });
        if state.as_ref() != Some(current) {
            return false;
        }
        let data_dir = self.service.data_dir().clone();
        tokio::task::spawn_blocking(move || last.is_in(&data_dir))
            .await
            .unwrap_or(false)
    }

    /// What says when the next copy is due without a folder: no attempt is logged then.
    pub(super) fn local_history(&self) -> BackupHistory {
        let copied_at = self.log().local_copy().map(|copy| copy.created_at);
        BackupHistory {
            last_attempt_at: self.last_local_run().or(copied_at),
            last_success_at: copied_at,
        }
    }

    fn last_local_run(&self) -> MutexGuard<'_, Option<UtcInstant>> {
        self.last_local_run
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}
