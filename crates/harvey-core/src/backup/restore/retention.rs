//! [`KeepRetention`]: a restore does not change how far back the backups are kept (decision 4 of #64).

use sqlx::SqliteConnection;

use super::{RestoreFuture, RestoreHook};
use crate::settings::{
    BACKUP_RETENTION_ALL_HOURS, BACKUP_RETENTION_DAILY_DAYS, BACKUP_RETENTION_MONTHLY_MONTHS,
    shared_replace_row_in, shared_valid_row_in,
};

/// A retention setting chosen on this Mac stays that of the live database: with the older one of a backup, the next
/// pruning could delete history that the user chose to keep. One with no live row was never chosen here (no code deletes a
/// row), and keeps the value of the backup, as on a new Mac.
///
/// Best effort: a restore is often made because the live database is damaged, so a live value that cannot be read, or is
/// not valid, never stops it. The restored value stays, with a warning. A copied row is the live one as it is, and no
/// `change_log` row is added: its ids are those of the backup until the copy into the live database raises them.
#[derive(Debug, Clone, Copy, Default)]
pub struct KeepRetention;

impl RestoreHook for KeepRetention {
    fn name(&self) -> &'static str {
        "retention_settings"
    }

    fn before_copy<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
        prepared: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            for setting in [
                BACKUP_RETENTION_ALL_HOURS,
                BACKUP_RETENTION_DAILY_DAYS,
                BACKUP_RETENTION_MONTHLY_MONTHS,
            ] {
                match shared_valid_row_in(live, setting).await {
                    Ok(Some(row)) => shared_replace_row_in(prepared, setting.key, row).await?,
                    Ok(None) => {}
                    Err(error) => tracing::warn!(
                        key = setting.key,
                        %error,
                        "live setting unreadable; keeping the restored one"
                    ),
                }
            }
            Ok(())
        })
    }
}
