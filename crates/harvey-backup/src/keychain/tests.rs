use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use super::*;
use crate::BackupError;

/// The public throwaway key of the committed test vectors.
const IDENTITY_FILE: &str = include_str!("../../tests/fixtures/backup-v1/test-identity.txt");

#[derive(Debug, Default)]
struct State {
    items: BTreeMap<String, Vec<u8>>,
    failure: Option<i32>,
    /// `add` finds a duplicate that is gone at the next call.
    vanishing_duplicate: bool,
    update_failure: Option<i32>,
}

#[derive(Debug, Default, Clone)]
struct MemoryItems(Arc<Mutex<State>>);

impl MemoryItems {
    fn with<T>(&self, f: impl FnOnce(&mut State) -> Result<T, i32>) -> Result<T, i32> {
        let mut state = self.0.lock().unwrap();
        match state.failure {
            Some(code) => Err(code),
            None => f(&mut state),
        }
    }

    fn put(&self, account: &str, secret: &[u8]) {
        let mut state = self.0.lock().unwrap();
        state.items.insert(account.to_owned(), secret.to_vec());
    }

    fn get(&self, account: &str) -> Option<Vec<u8>> {
        self.0.lock().unwrap().items.get(account).cloned()
    }
}

impl Items for MemoryItems {
    fn add(&self, account: &str, secret: &[u8]) -> Result<(), i32> {
        self.with(|s| {
            if s.vanishing_duplicate || s.items.contains_key(account) {
                return Err(status::DUPLICATE_ITEM);
            }
            s.items.insert(account.to_owned(), secret.to_vec());
            Ok(())
        })
    }

    fn update(&self, account: &str, secret: &[u8]) -> Result<(), i32> {
        self.with(|s| {
            if let Some(code) = s.update_failure {
                return Err(code);
            }
            let item = s.items.get_mut(account).ok_or(status::ITEM_NOT_FOUND)?;
            *item = secret.to_vec();
            Ok(())
        })
    }

    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, i32> {
        self.with(|s| {
            let secret = s.items.get(account).ok_or(status::ITEM_NOT_FOUND)?;
            Ok(Zeroizing::new(secret.clone()))
        })
    }

    /// Like the system: no item at all is "not found".
    fn accounts(&self) -> Result<Vec<String>, i32> {
        self.with(|s| {
            if s.items.is_empty() {
                return Err(status::ITEM_NOT_FOUND);
            }
            Ok(s.items.keys().rev().cloned().collect())
        })
    }

    fn remove(&self, account: &str) -> Result<(), i32> {
        self.with(|s| {
            s.items
                .remove(account)
                .map(drop)
                .ok_or(status::ITEM_NOT_FOUND)
        })
    }
}

/// The exact text that an item holds.
fn test_identity() -> &'static str {
    IDENTITY_FILE.lines().last().unwrap()
}

fn memory_store() -> (KeychainKeyStore, MemoryItems) {
    let items = MemoryItems::default();
    let store = KeychainKeyStore {
        items: Box::new(items.clone()),
    };
    (store, items)
}

fn test_key() -> BackupKey {
    BackupKey::parse_recovery_key(IDENTITY_FILE).unwrap()
}

/// Fixed for good after the first release: a failure here means that users lose access to their keys.
#[test]
fn service_names_are_pinned() {
    assert_eq!(
        backup_key_service(Channel::Release),
        "com.harvey.backup-key"
    );
    assert_eq!(
        backup_key_service(Channel::Dev),
        "com.harvey.dev.backup-key"
    );
}

#[test]
fn only_item_not_found_is_missing() {
    for code in (-70_000..=1_000).filter(|c| *c != status::ITEM_NOT_FOUND) {
        assert_ne!(status::to_error(code), KeyStoreError::Missing, "{code}");
    }
    assert_eq!(status::to_error(-25300), KeyStoreError::Missing);
}

#[test]
fn refusals_and_locks_are_access_denied() {
    for code in [-128, -25243, -25293, -34018, -60005, -60006] {
        assert_eq!(status::to_error(code), KeyStoreError::AccessDenied);
    }
    for code in [-25308, -25315, -25320, -60007] {
        assert_eq!(status::to_error(code), KeyStoreError::Locked);
    }
    for error in [KeyStoreError::AccessDenied, KeyStoreError::Locked] {
        assert_eq!(BackupError::from(error), BackupError::KeyAccessDenied);
    }
}

#[test]
fn other_statuses_keep_their_code_only() {
    let error = status::to_error(-60008);
    assert_eq!(error, KeyStoreError::Other { code: -60008 });
    assert_eq!(error.to_string(), "key store error -60008");
}

#[test]
fn keys_are_stored_listed_loaded_and_deleted() {
    let (store, items) = memory_store();
    let (a, b) = (test_key(), BackupKey::generate());
    assert_eq!(store.list(), Ok(Vec::new()));
    store.store(&a).unwrap();
    store.store(&b).unwrap();

    let mut ids = vec![a.id(), b.id()];
    ids.sort();
    assert_eq!(store.list(), Ok(ids));
    assert_eq!(
        items.get(a.id().as_str()).unwrap(),
        test_identity().as_bytes()
    );
    let loaded = store.load(&a.id()).unwrap();
    assert_eq!(loaded.to_identity().expose(), test_identity());

    store.delete(&a.id()).unwrap();
    assert_eq!(store.load(&a.id()).unwrap_err(), KeyStoreError::Missing);
    assert_eq!(store.delete(&a.id()), Err(KeyStoreError::Missing));
    assert_eq!(store.list(), Ok(vec![b.id()]));
}

#[test]
fn storing_the_same_key_again_succeeds() {
    let (store, items) = memory_store();
    let key = test_key();
    store.store(&key).unwrap();
    store.store(&key).unwrap();
    assert_eq!(
        items.get(key.id().as_str()).unwrap(),
        test_identity().as_bytes()
    );
}

/// Values that hold no key at all.
const GARBAGE: [&[u8]; 3] = [b"not a key", b"\xff\xfe", b""];

#[test]
fn another_key_under_the_same_id_is_never_overwritten() {
    let key = test_key();
    let id = key.id();
    let other = BackupKey::generate().to_identity();
    let pasted = format!("{}\n", other.expose().to_lowercase());
    for value in [other.expose(), &pasted] {
        let (store, items) = memory_store();
        items.put(id.as_str(), value.as_bytes());
        assert_eq!(store.store(&key), Err(KeyStoreError::Invalid));
        assert_eq!(store.load(&id).unwrap_err(), KeyStoreError::Invalid);
        assert_eq!(items.get(id.as_str()).unwrap(), value.as_bytes());
    }
}

#[test]
fn an_item_that_holds_no_key_is_replaced() {
    let key = test_key();
    let id = key.id();
    let other_form = format!("{}\n", test_identity());
    for value in GARBAGE.into_iter().chain([other_form.as_bytes()]) {
        let (store, items) = memory_store();
        items.put(id.as_str(), value);
        assert_eq!(store.load(&id).unwrap_err(), KeyStoreError::Invalid);
        store.store(&key).unwrap();
        assert_eq!(items.get(id.as_str()).unwrap(), test_identity().as_bytes());
        assert_eq!(store.load(&id).unwrap().id(), id);
    }
}

#[test]
fn a_refused_repair_leaves_the_item() {
    let key = test_key();
    let id = key.id();
    for (code, error) in [
        (status::USER_CANCELED, KeyStoreError::AccessDenied),
        (status::INTERACTION_NOT_ALLOWED, KeyStoreError::Locked),
        (
            status::ITEM_NOT_FOUND,
            KeyStoreError::Other {
                code: status::ITEM_NOT_FOUND,
            },
        ),
    ] {
        let (store, items) = memory_store();
        items.put(id.as_str(), b"not a key");
        items.0.lock().unwrap().update_failure = Some(code);
        assert_eq!(store.store(&key), Err(error));
        assert_eq!(items.get(id.as_str()).unwrap(), b"not a key");
    }
}

#[test]
fn a_duplicate_that_vanishes_is_not_reported_as_missing() {
    let (store, items) = memory_store();
    items.0.lock().unwrap().vanishing_duplicate = true;
    let code = status::ITEM_NOT_FOUND;
    assert_eq!(store.store(&test_key()), Err(KeyStoreError::Other { code }));
}

#[test]
fn list_skips_accounts_that_are_not_key_ids() {
    let (store, items) = memory_store();
    items.put("", b"x");
    items.put("someone", b"x");
    store.store(&test_key()).unwrap();
    assert_eq!(store.list(), Ok(vec![test_key().id()]));
}

#[test]
fn every_call_reports_a_refusal() {
    let (store, items) = memory_store();
    let key = test_key();
    store.store(&key).unwrap();
    items.0.lock().unwrap().failure = Some(status::USER_CANCELED);
    let denied = KeyStoreError::AccessDenied;
    assert_eq!(store.load(&key.id()).unwrap_err(), denied);
    assert_eq!(store.store(&key), Err(denied));
    assert_eq!(store.list(), Err(denied));
    assert_eq!(store.delete(&key.id()), Err(denied));
}

#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod real {
    use super::*;

    #[test]
    fn statuses_match_the_system_headers() {
        use objc2_security as sec;
        for (ours, system) in [
            (status::USER_CANCELED, sec::errSecUserCanceled),
            (status::NO_ACCESS_FOR_ITEM, sec::errSecNoAccessForItem),
            (status::AUTH_FAILED, sec::errSecAuthFailed),
            (status::DUPLICATE_ITEM, sec::errSecDuplicateItem),
            (status::ITEM_NOT_FOUND, sec::errSecItemNotFound),
            (
                status::INTERACTION_NOT_ALLOWED,
                sec::errSecInteractionNotAllowed,
            ),
            (status::INTERACTION_REQUIRED, sec::errSecInteractionRequired),
            (status::IN_DARK_WAKE, sec::errSecInDarkWake),
            (status::MISSING_ENTITLEMENT, sec::errSecMissingEntitlement),
        ] {
            assert_eq!(ours, system);
        }
    }

    /// Never a real service name.
    const SERVICE: &str = "com.harvey.test.keychain-check";
    /// Set to 1 to leave the test key in the keychain, for the prompt check of the runbook.
    const KEEP_VAR: &str = "HARVEY_KEYCHAIN_CHECK_KEEP";

    /// Deletes what the test stored, also when an assertion fails.
    struct Cleanup<'a>(&'a KeychainKeyStore);

    impl Drop for Cleanup<'_> {
        fn drop(&mut self) {
            for id in self.0.list().unwrap_or_default() {
                let _ = self.0.delete(&id);
            }
        }
    }

    /// Runbook: `docs/keychain-check.md`.
    #[test]
    #[ignore = "uses the real login keychain: run it by hand, see docs/keychain-check.md"]
    fn login_keychain_round_trip() {
        let store = KeychainKeyStore::with_service(SERVICE.to_owned());
        let cleanup = Cleanup(&store);
        let (a, b) = (test_key(), BackupKey::generate());

        // First, so that an item kept by another build is read, and prompts (runbook, check 3).
        store.store(&a).unwrap();
        store.store(&b).unwrap();
        store.store(&a).unwrap();
        let mut ids = vec![a.id(), b.id()];
        ids.sort();
        assert_eq!(store.list(), Ok(ids));
        for key in [&a, &b] {
            let loaded = store.load(&key.id()).unwrap();
            // Not `assert_eq!`: a failure must not print a key.
            assert!(loaded.to_identity().expose() == key.to_identity().expose());
        }

        store.delete(&b.id()).unwrap();
        assert_eq!(store.load(&b.id()).unwrap_err(), KeyStoreError::Missing);
        assert_eq!(store.delete(&b.id()), Err(KeyStoreError::Missing));

        // Another key under the id of `b`: refused, and left as it was.
        let other = a.to_identity();
        let other = other.expose().as_bytes();
        store.items.add(b.id().as_str(), other).unwrap();
        assert_eq!(store.store(&b), Err(KeyStoreError::Invalid));
        // Not `assert_eq!`, as above.
        assert!(store.items.read(b.id().as_str()).unwrap().as_slice() == other);
        // An item that holds no key is repaired.
        store.items.update(b.id().as_str(), b"not a key").unwrap();
        assert_eq!(store.load(&b.id()).unwrap_err(), KeyStoreError::Invalid);
        store.store(&b).unwrap();
        assert_eq!(store.load(&b.id()).unwrap().id(), b.id());
        store.delete(&b.id()).unwrap();
        assert_eq!(store.list(), Ok(vec![a.id()]));

        if std::env::var_os(KEEP_VAR).is_some_and(|v| v == "1") {
            std::mem::forget(cleanup);
            println!("kept: service {SERVICE}, account {}", a.id());
            return;
        }
        store.delete(&a.id()).unwrap();
        assert_eq!(store.list(), Ok(Vec::new()));
    }
}
