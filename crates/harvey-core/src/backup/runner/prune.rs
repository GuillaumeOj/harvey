//! The last step of a good backup: deleting those that the retention no longer keeps (FR-134, decisions 5 to 9 of #64).

use std::collections::HashSet;
use std::time::Duration;

use harvey_backup::{
    BackupMeta, BackupName, Destination, DestinationError, LiveDb, RetentionPolicy, WrittenBackup,
    plan_prune,
};

use super::{Inner, backup_meta};
use crate::settings::{
    BACKUP_RETENTION_ALL_HOURS, BACKUP_RETENTION_DAILY_DAYS, BACKUP_RETENTION_MONTHLY_MONTHS,
    BackupFolder, shared_get_valid_in,
};
use crate::{CoreError, Ctx};

/// The backup that an attempt just wrote, and where: what allows a pruning.
pub(super) struct JustWritten {
    /// As the settings had it when the attempt started.
    pub(super) folder: BackupFolder,
    pub(super) destination: Destination,
    pub(super) file: WrittenBackup,
    pub(super) live_db: LiveDb,
    /// How long the folder may take to answer.
    pub(super) limit: Duration,
}

/// What a pruning did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Pruned {
    pub(super) deleted: usize,
    /// Due, but still there: the next backup tries again.
    pub(super) left: usize,
}

/// Why nothing was deleted. Fixed texts only (NFR-02).
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub(super) enum PruneSkipped {
    /// The old backups may be the last good ones.
    #[error("live database damaged")]
    LiveDbDamaged,
    #[error("retention settings unreadable")]
    SettingsUnreadable,
    #[error(transparent)]
    Folder(#[from] DestinationError),
    #[error("new backup not listed")]
    NewBackupNotListed,
    /// The user may have chosen one of the old backups.
    #[error("restore reading a backup")]
    RestoreRunning,
    #[error("unexpected failure")]
    Unexpected,
}

impl Inner {
    /// Whether old copies may be deleted now, in the folder or in `snapshots/`, after a copy that found `live_db`.
    pub(super) fn may_delete(&self, live_db: LiveDb) -> Result<(), PruneSkipped> {
        if live_db == LiveDb::Failed {
            return Err(PruneSkipped::LiveDbDamaged);
        }
        if self.service.is_backup_file_in_use() {
            return Err(PruneSkipped::RestoreRunning);
        }
        Ok(())
    }

    /// Deletes the backups that the retention no longer keeps, and marks them in the log. Call it once the log has the
    /// entry of `new`: what the log does not know is never deleted.
    pub(super) async fn prune(&self, ctx: &Ctx, new: JustWritten) -> Result<Pruned, PruneSkipped> {
        self.may_delete(new.live_db)?;
        let policy = retention_policy(ctx)
            .await
            .ok_or(PruneSkipped::SettingsUnreadable)?;
        let mut listed = self
            .probe_for(&new.folder)
            .run_within(new.limit, {
                let destination = new.destination.clone();
                move || destination.list()
            })
            .await
            .unwrap_or(Err(DestinationError::FolderUnreachable))?;

        let time_zone = self.service.clock().time_zone();
        let backups: Vec<BackupMeta> = {
            let log = self.log();
            let entries = log.entries();
            let meta = |file| backup_meta(file, entries, &time_zone);
            listed.iter().map(meta).collect()
        };
        let is_new_there = backups
            .iter()
            .any(|backup| backup.verified && backup.name == new.file.name);
        if !is_new_there {
            return Err(PruneSkipped::NewBackupNotListed);
        }
        // The earlier of the two, as an earlier date only keeps more: a clock that jumped ahead since the snapshot does
        // not make the new backup look old.
        let now = self.service.now().min(new.file.created_at);
        let due: HashSet<BackupName> = plan_prune(backups, now, &time_zone, &policy)
            .delete
            .into_iter()
            .map(|backup| backup.name)
            .collect();
        listed.retain(|file| due.contains(&file.name));
        // Last: the folder may have taken long to answer.
        if !listed.is_empty() {
            self.may_delete(new.live_db)?;
        }

        let deleted = tokio::task::spawn_blocking(move || new.destination.delete(&listed))
            .await
            .map_err(|_| PruneSkipped::Unexpected)??;
        self.log().mark_pruned(&deleted, self.service.now());
        Ok(Pruned {
            deleted: deleted.len(),
            left: due.len() - deleted.len(),
        })
    }
}

/// `None` when any of the three settings cannot be read, or is stored with a value that is not valid: a default instead
/// could delete what the user chose to keep.
async fn retention_policy(ctx: &Ctx) -> Option<RetentionPolicy> {
    let read: Result<_, CoreError> = ctx
        .read(|conn| {
            Box::pin(async move {
                Ok([
                    shared_get_valid_in(conn, BACKUP_RETENTION_ALL_HOURS).await?,
                    shared_get_valid_in(conn, BACKUP_RETENTION_DAILY_DAYS).await?,
                    shared_get_valid_in(conn, BACKUP_RETENTION_MONTHLY_MONTHS).await?,
                ])
            })
        })
        .await;
    let [all_hours, daily_days, monthly_months] = read.ok()?.map(u32::try_from);
    Some(RetentionPolicy {
        all_hours: all_hours.ok()?,
        daily_days: daily_days.ok()?,
        monthly_months: monthly_months.ok()?,
    })
}
