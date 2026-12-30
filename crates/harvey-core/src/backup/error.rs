//! `BackupError` → [`CoreError`] → the failure of an attempt: fixed keys only.

use harvey_backup::{BackupError, BackupFailure, DecryptFailure, DestinationError};

use crate::CoreError;

/// The backup key is missing from the key store, or the store refused it: the recovery key is needed, or access.
pub(super) const KEY_UNAVAILABLE: CoreError = CoreError::PermissionDenied {
    resource: "backup_key",
};

/// What a missing backup is called in `NotFound`.
pub(super) const NOT_FOUND: CoreError = CoreError::NotFound { entity: "backup" };

/// A backup is running, or is still copying the live database.
pub(super) const IN_PROGRESS: CoreError = CoreError::Conflict {
    key: "backup.in_progress",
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

/// Why an attempt failed before it reached the folder: the error of
/// [`BackupService::snapshot_encrypted`](super::BackupService::snapshot_encrypted). What happens in the folder is
/// `BackupFailure::from(DestinationError)`.
pub(super) fn snapshot_failure(e: CoreError) -> BackupFailure {
    match e {
        KEY_UNAVAILABLE => BackupFailure::KeyUnavailable,
        CoreError::Validation { key, .. } => match key {
            "backup.integrity_failed" => BackupFailure::IntegrityFailed,
            "backup.too_large" => BackupFailure::TooLarge,
            // The copy changed on the local disk while it was encrypted.
            "backup.damaged" => BackupFailure::SnapshotFailed,
            _ => BackupFailure::Unexpected,
        },
        CoreError::Storage | CoreError::Maintenance => BackupFailure::SnapshotFailed,
        CoreError::NotFound { .. }
        | CoreError::Conflict { .. }
        | CoreError::PermissionDenied { .. }
        | CoreError::CalendarUnavailable
        | CoreError::SchemaMismatch
        | CoreError::Internal => BackupFailure::Unexpected,
    }
}

/// Why a folder cannot be chosen, or listed.
pub(super) fn folder_refused(e: DestinationError) -> CoreError {
    CoreError::Validation {
        field: "folder",
        key: match e {
            DestinationError::FolderInContainer => "backup.folder_in_container",
            DestinationError::FolderInTrash => "backup.folder_in_trash",
            // The keys of an attempt.
            other => BackupFailure::from(other).key(),
        },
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

    #[test]
    fn snapshot_failure_table() {
        let from_backup = |e: BackupError| snapshot_failure(e.into());
        for (error, want) in [
            (BackupError::IntegrityFailed, BackupFailure::IntegrityFailed),
            (BackupError::TooLarge, BackupFailure::TooLarge),
            (BackupError::ChecksumMismatch, BackupFailure::SnapshotFailed),
            (BackupError::KeyMissing, BackupFailure::KeyUnavailable),
            (BackupError::KeyAccessDenied, BackupFailure::KeyUnavailable),
            (
                BackupError::Io(ErrorKind::StorageFull),
                BackupFailure::SnapshotFailed,
            ),
            (
                BackupError::Database(DbError::Busy),
                BackupFailure::SnapshotFailed,
            ),
            (
                BackupError::Database(DbError::Maintenance),
                BackupFailure::SnapshotFailed,
            ),
            (sqlite(13), BackupFailure::SnapshotFailed),
            (sqlite(1), BackupFailure::Unexpected),
            // Never from a snapshot.
            (BackupError::UnsupportedFormat, BackupFailure::Unexpected),
            (BackupError::RecoveryKeyInvalid, BackupFailure::Unexpected),
            (
                BackupError::DecryptFailed(DecryptFailure::NoMatchingKey),
                BackupFailure::Unexpected,
            ),
        ] {
            assert_eq!(from_backup(error.clone()), want, "{error:?}");
        }
        for error in [
            CoreError::NotFound { entity: "backup" },
            CoreError::Conflict { key: "conflict" },
            CoreError::PermissionDenied { resource: "backup" },
            CoreError::CalendarUnavailable,
            CoreError::Internal,
        ] {
            assert_eq!(snapshot_failure(error), BackupFailure::Unexpected);
        }
    }

    #[test]
    fn folder_refusals_have_their_keys() {
        for (error, key) in [
            (
                DestinationError::FolderInContainer,
                "backup.folder_in_container",
            ),
            (DestinationError::FolderInTrash, "backup.folder_in_trash"),
            (
                DestinationError::FolderNotWritable,
                "backup.folder_not_writable",
            ),
            (
                DestinationError::FolderUnreachable,
                "backup.folder_unreachable",
            ),
        ] {
            let want = CoreError::Validation {
                field: "folder",
                key,
            };
            assert_eq!(folder_refused(error), want);
        }
    }
}
