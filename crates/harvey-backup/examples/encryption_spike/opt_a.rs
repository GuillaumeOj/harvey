//! Option A: the `age` crate. X25519 recipient, STREAM ChaCha20-Poly1305
//! payload (64 KiB chunks), streamed with `wrap_output` / `decrypt`.
//!
//! The file is a plain age v1 file. Next to the X25519 stanza it carries a
//! custom `-> harvey-v1 <key-id> <format-version>` stanza (empty body), written
//! by [`HarveyStanza`]; age identities skip stanzas they do not know.

use std::collections::HashSet;
use std::fs::File;
use std::io::{BufReader, BufWriter, Write};
use std::path::Path;
use std::str::FromStr;
use std::{fmt, iter};

use age::secrecy::ExposeSecret;
use age::x25519;
use age_core::format::{FileKey, Stanza};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::container::{self, FORMAT_VERSION, Manifest, SnapshotInfo, rfc3339_utc};
use crate::error::{Result, SpikeError};
use crate::output::CiphertextFile;
use crate::recovery::hex;

pub const STANZA_TAG: &str = "harvey-v1";
const IO_BUFFER: usize = 256 * 1024;

/// The backup key and, in option A, the recovery key itself (the
/// `AGE-SECRET-KEY-1…` identity). `Debug` shows only the public recipient.
pub struct AgeKey(x25519::Identity);

impl AgeKey {
    pub fn generate() -> Self {
        Self(x25519::Identity::generate())
    }

    pub fn recipient(&self) -> x25519::Recipient {
        self.0.to_public()
    }

    pub fn identity(&self) -> &x25519::Identity {
        &self.0
    }

    /// First 8 bytes of `SHA-256(recipient string)`, as hex: the key id in the
    /// `harvey-v1` stanza and the Keychain account name.
    pub fn key_id(&self) -> String {
        hex(&Sha256::digest(self.recipient().to_string().as_bytes())[..8])
    }

    /// A standard age identity file, usable as-is with `age -d -i`.
    pub fn to_identity_file(&self) -> Zeroizing<String> {
        Zeroizing::new(format!(
            "# created: {}\n# public key: {}\n{}\n",
            rfc3339_utc(std::time::SystemTime::now()),
            self.recipient(),
            self.0.to_string().expose_secret()
        ))
    }

    /// Parses an identity file or a bare `AGE-SECRET-KEY-1…` line. Lines
    /// starting with `#` and blank lines are skipped.
    pub fn from_identity_file(text: &str) -> Result<Self> {
        let line = text
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty() && !l.starts_with('#'))
            .ok_or(SpikeError::InvalidRecoveryKey("no identity line"))?;
        x25519::Identity::from_str(line)
            .map(Self)
            .map_err(|_| SpikeError::InvalidRecoveryKey("not an age X25519 identity"))
    }
}

impl fmt::Debug for AgeKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AgeKey")
            .field("recipient", &self.recipient().to_string())
            .field("secret", &"<redacted>")
            .finish()
    }
}

/// A recipient that wraps nothing: it only adds `-> harvey-v1 <key-id>
/// <format-version>` to the header, to carry the key id and container version
/// in clear. The header MAC covers it, so it cannot be altered undetected.
#[derive(Debug)]
pub struct HarveyStanza {
    pub key_id: String,
    pub format_version: u32,
}

impl age::Recipient for HarveyStanza {
    fn wrap_file_key(
        &self,
        _file_key: &FileKey,
    ) -> std::result::Result<(Vec<Stanza>, HashSet<String>), age::EncryptError> {
        Ok((
            vec![Stanza {
                tag: STANZA_TAG.to_owned(),
                args: vec![self.key_id.clone(), self.format_version.to_string()],
                body: Vec::new(),
            }],
            HashSet::new(),
        ))
    }
}

/// Where the custom stanza goes relative to the X25519 stanza (the interop
/// check tries both).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StanzaOrder {
    X25519First,
    HarveyFirst,
}

pub fn encrypt(db: &Path, out: &Path, key: &AgeKey, info: &SnapshotInfo) -> Result<Manifest> {
    encrypt_with(db, out, key, info, StanzaOrder::X25519First)
}

pub fn encrypt_with(
    db: &Path,
    out: &Path,
    key: &AgeKey,
    info: &SnapshotInfo,
    order: StanzaOrder,
) -> Result<Manifest> {
    let x25519 = key.recipient();
    let tag = HarveyStanza {
        key_id: key.key_id(),
        format_version: FORMAT_VERSION,
    };
    let recipients: [&dyn age::Recipient; 2] = match order {
        StanzaOrder::X25519First => [&x25519, &tag],
        StanzaOrder::HarveyFirst => [&tag, &x25519],
    };
    let encryptor = age::Encryptor::with_recipients(recipients.into_iter())
        .map_err(|_| SpikeError::Encrypt("age rejected the recipient set"))?;

    let tmp = CiphertextFile::next_to(out)?;
    let stream = encryptor.wrap_output(BufWriter::with_capacity(IO_BUFFER, tmp.writer()?))?;
    let (stream, manifest) = container::write_archive(stream, db, info)?;
    stream.finish()?.flush()?;
    tmp.persist(out)?;
    Ok(manifest)
}

pub fn decrypt(input: &Path, out: &Path, tmp_dir: &Path, key: &AgeKey) -> Result<Manifest> {
    let file = BufReader::with_capacity(IO_BUFFER, File::open(input)?);
    let decryptor = age::Decryptor::new_buffered(file).map_err(map_decrypt_error)?;
    let plain = decryptor
        .decrypt(iter::once(key.identity() as &dyn age::Identity))
        .map_err(map_decrypt_error)?;
    container::restore(plain, tmp_dir, out)
}

/// Passphrase (scrypt) recipient, for the comparison only: age requires a
/// scrypt stanza to be the only stanza in its file, so it cannot sit next to
/// the X25519 backup key as a recovery path. Used by the tests.
#[cfg(test)]
pub fn encrypt_with_passphrase(
    db: &Path,
    out: &Path,
    passphrase: &str,
    work_factor: u8,
    info: &SnapshotInfo,
) -> Result<Manifest> {
    let mut recipient = age::scrypt::Recipient::new(passphrase.to_owned().into());
    recipient.set_work_factor(work_factor);
    let encryptor = age::Encryptor::with_recipients(iter::once(&recipient as &dyn age::Recipient))
        .map_err(|_| SpikeError::Encrypt("age rejected the passphrase recipient"))?;
    let tmp = CiphertextFile::next_to(out)?;
    let stream = encryptor.wrap_output(BufWriter::with_capacity(IO_BUFFER, tmp.writer()?))?;
    let (stream, manifest) = container::write_archive(stream, db, info)?;
    stream.finish()?.flush()?;
    tmp.persist(out)?;
    Ok(manifest)
}

#[cfg(test)]
pub fn decrypt_with_passphrase(
    input: &Path,
    out: &Path,
    tmp_dir: &Path,
    passphrase: &str,
) -> Result<Manifest> {
    let file = BufReader::with_capacity(IO_BUFFER, File::open(input)?);
    let decryptor = age::Decryptor::new_buffered(file).map_err(map_decrypt_error)?;
    let identity = age::scrypt::Identity::new(passphrase.to_owned().into());
    let plain = decryptor
        .decrypt(iter::once(&identity as &dyn age::Identity))
        .map_err(map_decrypt_error)?;
    container::restore(plain, tmp_dir, out)
}

/// Tries to put a scrypt stanza next to an X25519 stanza. Returns age's error.
pub fn try_mixing_passphrase_with_x25519(key: &AgeKey) -> Option<age::EncryptError> {
    let scrypt = age::scrypt::Recipient::new("not used".to_owned().into());
    let x25519 = key.recipient();
    let recipients: [&dyn age::Recipient; 2] = [&x25519, &scrypt];
    age::Encryptor::with_recipients(recipients.into_iter()).err()
}

fn map_decrypt_error(error: age::DecryptError) -> SpikeError {
    use age::DecryptError as E;
    match error {
        // X25519 identities skip stanzas they cannot open (NoMatchingKeys);
        // the scrypt identity claims its stanza and fails it (wrong passphrase).
        // age cannot tell a wrong key from a tampered X25519 stanza (ephemeral
        // share or wrapped key): both are NoMatchingKeys, so a flipped byte
        // there reports WrongKey, not Authentication.
        E::NoMatchingKeys | E::DecryptionFailed => SpikeError::WrongKey,
        E::Io(e) => match e.kind() {
            std::io::ErrorKind::InvalidData | std::io::ErrorKind::UnexpectedEof => {
                SpikeError::Authentication
            }
            kind => SpikeError::Io(kind),
        },
        // Header MAC, header syntax, stanza decryption, unknown version.
        _ => SpikeError::Authentication,
    }
}
