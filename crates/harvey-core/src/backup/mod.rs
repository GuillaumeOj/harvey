//! Backups and their key (SPEC §3.14, ADR-007, #62), behind the feature `backup`: only Harvey.app links the encryption
//! and the Keychain (`tests/dependency_guard.rs`).
//!
//! - [`BackupService`]: this Mac's backup key, its recovery key, and encrypted backups.
//! - The key itself is in a [`KeyStore`] (the login keychain on macOS). Which one is active, and whether its recovery
//!   key is saved, are two `Device`, `Internal` settings: [`BACKUP_KEY_REF`](crate::settings::BACKUP_KEY_REF) and
//!   [`BACKUP_RECOVERY_KEY_SAVED_AT`](crate::settings::BACKUP_RECOVERY_KEY_SAVED_AT).
//! - [`export`]: every table as JSON or CSV, not encrypted (FR-129, #67).
//!
//! No key and no path is ever in an error, a `Debug` or a log (NFR-02).

mod error;
pub mod export;
mod service;

#[cfg(any(
    not(target_os = "macos"),
    feature = "fake-platform",
    feature = "test-util"
))]
pub use harvey_backup::FakeKeyStore;
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
pub use harvey_backup::KeychainKeyStore;
pub use harvey_backup::{
    BackupKey, EncryptedBackup, KeyId, KeyStore, KeyStoreError, LiveDb, Manifest, SecretText,
    VerifiedSnapshot, if_supported, sync_file,
};
pub use service::BackupService;
