//! Snapshot, encryption, retention and restore (ADR-007).
//!
//! - [`snapshot`](fn@snapshot) copies the live database into a private temp file and checks the copy;
//! - [`Snapshot::encrypt`] turns it into one encrypted, self-describing file;
//! - [`open_backup`] decrypts and verifies such a file;
//! - [`BackupKey`] is the key, [`KeyStore`] where it is kept (Keychain on macOS, plus a fake), and its text form is the
//!   recovery key;
//! - [`Destination`] is the folder the user chose: it writes, verifies and lists the backups there, through a
//!   [`DestinationPlatform`] for what only macOS can answer. [`FolderProbe`] keeps a dead volume from blocking a status;
//! - [`plan_prune`] says which of them to keep, [`Destination::delete`] deletes the others;
//! - [`BackupLog`] remembers the attempts, outside the database;
//! - [`EncryptedBackup::save_in_snapshots`] keeps a backup next to the database: a safety copy. The regular ones
//!   ([`EncryptedBackup::save_local_copy`]) are rotated by [`rotate_local_copies`];
//! - [`BackupFile`] reads a backup from the disk, [`PreparedCopy`] is one opened for a restore;
//! - [`clean_temp_files`] removes what a crash left behind.
//!
//! Plaintext exists only in `DataDir::tmp_dir()`. No error, `Debug` or log holds a key, a path, a file name or a value
//! (NFR-02).
//!
//! Allowed workspace dependencies: `harvey-db`.

mod archive;
mod backup_log;
mod check;
mod crypto;
mod destination;
mod error;
mod hash;
mod key;
mod key_store;
mod local_copy;
mod prepared;
mod recovery;
mod retention;
mod snapshot;
mod source;
mod sys;
mod temp;

// Fake implementation, also used by tests.
#[cfg(any(
    not(target_os = "macos"),
    feature = "fake-platform",
    feature = "test-util"
))]
mod fake;
// Real implementation; gated by `target_os`, never by the feature alone. Its rules are also tested elsewhere.
#[cfg(any(test, all(target_os = "macos", not(feature = "fake-platform"))))]
mod keychain;

pub use archive::{FORMAT_VERSION, Manifest};
pub use backup_log::{
    BackupFailure, BackupLog, BackupLogEntry, BackupOutcome, BackupTrigger, OpenAttempt,
    OutcomeInvalid,
};
pub use check::{
    StopFlag, StopOnDrop, check_foreign_keys, check_integrity, record_counts, stop_with,
};
pub use crypto::{EncryptedBackup, KeySource, VerifiedSnapshot, open_backup};
#[cfg(any(
    not(target_os = "macos"),
    feature = "fake-platform",
    feature = "test-util"
))]
pub use destination::FakePlatform;
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
pub use destination::MacPlatform;
pub use destination::{
    BackupName, BackupNameInvalid, COORDINATION_LIMIT, CoordinatedWrite, CoordinationError,
    Destination, DestinationError, DestinationPlatform, DownloadState, FolderHealth, FolderKind,
    FolderProbe, ListedBackup, PROBE_LIMIT, ResolvedBookmark, WAKE_LIMIT, WrittenBackup,
};
pub use error::{BackupError, DecryptFailure};
#[cfg(any(
    not(target_os = "macos"),
    feature = "fake-platform",
    feature = "test-util"
))]
pub use fake::FakeKeyStore;
pub use key::{BackupKey, KeyId, KeyIdInvalid, SecretText};
pub use key_store::{KeyStore, KeyStoreError};
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
pub use keychain::KeychainKeyStore;
pub use local_copy::{LocalCopy, Rotation, rotate_local_copies};
pub use prepared::PreparedCopy;
pub use retention::{BackupMeta, PrunePlan, RetentionPolicy, plan_prune};
pub use snapshot::{LiveDb, Snapshot, snapshot};
pub use source::BackupFile;
pub use sys::{if_supported, sync_file};
pub use temp::clean_temp_files;
