//! `BackupService` (#62) on a fake key store: every branch of `ensure_key`, the recovery key, encrypted backups.

mod backup_common;

use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use backup_common::{APP, Fixture, KEY_REF, REFUSALS, SAVED_AT, T0, T1, active};
use harvey_core::backup::{
    BackupKey, BackupName, FakeKeyStore, KeyId, KeyImport, KeyStore, KeyStoreError, LiveDb,
    PreMigrationCopy, SecretText,
};
use harvey_core::migrate::{self, MigrationOutcome, PreMigrationSnapshot};
use harvey_core::{Actor, Clock, CoreError, Db};
use harvey_db::connect::{DbConfig, snapshot_options, user_version};
use harvey_db::maintenance::MaintenanceHooks;
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, OpenRole};
use serde_json::{Map, Value, json};
use sqlx::{ConnectOptions, Connection};

const NO_KEY: CoreError = CoreError::PermissionDenied {
    resource: "backup_key",
};
const ALREADY_SAVED: CoreError = CoreError::Conflict {
    key: "backup.recovery_key_already_saved",
};
fn key_in(store: &FakeKeyStore) -> BackupKey {
    let key = BackupKey::generate();
    store.store(&key).unwrap();
    key
}

/// Every answer takes a while, so that two callers overlap.
#[derive(Debug)]
struct SlowStore {
    keys: Arc<FakeKeyStore>,
    calls: AtomicUsize,
}

impl SlowStore {
    fn fixture() -> (Arc<Self>, Fixture) {
        let keys = Arc::new(FakeKeyStore::new());
        let slow = Arc::new(Self {
            keys: Arc::clone(&keys),
            calls: AtomicUsize::new(0),
        });
        let fx = Fixture::build(Map::new(), keys, Arc::clone(&slow) as _);
        (slow, fx)
    }

    fn wait(&self) {
        self.calls.fetch_add(1, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
    }
}

impl KeyStore for SlowStore {
    fn load(&self, id: &KeyId) -> Result<BackupKey, KeyStoreError> {
        self.wait();
        self.keys.load(id)
    }
    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError> {
        self.wait();
        self.keys.store(key)
    }
    fn list(&self) -> Result<Vec<KeyId>, KeyStoreError> {
        let ids = self.keys.list();
        self.wait();
        ids
    }
    fn delete(&self, id: &KeyId) -> Result<(), KeyStoreError> {
        self.keys.delete(id)
    }
}

// ---- ensure_key (decision 13) ----

#[tokio::test]
async fn the_first_call_creates_a_key_and_later_ones_return_it() {
    let fx = Fixture::new();
    let key = fx.svc.ensure_key(APP).await.unwrap();
    assert_eq!(fx.keys.list().unwrap(), [key.id()]);
    assert_eq!(fx.stored(KEY_REF), json!(key.id().as_str()));
    assert_eq!(fx.stored(SAVED_AT), Value::Null);
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), key.id());
    assert_eq!(fx.keys.list().unwrap().len(), 1);
}

#[tokio::test]
async fn the_active_key_wins_over_the_other_stored_keys() {
    let keys = Arc::new(FakeKeyStore::new());
    key_in(&keys);
    let key = key_in(&keys);
    key_in(&keys);
    let fx = Fixture::build(active(key.id().as_str()), Arc::clone(&keys), keys);
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), key.id());
    assert!(fx.device.saves.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_single_stored_key_is_adopted_and_not_marked_as_saved() {
    // `backup.key_ref` lost, or unreadable; a date left alone belongs to no key.
    for key_ref in [Value::Null, json!("not a key id"), json!(3)] {
        let fx = Fixture::with_settings(Map::from_iter([
            (KEY_REF.to_owned(), key_ref),
            (SAVED_AT.to_owned(), json!("2026-01-01T00:00:00.000Z")),
        ]));
        let key = key_in(&fx.keys);
        assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(None));
        assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), key.id());
        assert_eq!(fx.stored(KEY_REF), json!(key.id().as_str()));
        assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(None));
        assert_eq!(fx.keys.list().unwrap().len(), 1);
    }
}

#[tokio::test]
async fn a_missing_active_key_is_never_replaced() {
    let gone = BackupKey::generate().id();
    let fx = Fixture::with_settings(active(gone.as_str()));
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap_err(), NO_KEY);
    assert!(fx.keys.list().unwrap().is_empty());
    // Not even by another stored key.
    key_in(&fx.keys);
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap_err(), NO_KEY);
    // An item that holds no key is no better.
    fx.keys.set_invalid(&gone);
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap_err(), NO_KEY);
    assert_eq!(fx.stored(KEY_REF), json!(gone.as_str()));
    assert!(fx.device.saves.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_invalid_item_is_refused_until_the_recovery_key_repairs_it() {
    let fx = Fixture::new();
    let key = fx.svc.ensure_key(APP).await.unwrap();
    fx.keys.set_invalid(&key.id());
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap_err(), NO_KEY);
    assert_eq!(fx.stored(KEY_REF), json!(key.id().as_str()));

    let text = key.to_identity();
    fx.svc.import_recovery_key(APP, text.clone()).await.unwrap();
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), key.id());
    assert_eq!(fx.keys.list().unwrap(), [key.id()]);
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));
}

#[tokio::test]
async fn several_keys_and_none_active_is_for_the_user_to_settle() {
    let fx = Fixture::new();
    let key = key_in(&fx.keys);
    key_in(&fx.keys);
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap_err(), NO_KEY);
    assert_eq!(fx.stored(KEY_REF), Value::Null);
    assert_eq!(fx.keys.list().unwrap().len(), 2);

    let text = key.to_identity();
    fx.svc.import_recovery_key(APP, text.clone()).await.unwrap();
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), key.id());
}

#[tokio::test]
async fn a_refused_access_is_never_taken_for_a_missing_key() {
    for refusal in REFUSALS {
        // Nothing active: no key is created, nor adopted.
        let fx = Fixture::new();
        fx.keys.set_failure(Some(refusal));
        assert_eq!(fx.svc.ensure_key(APP).await.unwrap_err(), NO_KEY);
        fx.keys.set_failure(None);
        assert!(fx.keys.list().unwrap().is_empty(), "{refusal:?}");
        assert!(fx.device.saves.lock().unwrap().is_empty());

        // An active key: kept, and back once access is given.
        let key = fx.svc.ensure_key(APP).await.unwrap();
        fx.keys.set_failure(Some(refusal));
        assert_eq!(fx.svc.ensure_key(APP).await.unwrap_err(), NO_KEY);
        fx.keys.set_failure(None);
        assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), key.id());
        assert_eq!(fx.keys.list().unwrap().len(), 1);
    }
}

// ---- replace_missing_key (decision 15 of #66) ----

const KEY_PRESENT: CoreError = CoreError::Conflict {
    key: "backup.key_present",
};

#[tokio::test]
async fn a_missing_or_invalid_active_key_is_replaced_and_every_item_kept() {
    for invalid in [false, true] {
        let gone = BackupKey::generate().id();
        let mut values = active(gone.as_str());
        values.insert(SAVED_AT.to_owned(), json!(T0));
        let fx = Fixture::with_settings(values);
        // Of an older backup.
        let other = key_in(&fx.keys).id();
        if invalid {
            fx.keys.set_invalid(&gone);
        }
        let before = fx.keys.list().unwrap();
        fx.svc.replace_missing_key(APP).await.unwrap();

        let new = fx.svc.ensure_key(APP).await.unwrap().id();
        assert!(!before.contains(&new) && new != gone);
        let mut want = [before, vec![new.clone()]].concat();
        want.sort();
        assert_eq!(fx.keys.list().unwrap(), want);
        assert_eq!(fx.keys.load(&other).unwrap().id(), other);
        assert_eq!(fx.stored(KEY_REF), json!(new.as_str()));
        // The user has not saved this one: it can be shown.
        assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(None));
        fx.svc.recovery_key_text(APP).await.unwrap();
        // Once is enough.
        assert_eq!(fx.svc.replace_missing_key(APP).await, Err(KEY_PRESENT));
    }
}

#[tokio::test]
async fn a_key_that_can_be_read_is_not_replaced() {
    let fx = Fixture::new();
    let key = fx.svc.ensure_key(APP).await.unwrap().id();
    fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    assert_eq!(fx.svc.replace_missing_key(APP).await, Err(KEY_PRESENT));
    assert_eq!(fx.keys.list().unwrap(), [key]);
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));

    // Stored, and only not active yet.
    let fx = Fixture::new();
    key_in(&fx.keys);
    assert_eq!(fx.svc.replace_missing_key(APP).await, Err(KEY_PRESENT));
    assert_eq!(fx.keys.list().unwrap().len(), 1);
}

#[tokio::test]
async fn a_refused_or_locked_key_is_never_replaced() {
    for refusal in REFUSALS {
        for is_active in [false, true] {
            let fx = Fixture::new();
            if is_active {
                fx.svc.ensure_key(APP).await.unwrap();
                fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
            }
            let stored = fx.keys.list().unwrap();
            let device = fx.device.values.lock().unwrap().clone();
            fx.keys.set_failure(Some(refusal));
            assert_eq!(fx.svc.replace_missing_key(APP).await, Err(NO_KEY));
            fx.keys.set_failure(None);
            assert_eq!(fx.keys.list().unwrap(), stored, "{refusal:?}");
            assert_eq!(*fx.device.values.lock().unwrap(), device);
        }
    }
}

#[tokio::test]
async fn without_an_active_key_a_new_one_is_made_unless_there_is_exactly_one() {
    for stored in [0, 2] {
        let fx = Fixture::new();
        for _ in 0..stored {
            key_in(&fx.keys);
        }
        fx.svc.replace_missing_key(APP).await.unwrap();
        assert_eq!(fx.keys.list().unwrap().len(), stored + 1);
        fx.svc.ensure_key(APP).await.unwrap();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn two_simultaneous_calls_end_with_one_key() {
    let (_, fx) = SlowStore::fixture();
    let (a, b) = tokio::join!(fx.svc.ensure_key(APP), fx.svc.ensure_key(APP));
    let id = a.unwrap().id();
    assert_eq!(b.unwrap().id(), id);
    assert_eq!(fx.keys.list().unwrap(), [id]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_dropped_call_still_ends_with_one_active_key() {
    let (slow, fx) = SlowStore::fixture();
    let svc = fx.svc.clone();
    let call = tokio::spawn(async move { svc.ensure_key(APP).await });
    while slow.calls.load(Ordering::SeqCst) == 0 {
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    call.abort();
    assert!(call.await.unwrap_err().is_cancelled());
    let key = fx.svc.ensure_key(APP).await.unwrap();
    assert_eq!(fx.keys.list().unwrap(), [key.id()]);
}

#[tokio::test]
async fn a_key_stored_but_not_made_active_is_adopted_next_time() {
    let fx = Fixture::new();
    *fx.device.refuse.lock().unwrap() = Some(KEY_REF);
    assert_eq!(
        fx.svc.ensure_key(APP).await.unwrap_err(),
        CoreError::Storage
    );
    let stored = fx.keys.list().unwrap();
    assert_eq!(stored.len(), 1);
    *fx.device.refuse.lock().unwrap() = None;
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), stored[0]);
}

#[derive(Debug)]
struct PanickingStore;

impl KeyStore for PanickingStore {
    fn load(&self, _: &KeyId) -> Result<BackupKey, KeyStoreError> {
        panic!("load")
    }
    fn store(&self, _: &BackupKey) -> Result<(), KeyStoreError> {
        panic!("store")
    }
    fn list(&self) -> Result<Vec<KeyId>, KeyStoreError> {
        panic!("list")
    }
    fn delete(&self, _: &KeyId) -> Result<(), KeyStoreError> {
        panic!("delete")
    }
}

#[tokio::test]
async fn a_panic_in_the_key_store_is_an_internal_error() {
    let fx = Fixture::build(Map::new(), Arc::default(), Arc::new(PanickingStore));
    for _ in 0..2 {
        assert_eq!(
            fx.svc.ensure_key(APP).await.unwrap_err(),
            CoreError::Internal
        );
    }
}

// ---- Settings and recovery key (decisions 14 to 16) ----

#[tokio::test]
async fn an_import_never_replaces_a_usable_key_that_was_saved() {
    let fx = Fixture::new();
    let own = fx.svc.ensure_key(APP).await.unwrap();
    fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    fx.clock.set(T1);
    let old = BackupKey::generate();
    for _ in 0..2 {
        let import = fx.svc.import_recovery_key(APP, old.to_identity()).await;
        assert_eq!(
            import,
            Ok(KeyImport {
                id: old.id(),
                active: false
            })
        );
    }
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), own.id());
    // The other one is there for the older files.
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));
    assert!(fx.keys.load(&old.id()).is_ok());

    // Refused by the key store: nothing changes.
    fx.keys.set_failure(Some(KeyStoreError::Locked));
    let other = BackupKey::generate().to_identity();
    let refused = fx.svc.import_recovery_key(APP, other).await;
    assert_eq!(refused, Err(NO_KEY));
    fx.keys.set_failure(None);
    assert_eq!(fx.stored(KEY_REF), json!(own.id().as_str()));
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));
}

/// Such as the key that a local copy made on a new Mac (decision 20 of #64).
#[tokio::test]
async fn an_import_replaces_a_key_that_was_never_saved() {
    let fx = Fixture::new();
    let db = fx.migrated(LATEST_SCHEMA_VERSION).await;
    let own = fx.svc.ensure_key(APP).await.unwrap();
    let copy = fx.svc.snapshot_encrypted(APP, &db).await.unwrap();
    // A store that refuses leaves it in place.
    let new = BackupKey::generate();
    fx.keys.set_failure(Some(KeyStoreError::Locked));
    let refused = fx.svc.import_recovery_key(APP, new.to_identity()).await;
    assert_eq!(refused, Err(NO_KEY));
    fx.keys.set_failure(None);
    assert_eq!(fx.stored(KEY_REF), json!(own.id().as_str()));
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(None));

    let import = fx.svc.import_recovery_key(APP, new.to_identity()).await;
    assert_eq!(
        import,
        Ok(KeyImport {
            id: new.id(),
            active: true
        })
    );
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), new.id());
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));
    // The old one still opens its own files.
    let file = std::fs::File::open(copy.path()).unwrap();
    let opened = fx.svc.open_backup(APP, file, None).await.unwrap();
    assert_eq!(*opened.key_id(), own.id());
}

/// Refuses one key only, as an item of the Keychain can.
#[derive(Debug)]
struct RefusesOne {
    keys: Arc<FakeKeyStore>,
    refused: KeyId,
}

impl KeyStore for RefusesOne {
    fn load(&self, id: &KeyId) -> Result<BackupKey, KeyStoreError> {
        if *id == self.refused {
            return Err(KeyStoreError::AccessDenied);
        }
        self.keys.load(id)
    }
    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError> {
        self.keys.store(key)
    }
    fn list(&self) -> Result<Vec<KeyId>, KeyStoreError> {
        self.keys.list()
    }
    fn delete(&self, id: &KeyId) -> Result<(), KeyStoreError> {
        self.keys.delete(id)
    }
}

#[tokio::test]
async fn a_refused_active_key_is_not_a_missing_one() {
    let keys = Arc::new(FakeKeyStore::new());
    let own = key_in(&keys);
    let store = Arc::new(RefusesOne {
        keys: Arc::clone(&keys),
        refused: own.id(),
    });
    let mut saved = active(own.id().as_str());
    saved.insert(SAVED_AT.to_owned(), json!(T0));
    let fx = Fixture::build(saved, Arc::clone(&keys), Arc::clone(&store) as _);
    let other = BackupKey::generate();
    let import = fx.svc.import_recovery_key(APP, other.to_identity()).await;
    assert_eq!(import, Err(NO_KEY));
    assert_eq!(fx.keys.list().unwrap(), [own.id()]);
    assert!(fx.device.saves.lock().unwrap().is_empty());

    // One that nobody saved is not even asked for.
    let fx = Fixture::build(active(own.id().as_str()), keys, store);
    let import = fx.svc.import_recovery_key(APP, other.to_identity()).await;
    assert!(import.unwrap().active);
    assert_eq!(fx.keys.list().unwrap().len(), 2);
}

#[tokio::test]
async fn an_import_replaces_an_active_key_that_is_gone_and_clears_the_saved_date_first() {
    let fx = Fixture::new();
    let old = fx.svc.ensure_key(APP).await.unwrap();
    fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    fx.keys.set_invalid(&old.id());
    fx.device.saves.lock().unwrap().clear();

    let new = BackupKey::generate();
    fx.clock.set(T1);
    let import = fx
        .svc
        .import_recovery_key(APP, new.recovery_key_display())
        .await
        .unwrap();
    assert_eq!(
        import,
        KeyImport {
            id: new.id(),
            active: true
        }
    );
    let now = json!(fx.clock.now());
    let saves: Vec<(Value, Value)> = fx
        .device
        .saves
        .lock()
        .unwrap()
        .iter()
        .map(|v| (v[KEY_REF].clone(), v[SAVED_AT].clone()))
        .collect();
    assert_eq!(
        saves,
        [
            (json!(old.id().as_str()), Value::Null),
            (json!(new.id().as_str()), Value::Null),
            (json!(new.id().as_str()), now),
        ]
    );
    // The item that cannot be read is left alone.
    assert_eq!(fx.keys.load(&old.id()).unwrap_err(), KeyStoreError::Invalid);
    assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), new.id());
}

#[tokio::test]
async fn a_key_change_cut_short_leaves_no_key_marked_as_saved() {
    let fx = Fixture::new();
    let old = fx.svc.ensure_key(APP).await.unwrap();
    fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    fx.keys.delete(&old.id()).unwrap();
    *fx.device.refuse.lock().unwrap() = Some(KEY_REF);
    let new = BackupKey::generate();
    let error = fx
        .svc
        .import_recovery_key(APP, new.to_identity())
        .await
        .unwrap_err();
    assert_eq!(error, CoreError::Storage);
    assert_eq!(fx.stored(KEY_REF), json!(old.id().as_str()));
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(None));
}

#[tokio::test]
async fn the_recovery_key_is_shown_until_it_is_confirmed() {
    let fx = Fixture::new();
    let shown = fx.svc.recovery_key_text(APP).await.unwrap();
    let key = fx.svc.ensure_key(APP).await.unwrap();
    assert_eq!(shown.expose(), key.recovery_key_display().expose());
    // Shown again as long as nothing is confirmed.
    assert!(fx.svc.recovery_key_text(APP).await.is_ok());

    fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));
    assert_eq!(
        fx.svc.recovery_key_text(APP).await.unwrap_err(),
        ALREADY_SAVED
    );
    // Without asking the key store.
    fx.keys.set_failure(Some(KeyStoreError::Locked));
    assert_eq!(
        fx.svc.recovery_key_text(APP).await.unwrap_err(),
        ALREADY_SAVED
    );
    fx.keys.set_failure(None);

    // The file stays available, and a second confirmation keeps the first date.
    fx.clock.set(T1);
    fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));
    let file = fx.svc.recovery_key_file(APP).await.unwrap();
    assert_eq!(
        file.expose(),
        key.recovery_key_file(fx.clock.now()).expose()
    );
}

#[tokio::test]
async fn there_is_nothing_to_confirm_without_an_active_key() {
    let fx = Fixture::new();
    assert_eq!(fx.svc.confirm_recovery_key_saved(APP).await, Err(NO_KEY));
    assert!(fx.device.saves.lock().unwrap().is_empty());
    assert!(fx.keys.list().unwrap().is_empty());
}

#[tokio::test]
async fn the_recovery_key_creates_the_first_key() {
    let fx = Fixture::new();
    fx.svc.recovery_key_file(APP).await.unwrap();
    assert_eq!(fx.keys.list().unwrap().len(), 1);
    let fx = Fixture::new();
    fx.svc.recovery_key_text(APP).await.unwrap();
    assert_eq!(fx.keys.list().unwrap().len(), 1);
}

#[tokio::test]
async fn parsing_stores_nothing_and_importing_activates_and_marks_saved() {
    let fx = Fixture::new();
    let key = BackupKey::generate();
    let text = key.recovery_key_file(T0);
    let parsed = fx.svc.parse_recovery_key(APP, text.expose()).unwrap();
    assert_eq!(parsed.id(), key.id());
    assert!(fx.keys.list().unwrap().is_empty());
    assert!(fx.device.saves.lock().unwrap().is_empty());

    fx.svc.import_recovery_key(APP, text.clone()).await.unwrap();
    assert_eq!(fx.keys.list().unwrap(), [key.id()]);
    assert_eq!(fx.stored(KEY_REF), json!(key.id().as_str()));
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));

    // Importing the active key again keeps its date.
    fx.clock.set(T1);
    fx.svc.import_recovery_key(APP, text.clone()).await.unwrap();
    assert_eq!(fx.svc.recovery_key_saved_at(APP).await, Ok(Some(T0)));
}

#[tokio::test]
async fn a_recovery_key_that_cannot_be_read_or_stored_changes_nothing() {
    let fx = Fixture::new();
    let invalid = CoreError::Validation {
        field: "recovery_key",
        key: "backup.recovery_key_invalid",
    };
    let key = BackupKey::generate().to_identity();
    let typo = &key.expose()[..70];
    assert_eq!(fx.svc.parse_recovery_key(APP, typo).unwrap_err(), invalid);
    assert_eq!(
        fx.svc
            .import_recovery_key(APP, SecretText::from(typo.to_owned()))
            .await
            .unwrap_err(),
        invalid
    );
    for refusal in REFUSALS {
        fx.keys.set_failure(Some(refusal));
        let error = fx.svc.import_recovery_key(APP, key.clone()).await;
        assert_eq!(error.unwrap_err(), NO_KEY);
    }
    fx.keys.set_failure(None);
    assert!(fx.keys.list().unwrap().is_empty());
    assert!(fx.device.saves.lock().unwrap().is_empty());
}

// ---- Backups (decisions 21 to 23) ----

#[tokio::test]
async fn a_backup_opens_with_the_stored_key_or_the_recovery_key() {
    let fx = Fixture::new();
    let db = fx.migrated(LATEST_SCHEMA_VERSION).await;
    // The first backup creates the key.
    let backup = fx.svc.snapshot_encrypted(APP, &db).await.unwrap();
    let key = fx.svc.ensure_key(APP).await.unwrap();
    assert_eq!(backup.key_id(), &key.id());
    assert_eq!(backup.live_db(), LiveDb::Ok);
    assert_eq!(backup.manifest().app_version, "0.1.0");
    assert_eq!(backup.manifest().schema_version, LATEST_SCHEMA_VERSION);
    assert_eq!(fx.temp_files(), 1);

    let bytes = fs::read(backup.path()).unwrap();
    for key in [None, Some(key)] {
        let opened = fx
            .svc
            .open_backup(APP, Cursor::new(bytes.clone()), key)
            .await
            .unwrap();
        assert_eq!(opened.manifest(), backup.manifest());
    }

    let other = Some(BackupKey::generate());
    let damaged = |key| CoreError::Validation {
        field: "backup",
        key,
    };
    let wrong = fx
        .svc
        .open_backup(APP, Cursor::new(bytes.clone()), other)
        .await;
    assert_eq!(wrong.unwrap_err(), damaged("backup.wrong_key_or_damaged"));
    let cut = bytes[..bytes.len() - 10].to_vec();
    let cut = fx.svc.open_backup(APP, Cursor::new(cut), None).await;
    assert_eq!(cut.unwrap_err(), damaged("backup.damaged"));
    fx.keys.set_failure(Some(KeyStoreError::AccessDenied));
    let refused = fx.svc.open_backup(APP, Cursor::new(bytes), None).await;
    assert_eq!(refused.unwrap_err(), NO_KEY);
    // Without the key nothing is copied either.
    let refused = fx.svc.snapshot_encrypted(APP, &db).await;
    assert_eq!(refused.unwrap_err(), NO_KEY);
    assert_eq!(fx.temp_files(), 1);
    drop(backup);
    assert_eq!(fx.temp_files(), 0);
    db.close().await;
}

#[tokio::test]
async fn a_database_that_cannot_be_opened_is_a_storage_error() {
    let fx = Fixture::new();
    let db = fx.migrated(LATEST_SCHEMA_VERSION).await;
    db.close().await;
    fs::remove_file(fx.dir.database()).unwrap();
    let error = fx.svc.snapshot_encrypted(APP, &db).await.unwrap_err();
    assert_eq!(error, CoreError::Storage);
    assert_eq!(fx.temp_files(), 0);
}

#[tokio::test]
async fn crash_leftovers_are_deleted() {
    let fx = Fixture::new();
    // Nothing there yet.
    fx.svc.clean_temp_files(APP).await.unwrap();
    fs::create_dir_all(fx.dir.tmp_dir()).unwrap();
    fs::write(fx.dir.tmp_dir().join("backup-x.tmp"), "x").unwrap();
    fx.svc.clean_temp_files(APP).await.unwrap();
    assert_eq!(fx.temp_files(), 0);
    fs::remove_dir(fx.dir.tmp_dir()).unwrap();
    fs::write(fx.dir.tmp_dir(), "not a directory").unwrap();
    assert_eq!(fx.svc.clean_temp_files(APP).await, Err(CoreError::Storage));
}

#[tokio::test]
async fn only_the_app_may_call_the_service() {
    let fx = Fixture::new();
    let db = fx.migrated(LATEST_SCHEMA_VERSION).await;
    let svc = &fx.svc;
    let text = BackupKey::generate().to_identity();
    for actor in [Actor::mcp(), Actor::widget()] {
        let errors = [
            svc.ensure_key(actor).await.err(),
            svc.recovery_key_text(actor).await.err(),
            svc.recovery_key_file(actor).await.err(),
            svc.recovery_key_saved_at(actor).await.err(),
            svc.confirm_recovery_key_saved(actor).await.err(),
            svc.parse_recovery_key(actor, text.expose()).err(),
            svc.import_recovery_key(actor, text.clone()).await.err(),
            svc.replace_missing_key(actor).await.err(),
            svc.snapshot_encrypted(actor, &db).await.err(),
            svc.open_backup(actor, Cursor::new(Vec::new()), None)
                .await
                .err(),
            svc.clean_temp_files(actor).await.err(),
        ];
        let denied = CoreError::PermissionDenied { resource: "backup" };
        assert_eq!(errors, [Some(denied); 11]);
    }
    assert!(fx.keys.list().unwrap().is_empty());
    assert!(fx.device.saves.lock().unwrap().is_empty());
    assert!(!fx.dir.tmp_dir().exists());
    db.close().await;
}

/// The database of version 1, reopened by a build that knows the latest version.
async fn outdated(fx: &Fixture) -> Db {
    fx.migrated(1).await.close().await;
    let role = OpenRole::App {
        latest_version: LATEST_SCHEMA_VERSION,
    };
    Db::open(DbConfig::new(fx.dir.clone(), role)).await.unwrap()
}

/// The migration of [`outdated`], under the real maintenance lock.
async fn migrate_with_copy(fx: &Fixture) -> Result<MigrationOutcome, DbError> {
    let db = outdated(fx).await;
    let copy = PreMigrationCopy::new(fx.svc.clone());
    let hooks = MaintenanceHooks::new(&db, Arc::new(fx.clock.clone()), &copy);
    let outcome = migrate::run(&db, &hooks).await;
    db.close().await;
    outcome
}

async fn schema_version(database: &Path) -> u32 {
    let options = snapshot_options(database, Duration::from_secs(5), false);
    let mut conn = options.connect().await.unwrap();
    let version = user_version(&mut conn).await.unwrap();
    conn.close().await.unwrap();
    version
}

/// The key that opens `copy`, among the stored ones.
async fn key_of(fx: &Fixture, copy: &Path) -> KeyId {
    for id in fx.keys.list().unwrap() {
        let Ok(key) = fx.keys.load(&id) else { continue };
        let file = fs::File::open(copy).unwrap();
        if fx.svc.open_backup(APP, file, Some(key)).await.is_ok() {
            return id;
        }
    }
    panic!("no stored key opens the copy");
}

#[tokio::test]
async fn a_migration_keeps_an_encrypted_copy_of_the_older_database() {
    let fx = Fixture::new();
    let outcome = migrate_with_copy(&fx).await.unwrap();
    assert!(matches!(
        outcome,
        MigrationOutcome::Migrated { from: 1, .. }
    ));
    assert_eq!(
        schema_version(&fx.dir.database()).await,
        LATEST_SCHEMA_VERSION
    );

    let copies = fx.safety_copies();
    assert_eq!(copies.len(), 1);
    let date = BackupName::new(T0, &fx.clock.time_zone());
    let prefix = format!("pre-migration-v1-to-v{LATEST_SCHEMA_VERSION}-");
    let name = date.file_name().replace("Harvey-", &prefix);
    assert_eq!(copies[0].file_name().unwrap().to_str().unwrap(), name);
    let file = fs::File::open(&copies[0]).unwrap();
    let opened = fx.svc.open_backup(APP, file, None).await.unwrap();
    assert_eq!(opened.manifest().schema_version, 1);
    assert_eq!(schema_version(opened.path()).await, 1);
    drop(opened);
    assert_eq!(fx.temp_files(), 0);
    // Nothing was stored and none was active: the ordinary first key.
    let key = fx.svc.ensure_key(APP).await.unwrap();
    assert_eq!(fx.keys.list().unwrap(), [key.id()]);
    assert_eq!(key_of(&fx, &copies[0]).await, key.id());
}

#[tokio::test]
async fn the_copy_uses_the_active_key_or_adopts_the_only_one() {
    for is_active in [true, false] {
        let keys = Arc::new(FakeKeyStore::new());
        let key = key_in(&keys);
        let settings = if is_active {
            key_in(&keys);
            key_in(&keys);
            active(key.id().as_str())
        } else {
            Map::new()
        };
        let stored = keys.list().unwrap();
        let fx = Fixture::build(settings, Arc::clone(&keys), keys);
        migrate_with_copy(&fx).await.unwrap();
        assert_eq!(key_of(&fx, &fx.safety_copies()[0]).await, key.id());
        assert_eq!(fx.stored(KEY_REF), json!(key.id().as_str()));
        assert_eq!(fx.keys.list().unwrap(), stored);
    }
}

/// The settings file refuses the id: no reason to keep the user out.
#[tokio::test]
async fn a_key_that_cannot_be_made_active_does_not_stop_a_migration() {
    // Created, then adopted.
    for has_key in [false, true] {
        let fx = Fixture::new();
        if has_key {
            key_in(&fx.keys);
        }
        *fx.device.refuse.lock().unwrap() = Some(KEY_REF);
        migrate_with_copy(&fx).await.unwrap();
        let stored = fx.keys.list().unwrap();
        assert_eq!(stored, [key_of(&fx, &fx.safety_copies()[0]).await]);
        assert_eq!(fx.stored(KEY_REF), Value::Null);
        *fx.device.refuse.lock().unwrap() = None;
        assert_eq!(fx.svc.ensure_key(APP).await.unwrap().id(), stored[0]);
    }
}

#[tokio::test]
async fn a_missing_key_does_not_stop_a_migration_and_changes_nothing_for_the_backups() {
    let gone = BackupKey::generate().id();
    // Whether there is an active id, whether its item is there but holds no key, how many other keys are stored.
    for (has_active, invalid, others) in [
        (true, false, 0),
        (true, true, 0),
        (true, false, 1),
        (true, true, 2),
        (false, false, 2),
        // The only item holds no key.
        (false, true, 0),
        (false, true, 1),
    ] {
        let case = format!("{has_active} {invalid} {others}");
        let settings = if has_active {
            active(gone.as_str())
        } else {
            Map::new()
        };
        let fx = Fixture::with_settings(settings);
        if invalid {
            fx.keys.set_invalid(&gone);
        }
        let others: Vec<KeyId> = (0..others).map(|_| key_in(&fx.keys).id()).collect();
        let before = fx.keys.list().unwrap();
        let key_ref = fx.stored(KEY_REF);

        migrate_with_copy(&fx).await.unwrap();
        let used = key_of(&fx, &fx.safety_copies()[0]).await;
        let mut stored = before.clone();
        if others.is_empty() {
            assert!(!before.contains(&used), "{case}");
            stored.push(used);
            stored.sort();
        } else {
            assert!(others.contains(&used), "{case}");
        }
        assert_eq!(fx.keys.list().unwrap(), stored, "{case}");
        assert_eq!(fx.stored(KEY_REF), key_ref, "{case}");
        assert!(fx.device.saves.lock().unwrap().is_empty(), "{case}");
        let error = fx.svc.ensure_key(APP).await.unwrap_err();
        assert_eq!(error, NO_KEY, "{case}");
    }
}

#[tokio::test]
async fn a_second_try_uses_the_key_that_the_first_one_stored() {
    let fx = Fixture::with_settings(active(BackupKey::generate().id().as_str()));
    let db = outdated(&fx).await;
    let copy = PreMigrationCopy::new(fx.svc.clone());
    for _ in 0..2 {
        copy.snapshot(&db, 1, 2).await.unwrap();
    }
    db.close().await;
    let copies = fx.safety_copies();
    assert_eq!((copies.len(), fx.keys.list().unwrap().len()), (2, 1));
    assert_eq!(key_of(&fx, &copies[0]).await, key_of(&fx, &copies[1]).await);
}

async fn assert_not_migrated(fx: &Fixture) {
    assert_eq!(migrate_with_copy(fx).await, Err(DbError::SnapshotFailed));
    assert_eq!(schema_version(&fx.dir.database()).await, 1);
    assert!(fx.safety_copies().is_empty());
    assert_eq!(fx.temp_files(), 0);
    assert!(fx.device.saves.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_refused_key_stops_the_migration_before_the_schema_changes() {
    for refusal in REFUSALS {
        for settings in [Map::new(), active(BackupKey::generate().id().as_str())] {
            let fx = Fixture::with_settings(settings);
            fx.keys.set_failure(Some(refusal));
            assert_not_migrated(&fx).await;
            fx.keys.set_failure(None);
            assert!(fx.keys.list().unwrap().is_empty());
        }
    }
    // The other key would do, but the refused one may well be there: it is the active one, then one of the others.
    for is_active in [true, false] {
        let keys = Arc::new(FakeKeyStore::new());
        let refused = key_in(&keys).id();
        let settings = if is_active {
            key_in(&keys);
            active(refused.as_str())
        } else {
            active(BackupKey::generate().id().as_str())
        };
        let store = RefusesOne {
            keys: Arc::clone(&keys),
            refused,
        };
        let stored = keys.list();
        let fx = Fixture::build(settings, keys, Arc::new(store));
        assert_not_migrated(&fx).await;
        assert_eq!(fx.keys.list(), stored);
    }
}
