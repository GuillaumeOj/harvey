//! In-memory [`KeyStore`]: for tests, and for builds without the Keychain.

use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use crate::key::{BackupKey, KeyId};
use crate::key_store::{KeyStore, KeyStoreError};

#[derive(Debug, Default)]
pub struct FakeKeyStore(Mutex<State>);

#[derive(Debug, Default)]
struct State {
    /// `None`: an item that holds no key.
    keys: BTreeMap<KeyId, Option<BackupKey>>,
    failure: Option<KeyStoreError>,
}

impl FakeKeyStore {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Makes every call fail with `failure` (a denied prompt, a locked keychain) until it is set to `None`.
    pub fn set_failure(&self, failure: Option<KeyStoreError>) {
        self.lock().failure = failure;
    }

    /// Makes the item `id` hold something that is no key, whether or not it was there: `load` gives
    /// [`KeyStoreError::Invalid`], `list` still names it, and `store` repairs it.
    pub fn set_invalid(&self, id: &KeyId) {
        self.lock().keys.insert(id.clone(), None);
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn state(&self) -> Result<MutexGuard<'_, State>, KeyStoreError> {
        let state = self.lock();
        match state.failure {
            Some(failure) => Err(failure),
            None => Ok(state),
        }
    }
}

impl KeyStore for FakeKeyStore {
    fn load(&self, id: &KeyId) -> Result<BackupKey, KeyStoreError> {
        self.state()?
            .keys
            .get(id)
            .ok_or(KeyStoreError::Missing)?
            .clone()
            .ok_or(KeyStoreError::Invalid)
    }

    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError> {
        self.state()?.keys.insert(key.id(), Some(key.clone()));
        Ok(())
    }

    fn list(&self) -> Result<Vec<KeyId>, KeyStoreError> {
        Ok(self.state()?.keys.keys().cloned().collect())
    }

    fn delete(&self, id: &KeyId) -> Result<(), KeyStoreError> {
        self.state()?
            .keys
            .remove(id)
            .map(drop)
            .ok_or(KeyStoreError::Missing)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_invalid_item_is_listed_and_repaired_by_store() {
        let store = FakeKeyStore::new();
        let key = BackupKey::generate();
        store.set_invalid(&key.id());
        assert_eq!(store.load(&key.id()).unwrap_err(), KeyStoreError::Invalid);
        assert_eq!(store.list(), Ok(vec![key.id()]));
        store.store(&key).unwrap();
        assert_eq!(store.load(&key.id()).unwrap().id(), key.id());
    }
}
