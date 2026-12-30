//! `SettingsService` and the registry (#37), on a test registry built with the macro.

use std::collections::BTreeMap;
use std::sync::Arc;

use harvey_db::{DataDir, LATEST_SCHEMA_VERSION, MIGRATIONS};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sqlx::{Connection, Row, SqliteConnection};
use tempfile::TempDir;

use super::registry::settings;
use super::*;
use crate::migrate::testing::migrated_to;
use crate::{Actor, CoreError, Ctx, Db, EntityKey, FakeClock, UtcInstant};

const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Light,
    Dark,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct Size {
    pub width: u32,
    pub height: u32,
}

fn in_range(n: &i32) -> Result<(), CoreError> {
    if (0..=10).contains(n) {
        Ok(())
    } else {
        Err(CoreError::Validation {
            field: "test.count",
            key: "validation.range",
        })
    }
}

settings! {
    registry: TEST_REGISTRY, values: TestValues;
    ui {
        COUNT / count: i32 = "test.count" { scope: Shared, default: 3, validate: in_range },
        MODE / mode: Mode = "test.mode" { scope: Shared, default: Mode::Light },
        SIZE / size: Size = "test.size" { scope: Shared, default: Size { width: 1, height: 2 } },
        DEVICE_FLAG / device_flag: bool = "test.device_flag" { scope: Device, default: false },
    }
    internal {
        SECRET: String = "test.secret" { scope: Shared, default: String::new() },
        DEVICE_COUNT: i32 = "test.device_count" { scope: Device, default: 7, validate: in_range },
    }
}

struct Env {
    _tmp: TempDir,
    dir: DataDir,
    db: Arc<Db>,
    clock: Arc<FakeClock>,
    store: Arc<MemoryDeviceStore>,
    svc: SettingsService,
}

async fn migrated(dir: &DataDir) -> Arc<Db> {
    Arc::new(
        migrated_to(dir.clone(), LATEST_SCHEMA_VERSION, MIGRATIONS)
            .await
            .unwrap(),
    )
}

async fn env() -> Env {
    let tmp = tempfile::tempdir().unwrap();
    let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
    let db = migrated(&dir).await;
    let store = Arc::new(MemoryDeviceStore::new());
    Env {
        _tmp: tmp,
        dir,
        db,
        clock: Arc::new(FakeClock::new(T0)),
        svc: SettingsService::new(&TEST_REGISTRY, store.clone()),
        store,
    }
}

impl Env {
    /// A plain connection to the database file, outside the write pipeline (to plant rows, and to look).
    async fn raw(&self) -> SqliteConnection {
        SqliteConnection::connect(&format!("sqlite://{}", self.dir.database().display()))
            .await
            .unwrap()
    }

    fn ctx(&self) -> Ctx {
        Ctx::new(self.db.clone(), self.clock.clone(), Actor::app())
    }

    /// `(entity, entity_id, action, source, before_json, after_json)` of every `change_log` row, in order.
    async fn log(&self) -> Vec<(String, String, String, String, Option<Value>, Option<Value>)> {
        let rows = sqlx::query(
            "SELECT entity, entity_id, action, source, before_json, after_json FROM change_log ORDER BY id",
        )
        .fetch_all(&mut self.raw().await)
        .await
        .unwrap();
        let side = |s: Option<String>| s.map(|s| serde_json::from_str(&s).unwrap());
        rows.into_iter()
            .map(|r| {
                (
                    r.get("entity"),
                    r.get("entity_id"),
                    r.get("action"),
                    r.get("source"),
                    side(r.get("before_json")),
                    side(r.get("after_json")),
                )
            })
            .collect()
    }

    async fn rows(&self) -> Vec<(String, String)> {
        sqlx::query_as("SELECT key, value_json FROM settings ORDER BY key")
            .fetch_all(&mut self.raw().await)
            .await
            .unwrap()
    }

    async fn store_raw(&self, key: &str, value_json: &str) {
        sqlx::query(
            "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(key)
        .bind(value_json)
        .bind(T0)
        .bind(T0)
        .bind(crate::SEEDED_USER_ID)
        .bind(crate::SEEDED_USER_ID)
        .execute(&mut self.raw().await)
        .await
        .unwrap();
    }
}

fn unknown() -> CoreError {
    CoreError::Validation {
        field: "key",
        key: "settings.unknown_key",
    }
}

fn invalid_type(field: &'static str) -> CoreError {
    CoreError::Validation {
        field,
        key: "settings.invalid_type",
    }
}

const DENIED: CoreError = CoreError::PermissionDenied {
    resource: "settings",
};

fn map(v: Value) -> Map<String, Value> {
    let Value::Object(m) = v else {
        panic!("not an object")
    };
    m
}

fn keys(keys: &[&str]) -> Vec<String> {
    keys.iter().map(|k| (*k).to_owned()).collect()
}

// ---------- reads ----------

#[tokio::test]
async fn get_returns_the_default_until_a_value_is_stored() {
    let e = env().await;
    let ctx = e.ctx();
    assert_eq!(e.svc.get(&ctx, COUNT).await.unwrap(), 3);
    assert_eq!(e.svc.get(&ctx, MODE).await.unwrap(), Mode::Light);
    assert_eq!(e.svc.get(&ctx, SECRET).await.unwrap(), "");
    assert_eq!(e.svc.get(&ctx, DEVICE_COUNT).await.unwrap(), 7);
    e.svc.update(&ctx, "test.count", json!(5)).await.unwrap();
    e.svc
        .update(&ctx, "test.mode", json!("dark"))
        .await
        .unwrap();
    assert_eq!(e.svc.get(&ctx, COUNT).await.unwrap(), 5);
    assert_eq!(e.svc.get(&ctx, MODE).await.unwrap(), Mode::Dark);
}

#[tokio::test]
async fn get_exposed_fills_defaults_and_returns_only_ui_keys() {
    let e = env().await;
    let ctx = e.ctx();
    e.svc
        .update(&ctx, "test.size", json!({ "width": 3, "height": 4 }))
        .await
        .unwrap();
    let all = e.svc.get_exposed(&ctx, None).await.unwrap();
    assert_eq!(
        Value::Object(all.clone()),
        json!({
            "test.count": 3,
            "test.mode": "light",
            "test.size": { "width": 3, "height": 4 },
            "test.device_flag": false,
        })
    );
    // The command turns it into the values struct: a mismatch would fail here.
    let values: TestValues = serde_json::from_value(Value::Object(all)).unwrap();
    assert_eq!(values.count, Some(3));
    assert_eq!(
        values.size,
        Some(Size {
            width: 3,
            height: 4
        })
    );
    assert_eq!(values.device_flag, Some(false));

    let some = e
        .svc
        .get_exposed(&ctx, Some(&keys(&["test.mode"])))
        .await
        .unwrap();
    assert_eq!(Value::Object(some.clone()), json!({ "test.mode": "light" }));
    let subset: TestValues = serde_json::from_value(Value::Object(some)).unwrap();
    assert_eq!(
        serde_json::to_value(subset).unwrap(),
        json!({ "test.mode": "light" }),
        "fields not asked for are left out"
    );
    // A device-only subset does not need the database, a shared-only one does not load the device store.
    let device = e
        .svc
        .get_exposed(&ctx, Some(&keys(&["test.device_flag"])))
        .await
        .unwrap();
    assert_eq!(Value::Object(device), json!({ "test.device_flag": false }));
    assert!(e.svc.get_exposed(&ctx, Some(&[])).await.unwrap().is_empty());
}

#[tokio::test]
async fn get_exposed_refuses_unknown_and_internal_keys() {
    let e = env().await;
    let ctx = e.ctx();
    let got = e
        .svc
        .get_exposed(&ctx, Some(&keys(&["test.count", "nope.key"])))
        .await;
    assert_eq!(got, Err(unknown()));
    for internal in ["test.secret", "test.device_count"] {
        let got = e.svc.get_exposed(&ctx, Some(&keys(&[internal]))).await;
        assert_eq!(got, Err(DENIED));
    }
}

#[tokio::test]
async fn a_stored_invalid_value_reads_as_the_default_and_unknown_rows_are_left_alone() {
    let e = env().await;
    let ctx = e.ctx();
    e.store_raw("test.count", "\"five\"").await; // wrong type
    e.store_raw("test.mode", "\"sepia\"").await; // not a variant
    e.store_raw("test.size", "{\"width\": 1}").await; // missing field
    e.store_raw("old.removed", "42").await; // no longer declared
    assert_eq!(e.svc.get(&ctx, COUNT).await.unwrap(), 3);
    assert_eq!(e.svc.get(&ctx, MODE).await.unwrap(), Mode::Light);
    let all = e.svc.get_exposed(&ctx, None).await.unwrap();
    assert_eq!(all["test.count"], json!(3));
    assert_eq!(all["test.size"], json!({ "width": 1, "height": 2 }));
    assert!(!all.contains_key("old.removed"));
    assert_eq!(e.rows().await.len(), 4, "nothing rewritten or deleted");

    // Out of range for the validator: also the default.
    sqlx::query("UPDATE settings SET value_json = '99' WHERE key = 'test.count'")
        .execute(&mut e.raw().await)
        .await
        .unwrap();
    assert_eq!(e.svc.get(&ctx, COUNT).await.unwrap(), 3);
    // A device value that does not decode: the default too.
    let store = Arc::new(MemoryDeviceStore::with(map(
        json!({ "test.device_flag": "yes" }),
    )));
    let svc = SettingsService::new(&TEST_REGISTRY, store);
    assert!(!svc.get(&ctx, DEVICE_FLAG).await.unwrap());
}

#[tokio::test]
async fn an_invalid_stored_value_is_replaced_by_an_update_with_its_old_text_in_the_log() {
    let e = env().await;
    let ctx = e.ctx();
    e.store_raw("test.count", "\"five\"").await;
    // The default is in effect: writing it is a no-op.
    e.svc.update(&ctx, "test.count", json!(3)).await.unwrap();
    assert!(e.log().await.is_empty());
    e.svc.update(&ctx, "test.count", json!(4)).await.unwrap();
    let log = e.log().await;
    assert_eq!(log.len(), 1);
    assert_eq!(log[0].2, "update");
    assert_eq!(log[0].4, Some(json!({ "value": "five" })));
    assert_eq!(log[0].5, Some(json!({ "value": 4 })));
}

// ---------- shared writes ----------

#[tokio::test]
async fn update_creates_then_updates_with_a_change_log_row_each_time() {
    let e = env().await;
    let ctx = e.ctx();
    assert_eq!(
        e.svc.update(&ctx, "test.count", json!(5)).await,
        Ok(Scope::Shared)
    );
    e.clock
        .set(UtcInstant::from_millisecond_unchecked(1_780_000_000_500));
    e.svc.update(&ctx, "test.count", json!(6)).await.unwrap();
    assert_eq!(e.rows().await, [("test.count".to_owned(), "6".to_owned())]);
    let log = e.log().await;
    assert_eq!(
        log,
        [
            (
                "settings".to_owned(),
                "test.count".to_owned(),
                "create".to_owned(),
                "app".to_owned(),
                None,
                Some(json!({ "value": 5 })),
            ),
            (
                "settings".to_owned(),
                "test.count".to_owned(),
                "update".to_owned(),
                "app".to_owned(),
                Some(json!({ "value": 5 })),
                Some(json!({ "value": 6 })),
            ),
        ]
    );
    let (created_at, updated_at): (UtcInstant, UtcInstant) =
        sqlx::query_as("SELECT created_at, updated_at FROM settings WHERE key = 'test.count'")
            .fetch_one(&mut e.raw().await)
            .await
            .unwrap();
    assert_eq!(created_at, T0);
    assert_eq!(
        updated_at,
        UtcInstant::from_millisecond_unchecked(1_780_000_000_500)
    );
    assert_eq!(EntityKey::text("test.count").unwrap().as_str(), log[0].1);
}

#[tokio::test]
async fn a_struct_value_is_logged_whole_on_both_sides() {
    let e = env().await;
    let ctx = e.ctx();
    e.svc
        .update(&ctx, "test.size", json!({ "width": 3, "height": 4 }))
        .await
        .unwrap();
    e.svc
        .update(&ctx, "test.size", json!({ "width": 3, "height": 5 }))
        .await
        .unwrap();
    let log = e.log().await;
    assert_eq!(
        log[1].4,
        Some(json!({ "value": { "width": 3, "height": 4 } }))
    );
    assert_eq!(
        log[1].5,
        Some(json!({ "value": { "width": 3, "height": 5 } }))
    );
}

#[tokio::test]
async fn writing_the_value_in_effect_is_a_no_op() {
    let e = env().await;
    let ctx = e.ctx();
    // The default, with no row.
    e.svc.update(&ctx, "test.count", json!(3)).await.unwrap();
    e.svc
        .update_internal(&ctx, SECRET, String::new())
        .await
        .unwrap();
    assert!(e.rows().await.is_empty());
    assert!(e.log().await.is_empty());
    // The stored value.
    e.svc
        .update(&ctx, "test.mode", json!("dark"))
        .await
        .unwrap();
    e.svc
        .update(&ctx, "test.mode", json!("dark"))
        .await
        .unwrap();
    e.svc.update_internal(&ctx, MODE, Mode::Dark).await.unwrap();
    assert_eq!(e.log().await.len(), 1);
    // Device: no save.
    e.svc
        .update(&ctx, "test.device_flag", json!(false))
        .await
        .unwrap();
    assert_eq!(e.store.saves(), 0);
    e.svc
        .update(&ctx, "test.device_flag", json!(true))
        .await
        .unwrap();
    e.svc
        .update(&ctx, "test.device_flag", json!(true))
        .await
        .unwrap();
    assert_eq!(e.store.saves(), 1);
}

#[tokio::test]
async fn update_refuses_unknown_keys_wrong_types_and_validator_failures() {
    let e = env().await;
    let ctx = e.ctx();
    assert_eq!(
        e.svc.update(&ctx, "nope.key", json!(1)).await,
        Err(unknown())
    );
    assert_eq!(
        e.svc.update(&ctx, "test.count", json!("5")).await,
        Err(invalid_type("test.count"))
    );
    assert_eq!(
        e.svc.update(&ctx, "test.mode", json!("sepia")).await,
        Err(invalid_type("test.mode"))
    );
    assert_eq!(
        e.svc.update(&ctx, "test.device_flag", json!(1)).await,
        Err(invalid_type("test.device_flag"))
    );
    let range = CoreError::Validation {
        field: "test.count",
        key: "validation.range",
    };
    assert_eq!(
        e.svc.update(&ctx, "test.count", json!(11)).await,
        Err(range)
    );
    assert_eq!(e.svc.update_internal(&ctx, COUNT, -1).await, Err(range));
    assert_eq!(
        e.svc.update_internal(&ctx, DEVICE_COUNT, 11).await,
        Err(range)
    );
    assert!(e.rows().await.is_empty());
    assert!(e.log().await.is_empty());
    assert_eq!(e.store.saves(), 0);
}

#[tokio::test]
async fn internal_keys_are_refused_to_the_webview_and_open_to_rust() {
    let e = env().await;
    let ctx = e.ctx();
    assert_eq!(
        e.svc.update(&ctx, "test.secret", json!("x")).await,
        Err(DENIED)
    );
    assert_eq!(
        e.svc.update(&ctx, "test.device_count", json!(1)).await,
        Err(DENIED)
    );
    e.svc
        .update_internal(&ctx, SECRET, "x".to_owned())
        .await
        .unwrap();
    e.svc.update_internal(&ctx, DEVICE_COUNT, 9).await.unwrap();
    assert_eq!(e.svc.get(&ctx, SECRET).await.unwrap(), "x");
    assert_eq!(e.svc.get(&ctx, DEVICE_COUNT).await.unwrap(), 9);
    // Internal keys stay out of the webview's view.
    let all = e.svc.get_exposed(&ctx, None).await.unwrap();
    assert!(!all.contains_key("test.secret") && !all.contains_key("test.device_count"));
}

#[tokio::test]
async fn only_the_app_may_write() {
    let e = env().await;
    for actor in [Actor::mcp(), Actor::widget()] {
        let ctx = e.ctx().with_actor(actor);
        assert_eq!(
            e.svc.update(&ctx, "test.count", json!(5)).await,
            Err(DENIED)
        );
        assert_eq!(e.svc.update(&ctx, "nope.key", json!(5)).await, Err(DENIED));
        assert_eq!(
            e.svc.update_internal(&ctx, SECRET, "x".into()).await,
            Err(DENIED)
        );
        assert_eq!(
            e.svc.update_internal(&ctx, DEVICE_FLAG, true).await,
            Err(DENIED)
        );
        // Reads stay open.
        assert_eq!(e.svc.get(&ctx, COUNT).await.unwrap(), 3);
    }
    assert!(e.rows().await.is_empty());
    assert_eq!(e.store.saves(), 0);
}

// ---------- device ----------

#[tokio::test]
async fn device_values_round_trip_without_change_log_and_load_once() {
    let e = env().await;
    let ctx = e.ctx();
    assert_eq!(
        e.svc.update(&ctx, "test.device_flag", json!(true)).await,
        Ok(Scope::Device)
    );
    e.svc.update_internal(&ctx, DEVICE_COUNT, 2).await.unwrap();
    assert!(e.svc.get(&ctx, DEVICE_FLAG).await.unwrap());
    assert_eq!(
        e.svc.get_exposed(&ctx, None).await.unwrap()["test.device_flag"],
        json!(true)
    );
    assert_eq!(e.store.loads(), 1, "loaded lazily, once");
    assert_eq!(
        Value::Object(e.store.values()),
        json!({ "test.device_flag": true, "test.device_count": 2 })
    );
    assert!(e.log().await.is_empty());
    assert!(e.rows().await.is_empty());

    // A new service over the same store reads them back.
    let svc = SettingsService::new(&TEST_REGISTRY, e.store.clone());
    assert!(svc.get(&ctx, DEVICE_FLAG).await.unwrap());
    assert_eq!(svc.get(&ctx, DEVICE_COUNT).await.unwrap(), 2);
}

#[tokio::test]
async fn device_unknown_keys_are_kept_on_save() {
    let e = env().await;
    let store = Arc::new(MemoryDeviceStore::with(map(json!({ "future.key": [1] }))));
    let svc = SettingsService::new(&TEST_REGISTRY, store.clone());
    svc.update(&e.ctx(), "test.device_flag", json!(true))
        .await
        .unwrap();
    assert_eq!(
        Value::Object(store.values()),
        json!({ "future.key": [1], "test.device_flag": true })
    );
}

#[tokio::test]
async fn a_failed_device_save_is_storage_and_leaves_the_cache_unchanged() {
    let e = env().await;
    let ctx = e.ctx();
    e.svc
        .update(&ctx, "test.device_flag", json!(true))
        .await
        .unwrap();
    e.store.set_failing(true);
    assert_eq!(
        e.svc.update_internal(&ctx, DEVICE_FLAG, false).await,
        Err(CoreError::Storage)
    );
    // Cached: no new load, the old value is still the one in effect.
    assert!(e.svc.get(&ctx, DEVICE_FLAG).await.unwrap());
    e.store.set_failing(false);
    assert_eq!(
        Value::Object(e.store.values()),
        json!({ "test.device_flag": true })
    );

    // A store that cannot even load: Storage on read and write.
    let failing = Arc::new(MemoryDeviceStore::new());
    failing.set_failing(true);
    let svc = SettingsService::new(&TEST_REGISTRY, failing);
    assert_eq!(svc.get(&ctx, DEVICE_FLAG).await, Err(CoreError::Storage));
    assert_eq!(
        svc.update(&ctx, "test.device_flag", json!(true)).await,
        Err(CoreError::Storage)
    );
    // Shared keys do not touch the device store.
    assert_eq!(svc.get(&ctx, COUNT).await.unwrap(), 3);
    assert!(
        svc.get_exposed(&ctx, Some(&keys(&["test.count"])))
            .await
            .is_ok()
    );
}

#[tokio::test]
async fn the_local_settings_file_is_a_device_store() {
    let e = env().await;
    let ctx = e.ctx();
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local").join("local.json");
    let svc = SettingsService::new(&TEST_REGISTRY, Arc::new(LocalSettingsFile::new(&path)));
    svc.update(&ctx, "test.device_flag", json!(true))
        .await
        .unwrap();
    let doc: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(
        doc,
        json!({ "version": 1, "values": { "test.device_flag": true } })
    );
    let again = SettingsService::new(&TEST_REGISTRY, Arc::new(LocalSettingsFile::new(&path)));
    assert!(again.get(&ctx, DEVICE_FLAG).await.unwrap());

    // An unwritable directory: Storage.
    let ro = tmp.path().join("ro");
    std::fs::create_dir(&ro).unwrap();
    set_mode(&ro, 0o500);
    let store = LocalSettingsFile::new(ro.join("local.json"));
    let saved = DeviceStore::save(&store, &Map::new());
    set_mode(&ro, 0o700);
    assert_eq!(saved, Err(CoreError::Storage));
}

fn set_mode(path: &std::path::Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
}

// ---------- restore ----------

#[tokio::test]
async fn a_restore_resets_shared_values_and_keeps_device_ones() {
    let e = env().await;
    let ctx = e.ctx();
    e.svc.update(&ctx, "test.count", json!(9)).await.unwrap();
    e.svc
        .update(&ctx, "test.device_flag", json!(true))
        .await
        .unwrap();

    // The restored database predates both writes: a freshly migrated one in place of the current one.
    e.db.close().await;
    std::fs::remove_file(e.dir.database()).unwrap();
    let restored = migrated(&e.dir).await;
    let ctx = Ctx::new(restored, e.clock.clone(), Actor::app());
    let svc = SettingsService::new(&TEST_REGISTRY, e.store.clone());
    assert_eq!(
        svc.get(&ctx, COUNT).await.unwrap(),
        3,
        "shared back to default"
    );
    assert!(
        svc.get(&ctx, DEVICE_FLAG).await.unwrap(),
        "device untouched"
    );
    assert_eq!(
        Value::Object(svc.get_exposed(&ctx, None).await.unwrap()),
        json!({
            "test.count": 3,
            "test.mode": "light",
            "test.size": { "width": 1, "height": 2 },
            "test.device_flag": true,
        })
    );
}

// ---------- registries ----------

/// Two or three parts `[a-z][a-z0-9_]*`, with dots between them.
fn well_formed(key: &str) -> bool {
    let part = |p: &str| {
        let mut chars = p.chars();
        chars.next().is_some_and(|c| c.is_ascii_lowercase())
            && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
    };
    (2..=3).contains(&key.split('.').count()) && key.split('.').all(part)
}

fn check_registry(registry: &Registry, values_keys: &[&str]) {
    let mut seen = std::collections::HashSet::new();
    for s in registry.iter() {
        assert!(seen.insert(s.key()), "duplicate key {}", s.key());
        assert!(well_formed(s.key()), "malformed key {}", s.key());
        EntityKey::text(s.key()).unwrap();
        let default = s.default_json().unwrap();
        assert_eq!(
            s.decode_json(&default).unwrap(),
            default,
            "{} default",
            s.key()
        );
        assert_eq!(
            values_keys.contains(&s.key()),
            s.exposure() == Exposure::Ui,
            "{} in the values struct iff Ui",
            s.key()
        );
        assert!(std::ptr::eq(registry.get(s.key()).unwrap(), s));
    }
    assert_eq!(
        values_keys.len(),
        registry
            .iter()
            .filter(|s| s.exposure() == Exposure::Ui)
            .count()
    );
    assert!(registry.get("nope.key").is_none());
}

#[test]
fn the_production_registry_is_sound() {
    check_registry(&REGISTRY, SettingsValues::KEYS);
    assert_eq!(
        SettingsValues::KEYS,
        [
            "widget.reference_only",
            "ui.sidebar_collapsed",
            "ui.settings_section",
            "ui.table_sorts",
            "contacts.person_identity_fields_enabled",
            "backup.interval_hours",
            "backup.retention.all_hours",
            "backup.retention.daily_days",
            "backup.retention.monthly_months"
        ]
    );
    // Every Ui key of the values struct, filled from the defaults, round-trips through the struct.
    let defaults: Map<String, Value> = REGISTRY
        .iter()
        .filter(|s| s.exposure() == Exposure::Ui)
        .map(|s| (s.key().to_owned(), s.default_json().unwrap()))
        .collect();
    let values: SettingsValues = serde_json::from_value(Value::Object(defaults.clone())).unwrap();
    assert_eq!(
        serde_json::to_value(&values).unwrap(),
        Value::Object(defaults)
    );
    assert_eq!(values.widget_reference_only, Some(true));
    assert_eq!(values.ui_sidebar_collapsed, Some(false));
    assert_eq!(UI_SIDEBAR_COLLAPSED.scope, Scope::Device);
    assert_eq!(UI_SIDEBAR_COLLAPSED.exposure, Exposure::Ui);
    assert_eq!(values.ui_table_sorts, Some(BTreeMap::new()));

    assert_eq!(values.ui_settings_section, Some(SettingsSection::General));
    assert_eq!(UI_SETTINGS_SECTION.scope, Scope::Device);
    assert_eq!(UI_SETTINGS_SECTION.exposure, Exposure::Ui);
    assert_eq!(UI_SETTINGS_WINDOW_STATE.scope, Scope::Device);
    assert_eq!(UI_SETTINGS_WINDOW_STATE.exposure, Exposure::Internal);
    assert_eq!(
        UI_SETTINGS_WINDOW_STATE.default_value(),
        WindowState { frame: None }
    );

    assert_eq!(STARTUP_LOGIN_ITEM_DEFAULTED.scope, Scope::Device);
    assert_eq!(STARTUP_LOGIN_ITEM_DEFAULTED.exposure, Exposure::Internal);
    assert!(!STARTUP_LOGIN_ITEM_DEFAULTED.default_value());

    assert_eq!(WIDGET_REFERENCE_ONLY.scope, Scope::Shared);
    assert_eq!(values.contacts_person_identity_fields_enabled, Some(false));
    assert_eq!(CONTACTS_PERSON_IDENTITY_FIELDS_ENABLED.scope, Scope::Shared);
    assert_eq!(UI_WINDOW_STATE.scope, Scope::Device);
    assert_eq!(UI_WINDOW_STATE.exposure, Exposure::Internal);
    assert_eq!(UI_WINDOW_STATE.default_value(), WindowState { frame: None });
    let state = WindowState {
        frame: Some(WindowFrame {
            x: -10,
            y: 20,
            width: 800,
            height: 600,
        }),
    };
    assert_eq!(
        UI_WINDOW_STATE
            .decode(&UI_WINDOW_STATE.encode(&state).unwrap())
            .unwrap(),
        state
    );
    assert_eq!(
        format!("{REGISTRY:?}"),
        r#"["widget.reference_only", "ui.sidebar_collapsed", "ui.settings_section", "ui.table_sorts", "contacts.person_identity_fields_enabled", "backup.interval_hours", "backup.retention.all_hours", "backup.retention.daily_days", "backup.retention.monthly_months", "ui.window_state", "ui.settings_window_state", "backup.key_ref", "backup.recovery_key_saved_at", "backup.folder", "onboarding.steps", "onboarding.completed_at", "onboarding.reminder_dismissed_at", "startup.login_item_defaulted"]"#
    );
    for key in [
        ONBOARDING_STEPS.key,
        ONBOARDING_COMPLETED_AT.key,
        ONBOARDING_REMINDER_DISMISSED_AT.key,
    ] {
        let entry = REGISTRY.get(key).unwrap();
        assert_eq!(
            (entry.scope(), entry.exposure()),
            (Scope::Shared, Exposure::Internal),
            "{key}"
        );
    }
    for key in [
        BACKUP_KEY_REF.key,
        BACKUP_RECOVERY_KEY_SAVED_AT.key,
        BACKUP_FOLDER.key,
    ] {
        let entry = REGISTRY.get(key).unwrap();
        assert_eq!(
            (entry.scope(), entry.exposure()),
            (Scope::Device, Exposure::Internal),
            "{key}"
        );
        assert_eq!(entry.default_json().unwrap(), Value::Null, "{key}");
    }
    assert!(ONBOARDING_STEPS.default_value().is_empty());
    assert_eq!(ONBOARDING_COMPLETED_AT.default_value(), None);
    assert!(format!("{WIDGET_REFERENCE_ONLY:?}").contains("widget.reference_only"));
}

#[test]
fn the_backup_interval_is_one_hour_to_one_week() {
    let setting = BACKUP_INTERVAL_HOURS;
    assert_eq!(
        (setting.scope, setting.exposure),
        (Scope::Shared, Exposure::Ui)
    );
    assert_eq!(setting.default_value(), 4);
    for hours in [1, 4, 168] {
        assert_eq!(setting.decode(&json!(hours)), Ok(hours));
    }
    for hours in [-1, 0, 169] {
        let refused = CoreError::Validation {
            field: "backup.interval_hours",
            key: "settings.invalid_value",
        };
        assert_eq!(setting.decode(&json!(hours)), Err(refused));
    }
}

#[test]
fn the_retention_settings_have_their_ranges() {
    for (setting, default, max) in [
        (BACKUP_RETENTION_ALL_HOURS, 48, 8_760),
        (BACKUP_RETENTION_DAILY_DAYS, 30, 3_650),
        (BACKUP_RETENTION_MONTHLY_MONTHS, 12, 120),
    ] {
        assert_eq!(
            (setting.scope, setting.exposure),
            (Scope::Shared, Exposure::Ui)
        );
        assert_eq!(setting.default_value(), default);
        for value in [1, default, max] {
            assert_eq!(setting.decode(&json!(value)), Ok(value));
        }
        for value in [i32::MIN, -1, 0, max + 1, i32::MAX] {
            let refused = CoreError::Validation {
                field: setting.key,
                key: "settings.invalid_value",
            };
            assert_eq!(setting.decode(&json!(value)), Err(refused));
        }
        // Whole numbers only.
        assert!(setting.decode(&json!(1.5)).is_err());
    }
}

#[test]
fn a_key_has_two_or_three_parts() {
    for key in ["a.b", "backup.retention.all_hours", "a1.b_2.c"] {
        assert!(well_formed(key), "{key}");
    }
    for key in [
        "a", "a.", ".a", "a..b", "a.b.c.d", "a.B", "a.1b", "a.b.", "a b.c",
    ] {
        assert!(!well_formed(key), "{key}");
    }
}

#[tokio::test]
async fn a_device_value_is_replaced_only_while_it_is_the_expected_one() {
    let store = Arc::new(MemoryDeviceStore::new());
    let svc = SettingsService::new(&TEST_REGISTRY, store.clone());
    // From the default, then from a value that is gone.
    svc.device_replace(DEVICE_COUNT, &7, &8, T0).await.unwrap();
    svc.device_replace(DEVICE_COUNT, &7, &9, T0).await.unwrap();
    assert_eq!(svc.device_get(DEVICE_COUNT, T0).await, Ok(8));
    assert_eq!(store.saves(), 1);
}

#[test]
fn the_backup_folder_round_trips_and_hides_its_path() {
    let folder = Some(BackupFolder {
        path: "/Users/test/Dossier secret".into(),
        bookmark: Some(vec![0, 255]),
    });
    let json = BACKUP_FOLDER.encode(&folder).unwrap();
    assert_eq!(
        json,
        json!({ "path": "/Users/test/Dossier secret", "bookmark": [0, 255] })
    );
    assert_eq!(BACKUP_FOLDER.decode(&json).unwrap(), folder);
    assert_eq!(format!("{folder:?}"), "Some(BackupFolder { .. })");
}

#[test]
fn the_test_registry_is_sound() {
    check_registry(&TEST_REGISTRY, TestValues::KEYS);
}

#[test]
fn settings_values_export_optional_dotted_fields() {
    let mut types = specta::Types::default();
    let dt = <SettingsValues as specta::Type>::definition(&mut types);
    let ts = specta_typescript::Typescript::default();
    let out = specta_typescript::primitives::inline(&ts, &types, &dt).unwrap();
    // Optional in TypeScript. The serde rename to the dotted key (and dropping `| null` for a field skipped when
    // `None`) is applied by `specta_serde` when tauri-specta exports `bindings.ts`: checked there (harvey-app).
    assert!(out.contains("widget_reference_only?: boolean"), "{out}");
    // Unset fields are left out of the JSON, not `null`.
    assert_eq!(
        serde_json::to_value(SettingsValues::default()).unwrap(),
        json!({})
    );
}

#[test]
fn the_service_debug_names_the_registry_only() {
    let svc = SettingsService::new(&TEST_REGISTRY, Arc::new(MemoryDeviceStore::new()));
    assert!(format!("{svc:?}").contains("test.count"));
}

#[test]
fn settings_sections_are_snake_case_in_display_order() {
    let all = [
        (SettingsSection::General, "general"),
        (SettingsSection::ReferenceLists, "reference_lists"),
        (SettingsSection::Numbering, "numbering"),
        (SettingsSection::Calendar, "calendar"),
        (SettingsSection::TimeBilling, "time_billing"),
        (SettingsSection::Backup, "backup"),
        (SettingsSection::ClaudeConnector, "claude_connector"),
        (SettingsSection::WidgetMenuBar, "widget_menu_bar"),
        (SettingsSection::Startup, "startup"),
        (SettingsSection::About, "about"),
    ];
    for (section, text) in all {
        assert_eq!(serde_json::to_value(section).unwrap(), json!(text));
        assert_eq!(UI_SETTINGS_SECTION.decode(&json!(text)).unwrap(), section);
    }
    assert_eq!(SettingsSection::default(), SettingsSection::General);
    assert!(UI_SETTINGS_SECTION.decode(&json!("nope")).is_err());
}

#[tokio::test]
async fn the_settings_window_keys_never_reach_the_database() {
    let e = Env {
        svc: SettingsService::new(&REGISTRY, Arc::new(MemoryDeviceStore::new())),
        ..env().await
    };
    let ctx = e.ctx();
    e.svc
        .update(&ctx, "ui.settings_section", json!("about"))
        .await
        .unwrap();
    let frame = WindowState {
        frame: Some(WindowFrame {
            x: 1,
            y: 2,
            width: 760,
            height: 540,
        }),
    };
    e.svc
        .update_internal(&ctx, UI_SETTINGS_WINDOW_STATE, frame.clone())
        .await
        .unwrap();
    assert_eq!(
        e.svc.get(&ctx, UI_SETTINGS_SECTION).await.unwrap(),
        SettingsSection::About
    );
    assert_eq!(
        e.svc.get(&ctx, UI_SETTINGS_WINDOW_STATE).await.unwrap(),
        frame
    );
    assert!(e.rows().await.is_empty());
    assert!(e.log().await.is_empty());
}

fn sort(column: &str, direction: SortDirection) -> TableSort {
    TableSort {
        column: column.to_owned(),
        direction,
    }
}

#[test]
fn table_sorts_default_and_scope() {
    assert_eq!(UI_TABLE_SORTS.scope, Scope::Device);
    assert_eq!(UI_TABLE_SORTS.exposure, Exposure::Ui);
    assert_eq!(UI_TABLE_SORTS.default_value(), BTreeMap::new());
    assert_eq!(UI_TABLE_SORTS.default_json().unwrap(), json!({}));
}

#[test]
fn table_sorts_round_trip() {
    let sorts = BTreeMap::from([
        ("clients".to_owned(), sort("name", SortDirection::Asc)),
        ("a.b-c_1".to_owned(), sort("due.date", SortDirection::Desc)),
    ]);
    let json = UI_TABLE_SORTS.encode(&sorts).unwrap();
    assert_eq!(
        json,
        json!({
            "clients": { "column": "name", "direction": "asc" },
            "a.b-c_1": { "column": "due.date", "direction": "desc" },
        })
    );
    assert_eq!(UI_TABLE_SORTS.decode(&json).unwrap(), sorts);
    let max_len = "a".repeat(64);
    let edge = BTreeMap::from([(max_len.clone(), sort(&max_len, SortDirection::Asc))]);
    assert_eq!(UI_TABLE_SORTS.check(&edge), Ok(()));
}

#[test]
fn table_sorts_reject_invalid_values() {
    let invalid = Err(CoreError::Validation {
        field: "ui.table_sorts",
        key: "settings.invalid_value",
    });
    let one = |view: &str, column: &str| {
        BTreeMap::from([(view.to_owned(), sort(column, SortDirection::Asc))])
    };
    for bad in ["", "Clients", "a b", "é", "a/b", &"a".repeat(65)] {
        assert_eq!(
            UI_TABLE_SORTS.check(&one(bad, "name")),
            invalid,
            "view {bad:?}"
        );
        assert_eq!(
            UI_TABLE_SORTS.check(&one("clients", bad)),
            invalid,
            "column {bad:?}"
        );
    }
    let many: BTreeMap<String, TableSort> = (0..201)
        .map(|i| (format!("view{i}"), sort("name", SortDirection::Asc)))
        .collect();
    assert_eq!(UI_TABLE_SORTS.check(&many), invalid);
    let max: BTreeMap<String, TableSort> = (0..200)
        .map(|i| (format!("view{i}"), sort("name", SortDirection::Asc)))
        .collect();
    assert_eq!(UI_TABLE_SORTS.check(&max), Ok(()));
    // Through decode: a bad direction is a type error, a bad id a value error.
    assert_eq!(
        UI_TABLE_SORTS.decode(&json!({ "v": { "column": "c", "direction": "up" } })),
        Err(CoreError::Validation {
            field: "ui.table_sorts",
            key: "settings.invalid_type"
        })
    );
    assert_eq!(
        UI_TABLE_SORTS.decode(&json!({ "V": { "column": "c", "direction": "asc" } })),
        Err(CoreError::Validation {
            field: "ui.table_sorts",
            key: "settings.invalid_value"
        })
    );
}

// ---------- firm profile (#43) ----------

fn seeded_version() -> UtcInstant {
    "2026-01-01T00:00:00.000Z".parse().unwrap()
}

fn firm_patch(f: impl FnOnce(&mut FirmProfilePatch)) -> FirmProfilePatch {
    let mut patch = FirmProfilePatch::default();
    f(&mut patch);
    patch
}

impl Env {
    async fn firm_log(&self) -> Vec<(String, String, String, Option<Value>, Option<Value>)> {
        self.log()
            .await
            .into_iter()
            .filter(|(entity, ..)| entity == "firm_profile")
            .map(|(entity, id, action, _, before, after)| (entity, id, action, before, after))
            .collect()
    }
}

#[tokio::test]
async fn firm_profile_starts_as_the_seeded_row() {
    let e = env().await;
    let p = e.svc.firm_profile_get(&e.ctx()).await.unwrap();
    assert_eq!(p.id, "firm");
    assert_eq!(p.country, "FR");
    assert_eq!(p.vat_regime, VatRegime::Cash);
    assert_eq!((p.name, p.siren, p.late_rate_bp), (None, None, None));
    assert_eq!(p.updated_at, seeded_version());
    // Any actor reads it.
    e.svc
        .firm_profile_get(&e.ctx().with_actor(Actor::mcp()))
        .await
        .unwrap();
}

#[tokio::test]
async fn firm_profile_update_writes_and_logs_before_and_after() {
    let e = env().await;
    let ctx = e.ctx();
    let got = e
        .svc
        .firm_profile_update(
            &ctx,
            &firm_patch(|p| {
                p.name = Some("  Cabinet Dupont ".into());
                p.siren = Some("732 829 320".into());
            }),
            seeded_version(),
        )
        .await
        .unwrap();
    assert_eq!(got.name.as_deref(), Some("Cabinet Dupont"));
    assert_eq!(got.siren.as_deref(), Some("732829320"));
    assert_eq!(got.updated_at, T0);
    assert_eq!(e.svc.firm_profile_get(&ctx).await.unwrap(), got);
    assert_eq!(
        e.firm_log().await,
        vec![(
            "firm_profile".into(),
            "firm".into(),
            "update".into(),
            Some(json!({ "id": "firm", "name": null, "siren": null })),
            Some(json!({ "id": "firm", "name": "Cabinet Dupont", "siren": "732829320" })),
        )]
    );
    let by: String = sqlx::query_scalar("SELECT updated_by FROM firm_profile")
        .fetch_one(&mut e.raw().await)
        .await
        .unwrap();
    assert_eq!(by, crate::SEEDED_USER_ID.to_string());
}

#[tokio::test]
async fn firm_profile_update_clears_a_field_with_an_empty_string() {
    let e = env().await;
    let ctx = e.ctx();
    let first = e
        .svc
        .firm_profile_update(
            &ctx,
            &firm_patch(|p| p.city = Some("Lyon".into())),
            seeded_version(),
        )
        .await
        .unwrap();
    e.clock
        .set(UtcInstant::from_millisecond_unchecked(1_780_000_001_000));
    let second = e
        .svc
        .firm_profile_update(
            &ctx,
            &firm_patch(|p| p.city = Some(String::new())),
            first.updated_at,
        )
        .await
        .unwrap();
    assert_eq!(second.city, None);
    assert!(second.updated_at > first.updated_at);
    assert_eq!(e.firm_log().await.len(), 2);
}

#[tokio::test]
async fn a_stale_firm_update_conflicts_and_writes_nothing() {
    let e = env().await;
    let ctx = e.ctx();
    let stale: UtcInstant = "2025-12-31T00:00:00.000Z".parse().unwrap();
    let got = e
        .svc
        .firm_profile_update(&ctx, &firm_patch(|p| p.name = Some("A".into())), stale)
        .await;
    assert_eq!(
        got,
        Err(CoreError::Conflict {
            key: "conflict.stale"
        })
    );
    assert_eq!(e.svc.firm_profile_get(&ctx).await.unwrap().name, None);
    assert!(e.firm_log().await.is_empty());
    // A stale version is checked before the patch: an invalid one conflicts too.
    let got = e
        .svc
        .firm_profile_update(&ctx, &firm_patch(|p| p.siren = Some("1".into())), stale)
        .await;
    assert_eq!(
        got,
        Err(CoreError::Conflict {
            key: "conflict.stale"
        })
    );
}

#[tokio::test]
async fn a_no_op_firm_update_writes_nothing() {
    let e = env().await;
    let ctx = e.ctx();
    let before = e.svc.firm_profile_get(&ctx).await.unwrap();
    for patch in [
        FirmProfilePatch::default(),
        firm_patch(|p| p.country = Some("fr".into())),
        firm_patch(|p| p.name = Some("  ".into())),
    ] {
        let got = e
            .svc
            .firm_profile_update(&ctx, &patch, before.updated_at)
            .await
            .unwrap();
        assert_eq!(got, before);
    }
    assert!(e.firm_log().await.is_empty());
}

#[tokio::test]
async fn an_invalid_firm_update_writes_nothing() {
    let e = env().await;
    let ctx = e.ctx();
    let got = e
        .svc
        .firm_profile_update(
            &ctx,
            &firm_patch(|p| {
                p.name = Some("A".into());
                p.siret = Some("73282932000075".into());
            }),
            seeded_version(),
        )
        .await;
    assert_eq!(
        got,
        Err(CoreError::Validation {
            field: "siret",
            key: "firm.siret_invalid"
        })
    );
    assert_eq!(e.svc.firm_profile_get(&ctx).await.unwrap().name, None);
    assert!(e.firm_log().await.is_empty());
}

#[tokio::test]
async fn only_the_app_updates_the_firm_profile() {
    let e = env().await;
    for actor in [Actor::mcp(), Actor::widget()] {
        let got = e
            .svc
            .firm_profile_update(
                &e.ctx().with_actor(actor),
                &firm_patch(|p| p.name = Some("A".into())),
                seeded_version(),
            )
            .await;
        assert_eq!(
            got,
            Err(CoreError::PermissionDenied {
                resource: "firm_profile"
            })
        );
    }
    assert!(e.firm_log().await.is_empty());
}

#[tokio::test]
async fn a_missing_firm_row_is_not_found() {
    let e = env().await;
    sqlx::query("DELETE FROM firm_profile")
        .execute(&mut e.raw().await)
        .await
        .unwrap();
    let ctx = e.ctx();
    let missing = Err(CoreError::NotFound {
        entity: "firm_profile",
    });
    assert_eq!(e.svc.firm_profile_get(&ctx).await, missing);
    assert_eq!(
        e.svc
            .firm_profile_update(&ctx, &FirmProfilePatch::default(), seeded_version())
            .await,
        missing
    );
}
