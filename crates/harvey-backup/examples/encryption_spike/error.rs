//! The spike's error type (NFR-02).
//!
//! No variant carries key bytes, plaintext or a path: only static reasons, a
//! format version or an [`io::ErrorKind`]. `Debug` and `Display` are therefore
//! safe to log; `tests::error_output_has_no_secret` checks it.

use std::io;

/// Every failure of the spike's encrypt and decrypt paths.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum SpikeError {
    /// An I/O failure that is not a ciphertext authentication failure.
    #[error("i/o error ({0:?})")]
    Io(io::ErrorKind),
    /// No stanza (option A) or key id (option B) matches the given key.
    #[error("wrong key: this backup was not encrypted to this key")]
    WrongKey,
    /// The recovery key text is malformed or its checksum does not match.
    #[error("invalid recovery key: {0}")]
    InvalidRecoveryKey(&'static str),
    /// A header MAC, a wrapped key or a payload chunk failed to authenticate,
    /// or the stream ended before its final chunk (truncation).
    #[error("the backup is corrupted or truncated (authentication failed)")]
    Authentication,
    /// The container's `format_version` is newer than this build understands.
    #[error("unsupported backup format version {0}")]
    UnsupportedVersion(u32),
    /// The authenticated plaintext is not the expected two-entry archive.
    #[error("invalid backup archive: {0}")]
    Format(&'static str),
    /// The restored database does not hash to the manifest's `db_sha256`.
    #[error("the database checksum does not match the manifest")]
    ChecksumMismatch,
    /// The encryptor could not be set up.
    #[error("encryption setup failed: {0}")]
    Encrypt(&'static str),
}

impl From<io::Error> for SpikeError {
    fn from(error: io::Error) -> Self {
        Self::Io(error.kind())
    }
}

/// An I/O error raised by a decrypting stream: `InvalidData` (a chunk failed
/// to authenticate) and `UnexpectedEof` (truncation) mean a damaged backup;
/// anything else is a real I/O failure.
pub fn stream_error(kind: io::ErrorKind) -> SpikeError {
    match kind {
        io::ErrorKind::InvalidData | io::ErrorKind::UnexpectedEof => SpikeError::Authentication,
        kind => SpikeError::Io(kind),
    }
}

pub type Result<T> = std::result::Result<T, SpikeError>;
