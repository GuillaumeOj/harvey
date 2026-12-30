//! The age file: X25519 plus Harvey's `harvey-v1 <key id> <format version>` stanza (ADR-007). Every cryptographic
//! operation is age's.

use std::cell::Cell;
use std::collections::HashSet;
use std::io::{self, BufReader, BufWriter, ErrorKind, Read};
use std::num::IntErrorKind;
use std::path::Path;

use age::{DecryptError, Decryptor, Encryptor, Identity as _};
use age_core::format::{FileKey, Stanza};
use harvey_db::DataDir;
use harvey_db::time::UtcInstant;
use jiff::tz::TimeZone;

use crate::archive::{self, FORMAT_VERSION, Manifest};
use crate::destination::PREFIX;
use crate::error::BackupError;
use crate::hash::Hashing;
use crate::key::{BackupKey, KeyId};
use crate::key_store::KeyStore;
use crate::local_copy::{self, LocalCopy};
use crate::prepared::PreparedCopy;
use crate::snapshot::{LiveDb, Snapshot};
use crate::temp::TempFile;

const STANZA_TAG: &str = "harvey-v1";
const BUFFER: usize = 256 * 1024;

/// A complete encrypted backup in a private temp file, deleted on drop: copy it to its destination.
#[derive(Debug)]
pub struct EncryptedBackup {
    file: TempFile,
    size: u64,
    sha256: String,
    key_id: KeyId,
    created_at: UtcInstant,
    manifest: Manifest,
    live_db: LiveDb,
}

impl EncryptedBackup {
    /// Keeps the backup in the `snapshots/` directory of `data_dir`, the one it was made in, as
    /// `<prefix>-YYYYMMDD-HHMMSS.harvey-backup`: its own date, in `time_zone`. See `local_copy`.
    ///
    /// # Errors
    ///
    /// [`BackupError::Io`].
    pub fn save_in_snapshots(
        &self,
        data_dir: &DataDir,
        prefix: &str,
        time_zone: &TimeZone,
    ) -> Result<(), BackupError> {
        let prefix = format!("{prefix}-");
        local_copy::save(&self.file, data_dir, &prefix, self.created_at, time_zone).map(drop)
    }

    /// [`save_in_snapshots`](Self::save_in_snapshots) as `Harvey-YYYYMMDD-HHMMSS.harvey-backup`: a regular local copy,
    /// which [`rotate_local_copies`](crate::rotate_local_copies) deletes in its turn. `generation` is the live
    /// database's, read before the snapshot; `None` when it could not be read.
    ///
    /// # Errors
    ///
    /// [`BackupError::Io`].
    pub fn save_local_copy(
        &self,
        data_dir: &DataDir,
        time_zone: &TimeZone,
        generation: Option<i64>,
    ) -> Result<LocalCopy, BackupError> {
        let name = local_copy::save(&self.file, data_dir, PREFIX, self.created_at, time_zone)?;
        Ok(LocalCopy {
            name,
            created_at: self.created_at,
            key_id: self.key_id.clone(),
            size: self.size,
            last_change_log_id: self.manifest.last_change_log_id,
            generation,
        })
    }

    #[must_use]
    pub fn path(&self) -> &Path {
        self.file.path()
    }

    #[must_use]
    pub fn size(&self) -> u64 {
        self.size
    }

    /// SHA-256 of the encrypted file, lower-case hex (for the backup log; the manifest has the database's).
    #[must_use]
    pub fn sha256(&self) -> &str {
        &self.sha256
    }

    #[must_use]
    pub fn key_id(&self) -> &KeyId {
        &self.key_id
    }

    /// When the snapshot was made: the backup's date, in its file name too.
    #[must_use]
    pub fn created_at(&self) -> UtcInstant {
        self.created_at
    }

    #[must_use]
    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    #[must_use]
    pub fn live_db(&self) -> LiveDb {
        self.live_db
    }
}

impl Snapshot {
    /// Archives and encrypts the snapshot to `key`, then deletes the plaintext. Blocking: seconds for a large database.
    pub fn encrypt(
        self,
        key: &BackupKey,
        app_version: &str,
    ) -> Result<EncryptedBackup, BackupError> {
        let file = TempFile::create(&self.data_dir)?;
        let key_id = key.id();
        let recipient = key.identity().to_public();
        let stanza = HarveyStanza(key_id.clone());
        let recipients: [&dyn age::Recipient; 2] = [&recipient, &stanza];
        let out = BufWriter::with_capacity(BUFFER, Hashing::new(file.file()));
        let encrypted = Encryptor::with_recipients(recipients.into_iter())
            .map_err(|_| BackupError::Io(ErrorKind::InvalidInput))?
            .wrap_output(out)?;
        let (encrypted, manifest) = archive::write(encrypted, &self, app_version)?;
        let out = encrypted
            .finish()?
            .into_inner()
            .map_err(io::IntoInnerError::into_error)?;
        let (sha256, size) = out.finish();
        Ok(EncryptedBackup {
            file,
            size,
            sha256,
            key_id,
            created_at: self.created_at,
            manifest,
            live_db: self.live_db,
        })
    }
}

/// Wraps nothing: it only adds the key id and the format version to the header, in clear but covered by its MAC.
struct HarveyStanza(KeyId);

impl age::Recipient for HarveyStanza {
    fn wrap_file_key(
        &self,
        _: &FileKey,
    ) -> Result<(Vec<Stanza>, HashSet<String>), age::EncryptError> {
        let stanza = Stanza {
            tag: STANZA_TAG.to_owned(),
            args: vec![self.0.to_string(), FORMAT_VERSION.to_string()],
            body: Vec::new(),
        };
        Ok((vec![stanza], HashSet::new()))
    }
}

/// Which keys may open a backup.
#[derive(Debug, Clone, Copy)]
pub enum KeySource<'a> {
    /// This key only (a recovery key the user entered).
    Key(&'a BackupKey),
    /// The stored key that the file names, else every stored key.
    Store(&'a dyn KeyStore),
}

/// A decrypted database that matches its manifest, in a private temp file deleted on drop. Its `integrity_check` and
/// schema version are the caller's to check.
#[derive(Debug)]
pub struct VerifiedSnapshot {
    file: TempFile,
    manifest: Manifest,
    key_id: KeyId,
}

impl VerifiedSnapshot {
    #[must_use]
    pub fn path(&self) -> &Path {
        self.file.path()
    }

    #[must_use]
    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    /// The key that opened the backup.
    #[must_use]
    pub fn key_id(&self) -> &KeyId {
        &self.key_id
    }

    /// Moves the database into a private directory of its own, where it can be migrated and written to.
    ///
    /// # Errors
    ///
    /// [`BackupError::Io`]; nothing is left behind.
    pub fn into_prepared(self, data_dir: &DataDir) -> Result<PreparedCopy, BackupError> {
        PreparedCopy::new(data_dir, &self.file, self.manifest)
    }
}

/// Decrypts `input` into a temp file of `data_dir` and verifies all of it. On any error nothing is left behind.
/// Blocking, and a [`KeySource::Store`] may show a system prompt.
///
/// # Errors
///
/// - [`BackupError::UnsupportedFormat`]: written by a newer Harvey;
/// - [`BackupError::DecryptFailed`], [`BackupError::ChecksumMismatch`]: wrong key, or damaged file;
/// - [`BackupError::KeyMissing`]: no stored key opens it, and the one it names is not stored (or it names none and
///   nothing is stored): ask for the recovery key;
/// - [`BackupError::KeyAccessDenied`]: the store refused a key that might have opened it;
/// - [`BackupError::Io`].
pub fn open_backup(
    data_dir: &DataDir,
    input: impl Read,
    keys: KeySource<'_>,
) -> Result<VerifiedSnapshot, BackupError> {
    let picker = KeyPicker {
        keys,
        outcome: Cell::new(Err(BackupError::NO_MATCHING_KEY)),
    };
    // Not `new_buffered`: it reads up to a line break before it looks at anything, so a large file without one (a backup
    // zeroed by a failing disk) would end up in memory.
    let plain = Decryptor::new(BufReader::with_capacity(BUFFER, input))
        .and_then(|d| d.decrypt(std::iter::once(&picker as &dyn age::Identity)));
    let plain = match plain {
        Ok(plain) => plain,
        Err(DecryptError::NoMatchingKeys) => {
            return Err(picker
                .outcome
                .into_inner()
                .err()
                .unwrap_or(BackupError::NO_MATCHING_KEY));
        }
        Err(DecryptError::Io(e)) if e.kind() != ErrorKind::UnexpectedEof => return Err(e.into()),
        Err(_) => return Err(BackupError::DAMAGED),
    };
    let key_id = picker.outcome.into_inner()?;
    let file = TempFile::create(data_dir)?;
    let manifest = archive::read(plain, file.file())?;
    Ok(VerifiedSnapshot {
        file,
        manifest,
        key_id,
    })
}

/// Chooses the key once age has parsed the header, so that stored keys are loaded only when they are needed.
struct KeyPicker<'a> {
    keys: KeySource<'a>,
    /// The key that matched, or why none did. age only carries its own errors.
    outcome: Cell<Result<KeyId, BackupError>>,
}

type Unwrapped = Option<Result<FileKey, DecryptError>>;

impl age::Identity for KeyPicker<'_> {
    fn unwrap_stanza(&self, stanza: &Stanza) -> Unwrapped {
        self.unwrap_stanzas(std::slice::from_ref(stanza))
    }

    fn unwrap_stanzas(&self, stanzas: &[Stanza]) -> Unwrapped {
        match self.pick(stanzas) {
            Ok((id, file_key)) => {
                self.outcome.set(Ok(id));
                Some(file_key)
            }
            Err(e) => {
                self.outcome.set(Err(e));
                None
            }
        }
    }
}

impl KeyPicker<'_> {
    fn pick(
        &self,
        stanzas: &[Stanza],
    ) -> Result<(KeyId, Result<FileKey, DecryptError>), BackupError> {
        // Not authenticated yet: a hint to refuse early and to try the right key first.
        let args = stanzas
            .iter()
            .find(|s| s.tag == STANZA_TAG)
            .map_or(&[][..], |s| &s.args);
        if args.get(1).is_some_and(|version| is_newer(version)) {
            return Err(BackupError::UnsupportedFormat);
        }
        let attempt = |key: &BackupKey| {
            let file_key = key.identity().unwrap_stanzas(stanzas)?;
            Some((key.id(), file_key))
        };
        let store = match self.keys {
            KeySource::Key(key) => return attempt(key).ok_or(BackupError::NO_MATCHING_KEY),
            KeySource::Store(store) => store,
        };

        let open = |id: &KeyId| attempt(&store.load(id)?).ok_or(BackupError::NO_MATCHING_KEY);
        let named: Option<KeyId> = args.first().and_then(|id| id.parse().ok());
        // What to answer when no key opens the file.
        let mut failure = BackupError::KeyMissing;
        if let Some(id) = &named {
            match open(id) {
                Err(BackupError::KeyAccessDenied) => return Err(BackupError::KeyAccessDenied),
                Err(e) => failure = e,
                found => return found,
            }
        }
        for id in store.list()? {
            if Some(&id) == named.as_ref() {
                continue;
            }
            match open(&id) {
                Err(BackupError::KeyAccessDenied) => failure = BackupError::KeyAccessDenied,
                // That another key does not match says nothing when the file names its own.
                Err(BackupError::DecryptFailed(_))
                    if named.is_none() && failure == BackupError::KeyMissing =>
                {
                    failure = BackupError::NO_MATCHING_KEY;
                }
                Err(_) => {}
                found => return found,
            }
        }
        Err(failure)
    }
}

fn is_newer(version: &str) -> bool {
    match version.parse::<u32>() {
        Ok(version) => version > FORMAT_VERSION,
        Err(e) => *e.kind() == IntErrorKind::PosOverflow,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newer_versions() {
        for (version, newer) in [
            ("0", false),
            ("1", false),
            ("2", true),
            ("99999999999", true),
            ("x", false),
            ("", false),
        ] {
            assert_eq!(is_newer(version), newer, "{version}");
        }
    }
}
