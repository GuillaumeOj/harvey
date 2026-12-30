//! [`PreMigrationCopy`]: the encrypted copy kept before each migration (FR-135, decisions 17 to 19 of #64).

use std::fmt;

use harvey_backup::LiveDb;
use harvey_db::migrate::{HookFuture, MigrationHooks, NoopHooks};
use harvey_db::{Db, DbError};

use super::BackupService;
use crate::{Actor, CoreError};

/// The snapshot half of the migration runner's hooks, for [`MaintenanceHooks`](harvey_db::MaintenanceHooks): it keeps
/// `snapshots/pre-migration-v<from>-to-v<to>-YYYYMMDD-HHMMSS.harvey-backup`, which nothing deletes. Without that copy the
/// run stops with [`DbError::SnapshotFailed`] and the schema is not touched.
///
/// The runner calls it only when there is something to migrate, and never from version 0. So the key store, which may
/// show a prompt, is not asked at the other starts.
pub struct PreMigrationCopy(BackupService);

impl PreMigrationCopy {
    /// `backup` must be over the data directory of the database that is migrated.
    #[must_use]
    pub fn new(backup: BackupService) -> Self {
        Self(backup)
    }

    async fn save(&self, from: u32, to: u32) -> Result<LiveDb, CoreError> {
        let actor = Actor::app();
        let key = self.0.pre_migration_key(actor).await?;
        let prefix = format!("pre-migration-v{from}-to-v{to}");
        self.0.save_safety_copy(actor, key, prefix).await
    }
}

/// No path.
impl fmt::Debug for PreMigrationCopy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PreMigrationCopy").finish_non_exhaustive()
    }
}

impl MigrationHooks for PreMigrationCopy {
    fn acquire_maintenance(&self) -> HookFuture<'_> {
        NoopHooks.acquire_maintenance()
    }

    fn pre_migration_snapshot<'a>(&'a self, _: &'a Db, from: u32, to: u32) -> HookFuture<'a> {
        Box::pin(async move {
            match self.save(from, to).await {
                Ok(LiveDb::Ok) => tracing::info!(from, to, "pre-migration copy kept"),
                Ok(LiveDb::Failed) => tracing::warn!(
                    from,
                    to,
                    "the live database is damaged; its pre-migration copy is sound"
                ),
                Err(error) => {
                    tracing::error!(%error, from, to, "pre-migration copy failed");
                    return Err(DbError::SnapshotFailed);
                }
            }
            Ok(())
        })
    }

    fn release_maintenance(&self) -> HookFuture<'_> {
        NoopHooks.release_maintenance()
    }
}
