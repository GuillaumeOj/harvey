//! `BackupError`: fixed kinds only, never a path, a value, key material or a library message (NFR-02).

use std::io;

use harvey_db::DbError;

use crate::key_store::KeyStoreError;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum BackupError {
    /// The copy of the database is corrupt, or making it hit corruption. No backup was made.
    #[error("database integrity check failed")]
    IntegrityFailed,
    /// The snapshot does not fit in a ustar entry (8 GiB − 1).
    #[error("database too large to back up")]
    TooLarge,
    #[error("backup cannot be decrypted: {0}")]
    DecryptFailed(DecryptFailure),
    /// The database does not hash to the manifest's `db_sha256` (on opening), or changed while it was archived.
    #[error("database checksum mismatch")]
    ChecksumMismatch,
    /// Written by a newer Harvey: its `format_version` is above [`FORMAT_VERSION`](crate::FORMAT_VERSION).
    #[error("unsupported backup format version")]
    UnsupportedFormat,
    /// A typed or pasted recovery key with a wrong prefix, length, alphabet or checksum.
    #[error("invalid recovery key")]
    RecoveryKeyInvalid,
    /// The key is not in the key store: the user must enter the recovery key.
    #[error("backup key missing")]
    KeyMissing,
    /// The key store refused (denied prompt, locked keychain) or failed. Never means that the key is missing.
    #[error("backup key access denied")]
    KeyAccessDenied,
    #[error("i/o error: {0:?}")]
    Io(io::ErrorKind),
    #[error(transparent)]
    Database(DbError),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum DecryptFailure {
    /// Wrong key, or a damaged key stanza: age cannot tell them apart.
    #[error("no matching key")]
    NoMatchingKey,
    /// Tampered or truncated file, not a backup at all, or an archive that breaks the ADR-007 layout.
    #[error("damaged")]
    Damaged,
}

impl BackupError {
    pub(crate) const DAMAGED: Self = Self::DecryptFailed(DecryptFailure::Damaged);
    pub(crate) const NO_MATCHING_KEY: Self = Self::DecryptFailed(DecryptFailure::NoMatchingKey);
}

impl From<io::Error> for BackupError {
    fn from(e: io::Error) -> Self {
        Self::Io(e.kind())
    }
}

/// SQLite saying that the file is corrupt (`CORRUPT`, `NOTADB`) is [`IntegrityFailed`](Self::IntegrityFailed).
impl From<sqlx::Error> for BackupError {
    fn from(e: sqlx::Error) -> Self {
        const SQLITE_CORRUPT: i32 = 11;
        const SQLITE_NOTADB: i32 = 26;
        match DbError::from(e) {
            DbError::Sqlite { code, .. }
                if matches!(code & 0xff, SQLITE_CORRUPT | SQLITE_NOTADB) =>
            {
                Self::IntegrityFailed
            }
            e => Self::Database(e),
        }
    }
}

impl From<KeyStoreError> for BackupError {
    fn from(e: KeyStoreError) -> Self {
        match e {
            // An item that holds no key is as good as none: only the recovery key helps.
            KeyStoreError::Missing | KeyStoreError::Invalid => Self::KeyMissing,
            KeyStoreError::AccessDenied | KeyStoreError::Locked | KeyStoreError::Other { .. } => {
                Self::KeyAccessDenied
            }
        }
    }
}
