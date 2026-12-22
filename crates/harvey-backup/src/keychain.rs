//! [`KeyStore`] on the macOS login keychain: one generic password item per key (ADR-007).
//!
//! The rules live here and are tested everywhere against an in-memory [`Items`]; [`sec_item`] only makes the system
//! calls.

#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod sec_item;
mod status;

use std::fmt;

use harvey_db::Channel;
use zeroize::Zeroizing;

use crate::key::{BackupKey, KeyId};
use crate::key_store::{KeyStore, KeyStoreError};

/// The Keychain service of the backup keys.
///
/// Fixed for good once released: under another name, Harvey would not find the keys it stored.
#[must_use]
pub fn backup_key_service(channel: Channel) -> String {
    format!("{}.backup-key", channel.suffix())
}

/// The backup keys in the login keychain. Never synchronised to iCloud. Any program other than the one that stored a
/// key gets a system prompt.
#[derive(Debug)]
pub struct KeychainKeyStore {
    items: Box<dyn Items>,
}

#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
impl KeychainKeyStore {
    /// `service` is [`backup_key_service`], or a throwaway name in a test.
    #[must_use]
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            items: Box::new(sec_item::SecItems::new(service.into())),
        }
    }
}

/// The generic password items of one service, by account. Errors are raw `OSStatus` values.
trait Items: Send + Sync + fmt::Debug {
    /// Fails with [`status::DUPLICATE_ITEM`] when the account exists.
    fn add(&self, account: &str, secret: &[u8]) -> Result<(), i32>;
    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, i32>;
    /// Reads no secret, so it never prompts.
    fn accounts(&self) -> Result<Vec<String>, i32>;
    fn remove(&self, account: &str) -> Result<(), i32>;
}

impl KeyStore for KeychainKeyStore {
    fn load(&self, id: &KeyId) -> Result<BackupKey, KeyStoreError> {
        let secret = self.items.read(id.as_str()).map_err(status::to_error)?;
        std::str::from_utf8(&secret)
            .ok()
            .and_then(|text| BackupKey::from_identity(text).ok())
            .filter(|key| key.id() == *id)
            .ok_or(KeyStoreError::Invalid)
    }

    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError> {
        let id = key.id();
        let identity = key.to_identity();
        match self.items.add(id.as_str(), identity.expose().as_bytes()) {
            Ok(()) => Ok(()),
            // Never overwritten: what is there may be the only copy of a key.
            Err(status::DUPLICATE_ITEM) => match self.load(&id) {
                Ok(stored) if stored.to_identity().expose() == identity.expose() => Ok(()),
                Ok(_) => Err(KeyStoreError::Invalid),
                // Deleted in between: the key is not stored, and "missing" would be a lie about the request.
                Err(KeyStoreError::Missing) => Err(status::to_error(status::DUPLICATE_ITEM)),
                Err(e) => Err(e),
            },
            Err(code) => Err(status::to_error(code)),
        }
    }

    fn list(&self) -> Result<Vec<KeyId>, KeyStoreError> {
        let accounts = match self.items.accounts() {
            Ok(accounts) => accounts,
            Err(status::ITEM_NOT_FOUND) => Vec::new(),
            Err(code) => return Err(status::to_error(code)),
        };
        // An account that is not a key id is not ours.
        let mut ids: Vec<KeyId> = accounts.iter().filter_map(|a| a.parse().ok()).collect();
        ids.sort();
        Ok(ids)
    }

    fn delete(&self, id: &KeyId) -> Result<(), KeyStoreError> {
        self.items.remove(id.as_str()).map_err(status::to_error)
    }
}

#[cfg(test)]
mod tests;
