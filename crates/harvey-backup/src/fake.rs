//! In-memory [`KeyStore`]: for tests, and for builds without the Keychain.

use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use crate::key::{BackupKey, KeyId};
use crate::key_store::{KeyStore, KeyStoreError};

#[derive(Debug, Default)]
pub struct FakeKeyStore(Mutex<State>);

#[derive(Debug, Default)]
struct State {
    keys: BTreeMap<KeyId, BackupKey>,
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
            .cloned()
            .ok_or(KeyStoreError::Missing)
    }

    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError> {
        self.state()?.keys.insert(key.id(), key.clone());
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
