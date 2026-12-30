//! The backup key: an age X25519 identity (ADR-007).

use std::fmt;
use std::str::FromStr;

use age::secrecy::ExposeSecret;
use age::x25519;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::error::BackupError;
use crate::hash::sha256_hex;

const KEY_ID_LEN: usize = 16;

/// Text that holds key material: zeroised on drop, `Debug` redacted, no `Display`, no serde.
#[derive(Clone)]
pub struct SecretText(Zeroizing<String>);

impl SecretText {
    pub(crate) fn new(text: Zeroizing<String>) -> Self {
        Self(text)
    }

    /// The text itself. Never log it, cache it or put it in an error; a copy is the caller's to zeroise.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

/// Takes the text over without a copy: for a key a person typed or pasted, as soon as it arrives.
impl From<String> for SecretText {
    fn from(text: String) -> Self {
        Self(Zeroizing::new(text))
    }
}

impl fmt::Debug for SecretText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretText([redacted])")
    }
}

/// Names a key without revealing it: the first 8 bytes of the SHA-256 of its `age1…` recipient, as 16 lower-case hex
/// characters. It is in clear in the backup's header, and it is the Keychain account.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(into = "String", try_from = "String")]
pub struct KeyId(String);

impl KeyId {
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for KeyId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// The text is not 16 lower-case hex characters.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("invalid key id")]
pub struct KeyIdInvalid;

impl FromStr for KeyId {
    type Err = KeyIdInvalid;

    fn from_str(s: &str) -> Result<Self, KeyIdInvalid> {
        let valid =
            s.len() == KEY_ID_LEN && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        valid.then(|| Self(s.to_owned())).ok_or(KeyIdInvalid)
    }
}

impl TryFrom<String> for KeyId {
    type Error = KeyIdInvalid;

    fn try_from(text: String) -> Result<Self, KeyIdInvalid> {
        text.parse()
    }
}

impl From<KeyId> for String {
    fn from(id: KeyId) -> Self {
        id.0
    }
}

/// The backup key, which is also the recovery key. Zeroised on drop; `Debug` shows the key id only.
#[derive(Clone)]
pub struct BackupKey(x25519::Identity);

impl BackupKey {
    /// A new random key.
    #[must_use]
    pub fn generate() -> Self {
        Self(x25519::Identity::generate())
    }

    #[must_use]
    pub fn id(&self) -> KeyId {
        let mut id = sha256_hex(self.recipient().as_bytes());
        id.truncate(KEY_ID_LEN);
        KeyId(id)
    }

    /// The public half, `age1…`.
    #[must_use]
    pub fn recipient(&self) -> String {
        self.0.to_public().to_string()
    }

    /// `AGE-SECRET-KEY-1…` (74 characters): what a [`KeyStore`](crate::KeyStore) keeps.
    #[must_use]
    pub fn to_identity(&self) -> SecretText {
        SecretText(Zeroizing::new(
            self.0.to_string().expose_secret().to_owned(),
        ))
    }

    /// The exact form [`to_identity`](Self::to_identity) gives. For text a person typed or pasted, use
    /// [`parse_recovery_key`](Self::parse_recovery_key).
    pub fn from_identity(text: &str) -> Result<Self, BackupError> {
        x25519::Identity::from_str(text)
            .map(Self)
            .map_err(|_| BackupError::RecoveryKeyInvalid)
    }

    pub(crate) fn identity(&self) -> &x25519::Identity {
        &self.0
    }
}

impl fmt::Debug for BackupKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BackupKey")
            .field("id", &self.id())
            .finish_non_exhaustive()
    }
}
