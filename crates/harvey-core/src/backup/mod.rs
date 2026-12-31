//! Backups and their key (SPEC §3.14, ADR-007, #62), behind the feature `backup`: only Harvey.app links the encryption
//! and the Keychain (`tests/dependency_guard.rs`).
//!
//! - [`BackupService`]: this Mac's backup key, its recovery key, and encrypted backups.
//! - [`BackupRunner`]: the backups to the user's folder (#63): when they run ([`BackupScheduler`]), one attempt at a
//!   time, the backup log, the status with its alert, and the list. It also keeps the local copies (#64), with or without a folder.
//! - [`PreMigrationCopy`]: the copy that the migration runner keeps before it changes the schema (#64).
//! - The key itself is in a [`KeyStore`] (the login keychain on macOS). Which one is active, and whether its recovery
//!   key is saved, are two `Device`, `Internal` settings: [`BACKUP_KEY_REF`](crate::settings::BACKUP_KEY_REF) and
//!   [`BACKUP_RECOVERY_KEY_SAVED_AT`](crate::settings::BACKUP_RECOVERY_KEY_SAVED_AT).
//! - [`restore`]: replaces the content of the live database with a backup (#65).
//! - [`export`]: every table as JSON or CSV, not encrypted (FR-129, #67).
//!
//! No key and no path is ever in an error, a `Debug` or a log (NFR-02).

mod alert;
mod error;
pub mod export;
mod pre_migration;
pub mod restore;
mod runner;
mod scheduler;
mod service;
mod types;

pub use harvey_backup::{
    BackupKey, BackupName, BackupTrigger, DestinationPlatform, EncryptedBackup, KeyId, KeyStore,
    KeyStoreError, LiveDb, Manifest, SecretText, VerifiedSnapshot, if_supported, sync_file,
};
#[cfg(any(
    not(target_os = "macos"),
    feature = "fake-platform",
    feature = "test-util"
))]
pub use harvey_backup::{FakeKeyStore, FakePlatform};
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
pub use harvey_backup::{KeychainKeyStore, MacPlatform};
pub use pre_migration::PreMigrationCopy;
pub use runner::{BackupEvent, BackupRunner};
pub use scheduler::{BackupHistory, BackupScheduler};
pub use service::{BackupService, KeyImport};
pub use types::{
    BackupAlert, BackupAttempt, BackupDownload, BackupFailure, BackupFile, BackupFolderInfo,
    BackupFolderKind, BackupFolderLocation, BackupFolderState, BackupOutcome, BackupStatus,
    LiveDbIntegrity,
};
