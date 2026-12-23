//! `BackupError` → [`CoreError`]: fixed keys only.

use harvey_backup::{BackupError, DecryptFailure};

use crate::CoreError;

/// The backup key is missing from the key store, or the store refused it: the recovery key is needed, or access.
pub(super) const KEY_UNAVAILABLE: CoreError = CoreError::PermissionDenied {
    resource: "backup_key",
};

const fn refused(key: &'static str) -> CoreError {
    CoreError::Validation {
        field: "backup",
        key,
    }
}

impl From<BackupError> for CoreError {
    fn from(e: BackupError) -> Self {
        match e {
            BackupError::IntegrityFailed => refused("backup.integrity_failed"),
            BackupError::TooLarge => refused("backup.too_large"),
            BackupError::DecryptFailed(DecryptFailure::NoMatchingKey) => {
                refused("backup.wrong_key_or_damaged")
            }
            BackupError::DecryptFailed(DecryptFailure::Damaged) | BackupError::ChecksumMismatch => {
                refused("backup.damaged")
            }
            BackupError::UnsupportedFormat => Self::SchemaMismatch,
            BackupError::RecoveryKeyInvalid => Self::Validation {
                field: "recovery_key",
                key: "backup.recovery_key_invalid",
            },
            BackupError::KeyMissing | BackupError::KeyAccessDenied => KEY_UNAVAILABLE,
            BackupError::Io(kind) => {
                tracing::error!(?kind, "backup i/o error");
                Self::Storage
            }
            // `DbError`'s own mapping makes these `Internal`, so that a write transaction is not retried. Nothing retries
            // a backup, and `VACUUM INTO` is what meets a full disk first.
            BackupError::Database(e) if e.is_storage_unavailable() => {
                tracing::error!(error = %e, "backup database i/o error");
                Self::Storage
            }
            BackupError::Database(e) => e.into(),
            // `BackupError` is `non_exhaustive`: a new kind needs its own line here.
            other => {
                tracing::error!(error = %other, "unmapped backup error");
                Self::Internal
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::ErrorKind;

    use harvey_db::DbError;

    use super::*;

    fn sqlite(code: i32) -> BackupError {
        BackupError::Database(DbError::Sqlite {
            code,
            constraint: None,
        })
    }

    #[test]
    fn mapping_table() {
        let validation = |field, key| CoreError::Validation { field, key };
        let denied = CoreError::PermissionDenied {
            resource: "backup_key",
        };
        for (error, want) in [
            (
                BackupError::IntegrityFailed,
                validation("backup", "backup.integrity_failed"),
            ),
            (
                BackupError::TooLarge,
                validation("backup", "backup.too_large"),
            ),
            (
                BackupError::DecryptFailed(DecryptFailure::NoMatchingKey),
                validation("backup", "backup.wrong_key_or_damaged"),
            ),
            (
                BackupError::DecryptFailed(DecryptFailure::Damaged),
                validation("backup", "backup.damaged"),
            ),
            (
                BackupError::ChecksumMismatch,
                validation("backup", "backup.damaged"),
            ),
            (BackupError::UnsupportedFormat, CoreError::SchemaMismatch),
            (
                BackupError::RecoveryKeyInvalid,
                validation("recovery_key", "backup.recovery_key_invalid"),
            ),
            (BackupError::KeyMissing, denied),
            (BackupError::KeyAccessDenied, denied),
            (BackupError::Io(ErrorKind::StorageFull), CoreError::Storage),
            (BackupError::Database(DbError::Busy), CoreError::Storage),
            // FULL, IOERR_WRITE, CANTOPEN, then a code that says nothing about the disk.
            (sqlite(13), CoreError::Storage),
            (sqlite(778), CoreError::Storage),
            (sqlite(14), CoreError::Storage),
            (sqlite(1), CoreError::Internal),
            (
                BackupError::Database(DbError::Maintenance),
                CoreError::Maintenance,
            ),
            (
                BackupError::Database(DbError::Other("backup.snapshot_task")),
                CoreError::Internal,
            ),
        ] {
            assert_eq!(CoreError::from(error.clone()), want, "{error:?}");
        }
    }
}
