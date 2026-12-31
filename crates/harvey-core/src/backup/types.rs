//! What a screen reads about the backups. The JSON is the one of the API contract of #63.

use std::fmt;

use harvey_backup::{BackupName, DownloadState, FolderHealth, FolderKind, LiveDb};
use serde::{Deserialize, Serialize};

use super::error::NOT_FOUND;
use crate::{CoreError, UtcInstant};

/// How an attempt ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BackupOutcome {
    /// A verified file is in the folder.
    Ok,
    /// Nothing changed since the last good backup, which is still in the folder.
    SkippedNoChange,
    /// Nothing was written.
    Failed {
        /// The message key.
        key: BackupFailure,
    },
}

/// Why an attempt failed. The text is the message key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum BackupFailure {
    /// Missing, unmounted, or moved to the Trash.
    #[serde(rename = "backup.folder_unreachable")]
    FolderUnreachable,
    /// The folder refuses files.
    #[serde(rename = "backup.folder_not_writable")]
    FolderNotWritable,
    /// The disk of the folder.
    #[serde(rename = "backup.disk_full")]
    DiskFull,
    /// Other programs kept the folder for a minute.
    #[serde(rename = "backup.destination_busy")]
    DestinationBusy,
    /// The file could not be written.
    #[serde(rename = "backup.write_failed")]
    WriteFailed,
    /// What was read back was different. The file was deleted.
    #[serde(rename = "backup.verification_failed")]
    VerificationFailed,
    /// The Keychain has no key, or refused it.
    #[serde(rename = "backup.key_unavailable")]
    KeyUnavailable,
    /// The copy of the database is corrupt.
    #[serde(rename = "backup.integrity_failed")]
    IntegrityFailed,
    /// The database is too large for a backup.
    #[serde(rename = "backup.too_large")]
    TooLarge,
    /// The local disk, or a database that is busy or in maintenance.
    #[serde(rename = "backup.snapshot_failed")]
    SnapshotFailed,
    /// The app ended during the attempt.
    #[serde(rename = "backup.interrupted")]
    Interrupted,
    /// Anything else.
    #[serde(rename = "backup.failed")]
    Unexpected,
}

impl From<harvey_backup::BackupFailure> for BackupFailure {
    fn from(failure: harvey_backup::BackupFailure) -> Self {
        use harvey_backup::BackupFailure as Logged;
        match failure {
            Logged::FolderUnreachable => Self::FolderUnreachable,
            Logged::FolderNotWritable => Self::FolderNotWritable,
            Logged::DiskFull => Self::DiskFull,
            Logged::DestinationBusy => Self::DestinationBusy,
            Logged::WriteFailed => Self::WriteFailed,
            Logged::VerificationFailed => Self::VerificationFailed,
            Logged::KeyUnavailable => Self::KeyUnavailable,
            Logged::IntegrityFailed => Self::IntegrityFailed,
            Logged::TooLarge => Self::TooLarge,
            Logged::SnapshotFailed => Self::SnapshotFailed,
            Logged::Interrupted => Self::Interrupted,
            Logged::Unexpected => Self::Unexpected,
        }
    }
}

impl From<harvey_backup::BackupOutcome> for BackupOutcome {
    fn from(outcome: harvey_backup::BackupOutcome) -> Self {
        use harvey_backup::BackupOutcome as Logged;
        match outcome {
            Logged::Ok => Self::Ok,
            Logged::SkippedNoChange => Self::SkippedNoChange,
            Logged::Failed(failure) => Self::Failed {
                key: failure.into(),
            },
        }
    }
}

/// The state of the backups on this Mac.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct BackupStatus {
    /// The user chose a folder.
    pub folder_configured: bool,
    /// Whether a backup could be written there now.
    pub folder_state: BackupFolderState,
    /// `None` when not set.
    pub folder: Option<BackupFolderInfo>,
    /// An attempt is running.
    pub in_progress: bool,
    /// The end of the last attempt that wrote a file.
    pub last_success_at: Option<UtcInstant>,
    /// The last attempt that ended.
    pub last_attempt: Option<BackupAttempt>,
    /// `None` without a folder; may be slightly past.
    pub next_scheduled_at: Option<UtcInstant>,
    /// Always true: there is no other kind of backup.
    pub encrypted: bool,
    /// What the last attempt that checked the live database found.
    pub live_db_integrity: LiveDbIntegrity,
    /// When the user confirmed that the recovery key is saved.
    pub recovery_key_saved_at: Option<UtcInstant>,
    /// When the data was last known to be in a backup: the end of the last attempt that ended `ok` or `skipped_no_change`,
    /// whatever came after. `alert` counts from it. `None` also when that date is in the future (the clock was set back).
    pub covered_at: Option<UtcInstant>,
    /// The most serious problem. It says nothing about a last attempt that failed less than 48 h ago, nor about a
    /// recovery key that is not saved.
    pub alert: Option<BackupAlert>,
    /// iCloud Drive exists on this Mac.
    pub icloud_available: bool,
}

/// What is wrong with the backups, the most serious first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BackupAlert {
    /// The live database is damaged.
    IntegrityFailed,
    /// The user chose no folder yet.
    FolderNotSet,
    /// The folder is missing, unmounted or read-only, or it does not answer.
    FolderUnreachable,
    /// The data was last known to be in a backup over 48 h ago, or never was and the last attempt failed. Never in
    /// the 5 minutes after a start of the app or a wake of the Mac.
    Stale,
}

/// Where the folder panel opens. The user may go anywhere from there.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BackupFolderLocation {
    /// In iCloud Drive.
    // Not what `snake_case` makes of it.
    #[serde(rename = "icloud")]
    ICloud,
    /// Anywhere else: on this Mac or on another disk.
    Other,
}

/// Whether the backup folder answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BackupFolderState {
    /// It is there and writable.
    Ok,
    /// Missing, unmounted, read-only, in the Trash, or it does not answer.
    Unreachable,
    /// The user chose none yet.
    NotSet,
}

impl From<FolderHealth> for BackupFolderState {
    fn from(health: FolderHealth) -> Self {
        match health {
            FolderHealth::Ok => Self::Ok,
            FolderHealth::Unreachable => Self::Unreachable,
        }
    }
}

/// What a screen may show of the backup folder: never its path. `Debug` hides the name.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct BackupFolderInfo {
    /// The folder's own name.
    pub name: String,
    /// Where it is.
    pub kind: BackupFolderKind,
}

/// No name.
impl fmt::Debug for BackupFolderInfo {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BackupFolderInfo")
            .field("kind", &self.kind)
            .finish_non_exhaustive()
    }
}

/// Where the backup folder is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BackupFolderKind {
    /// In iCloud Drive.
    // Not what `snake_case` makes of it.
    #[serde(rename = "icloud_drive")]
    ICloudDrive,
    /// On an internal disk of this Mac.
    Local,
    /// On a removable disk or a network volume.
    External,
}

impl From<FolderKind> for BackupFolderKind {
    fn from(kind: FolderKind) -> Self {
        match kind {
            FolderKind::ICloudDrive => Self::ICloudDrive,
            FolderKind::Local => Self::Local,
            FolderKind::External => Self::External,
        }
    }
}

/// One attempt that ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct BackupAttempt {
    /// When it ended, or started if it was interrupted.
    pub at: UtcInstant,
    /// How it ended.
    pub outcome: BackupOutcome,
}

/// What is known about the live database file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum LiveDbIntegrity {
    /// Sound.
    Ok,
    /// Damaged.
    Failed,
    /// Never checked, or replaced since by a restore.
    Unknown,
}

impl From<LiveDb> for LiveDbIntegrity {
    fn from(live: LiveDb) -> Self {
        match live {
            LiveDb::Ok => Self::Ok,
            LiveDb::Failed => Self::Failed,
        }
    }
}

/// A backup in the folder. `Debug` hides the id, which is a file name.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct BackupFile {
    /// Opaque for a screen; back in Rust, [`parse_id`](Self::parse_id) reads it.
    pub id: String,
    /// From the backup log, else from the name in the current time zone.
    pub created_at: UtcInstant,
    /// In bytes.
    #[specta(type = specta_typescript::Number)]
    pub size: u64,
    /// This Mac wrote it and read it back, and it still has that size.
    pub verified: bool,
    /// Whether its content is on this Mac.
    pub download: BackupDownload,
}

impl BackupFile {
    /// Reads an [`id`](Self::id) that comes back from a screen. Only the exact name of a backup file passes, so it never
    /// leads out of the backup folder.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "backup" }`.
    pub fn parse_id(id: &str) -> Result<BackupName, CoreError> {
        id.parse().map_err(|_| NOT_FOUND)
    }
}

/// No file name.
impl fmt::Debug for BackupFile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BackupFile")
            .field("created_at", &self.created_at)
            .field("size", &self.size)
            .field("verified", &self.verified)
            .field("download", &self.download)
            .finish_non_exhaustive()
    }
}

/// Whether the content of a backup is on this Mac. Always `Local` outside iCloud.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BackupDownload {
    /// On this Mac.
    Local,
    /// On its way.
    Downloading,
    /// In iCloud only.
    Evicted,
}

impl From<DownloadState> for BackupDownload {
    fn from(state: DownloadState) -> Self {
        match state {
            DownloadState::Local => Self::Local,
            DownloadState::Downloading => Self::Downloading,
            DownloadState::Evicted => Self::Evicted,
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn outcomes_have_the_json_of_the_contract() {
        let json_of = |outcome: harvey_backup::BackupOutcome| {
            serde_json::to_value(BackupOutcome::from(outcome)).unwrap()
        };
        use harvey_backup::BackupOutcome as Logged;
        assert_eq!(json_of(Logged::Ok), json!({ "kind": "ok" }));
        assert_eq!(
            json_of(Logged::SkippedNoChange),
            json!({ "kind": "skipped_no_change" })
        );
        for failure in harvey_backup::BackupFailure::ALL {
            assert_eq!(
                json_of(Logged::Failed(failure)),
                json!({ "kind": "failed", "key": failure.key() })
            );
        }
    }

    #[test]
    fn kinds_have_the_json_of_the_contract() {
        let kinds = [
            FolderKind::ICloudDrive,
            FolderKind::Local,
            FolderKind::External,
        ]
        .map(BackupFolderKind::from);
        assert_eq!(json!(kinds), json!(["icloud_drive", "local", "external"]));
        let downloads = [
            DownloadState::Local,
            DownloadState::Downloading,
            DownloadState::Evicted,
        ]
        .map(BackupDownload::from);
        assert_eq!(json!(downloads), json!(["local", "downloading", "evicted"]));
        let live = [LiveDb::Ok, LiveDb::Failed].map(LiveDbIntegrity::from);
        assert_eq!(json!(live), json!(["ok", "failed"]));
        assert_eq!(json!(LiveDbIntegrity::Unknown), json!("unknown"));
        let states = [
            BackupFolderState::Ok,
            BackupFolderState::Unreachable,
            BackupFolderState::NotSet,
        ];
        assert_eq!(json!(states), json!(["ok", "unreachable", "not_set"]));
    }

    #[test]
    fn only_the_exact_name_of_a_backup_is_an_id() {
        for id in [
            "Harvey-20261202-003045.harvey-backup",
            "Harvey-20261202-003045-2.harvey-backup",
        ] {
            assert_eq!(BackupFile::parse_id(id).unwrap().file_name(), id);
        }
        for id in [
            "",
            "../Harvey-20261202-003045.harvey-backup",
            "/tmp/Harvey-20261202-003045.harvey-backup",
            "Harvey-20261202-003045.harvey-backup/..",
            "Harvey-20261202-003045.harvey-backup\0",
            "harvey-20261202-003045.harvey-backup",
            "Harvey-20261302-003045.harvey-backup",
            "Harvey-20261202-003045-1.harvey-backup",
        ] {
            let refused = CoreError::NotFound { entity: "backup" };
            assert_eq!(BackupFile::parse_id(id).unwrap_err(), refused, "{id:?}");
        }
    }
}
