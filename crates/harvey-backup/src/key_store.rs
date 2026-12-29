//! Where backup keys are kept: one item per key id, so several keys can coexist (ADR-007).

use std::fmt;

use crate::key::{BackupKey, KeyId};

/// Calls may block, and may show a system prompt: keep them off the async runtime.
pub trait KeyStore: Send + Sync + fmt::Debug {
    /// The key `id`; [`KeyStoreError::Missing`] when there is no such item.
    fn load(&self, id: &KeyId) -> Result<BackupKey, KeyStoreError>;
    /// Stores `key` under its own id. Storing a key that is already there succeeds, and an item under that id that holds
    /// no key is replaced. One that holds another key is left as it is: [`KeyStoreError::Invalid`].
    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError>;
    /// The ids of the stored keys, sorted.
    fn list(&self) -> Result<Vec<KeyId>, KeyStoreError>;
    /// Deletes the key `id`; [`KeyStoreError::Missing`] when there is no such item.
    fn delete(&self, id: &KeyId) -> Result<(), KeyStoreError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum KeyStoreError {
    /// The store answered: there is no such key.
    #[error("key not found")]
    Missing,
    /// The user or the system refused access. The key may well be there.
    #[error("key access denied")]
    AccessDenied,
    /// The store is locked. The key may well be there.
    #[error("key store locked")]
    Locked,
    /// The item exists but does not hold a backup key.
    #[error("stored key invalid")]
    Invalid,
    /// Any other failure, with the platform's status code. Says nothing about the key being there.
    #[error("key store error {code}")]
    Other { code: i32 },
}
