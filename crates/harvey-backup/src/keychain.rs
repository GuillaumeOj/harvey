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
fn backup_key_service(channel: Channel) -> String {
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
    /// The store of `channel`'s keys.
    #[must_use]
    pub fn new(channel: Channel) -> Self {
        Self::with_service(backup_key_service(channel))
    }

    /// Any service name: for the test against the real keychain, which must not use a channel's.
    fn with_service(service: String) -> Self {
        Self {
            items: Box::new(sec_item::SecItems::new(service)),
        }
    }
}

/// The generic password items of one service, by account. Errors are raw `OSStatus` values.
trait Items: Send + Sync + fmt::Debug {
    /// Fails with [`status::DUPLICATE_ITEM`] when the account exists.
    fn add(&self, account: &str, secret: &[u8]) -> Result<(), i32>;
    /// Replaces the secret of an existing item, in one step.
    fn update(&self, account: &str, secret: &[u8]) -> Result<(), i32>;
    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, i32>;
    /// Reads no secret, so it never prompts.
    fn accounts(&self) -> Result<Vec<String>, i32>;
    fn remove(&self, account: &str) -> Result<(), i32>;
}

impl KeychainKeyStore {
    /// For an `id` whose item already exists. An item that holds no key is replaced: nothing is lost, and it could not
    /// be repaired otherwise. One that holds another key is never overwritten, as it may be the only copy of that key.
    fn store_over(&self, id: &KeyId, identity: &str) -> Result<(), KeyStoreError> {
        let stored = self.items.read(id.as_str()).map_err(not_stored)?;
        // Read leniently, so that a key saved in another text form is not taken for garbage.
        let held = std::str::from_utf8(&stored)
            .ok()
            .and_then(|text| BackupKey::parse_recovery_key(text).ok());
        match held {
            Some(held) if held.to_identity().expose() != identity => Err(KeyStoreError::Invalid),
            // The same key, in the form that `load` reads.
            _ if stored.as_slice() == identity.as_bytes() => Ok(()),
            _ => self
                .items
                .update(id.as_str(), identity.as_bytes())
                .map_err(not_stored),
        }
    }
}

/// A failure of `store` on an item that was there a moment ago. Were it deleted in between, "missing" would be a lie
/// about the request.
fn not_stored(code: i32) -> KeyStoreError {
    match status::to_error(code) {
        KeyStoreError::Missing => KeyStoreError::Other { code },
        error => error,
    }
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
            Err(status::DUPLICATE_ITEM) => self.store_over(&id, identity.expose()),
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
