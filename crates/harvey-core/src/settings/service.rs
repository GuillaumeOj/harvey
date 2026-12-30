//! [`SettingsService`]: reads and writes the settings declared in a [`Registry`].

use std::collections::HashMap;
use std::sync::Arc;

use harvey_db::repos::firm_profile as firm_repo;
use serde_json::{Map, Value, json};
use sqlx::SqliteConnection;
use tokio::sync::Mutex;

use super::device::DeviceStore;
use super::firm::{FirmProfile, FirmProfilePatch};
use super::registry::{ErasedSetting, Exposure, Registry, Scope, Setting, SettingValue};
use crate::{Change, CoreError, Ctx, EntityKey, UtcInstant, WriteTx, ensure_version};

/// The `change_log` entity of a shared setting; its id is the key.
const ENTITY: &str = "settings";

/// The `change_log` entity of the firm profile; its id is [`FIRM_ID`].
const FIRM_ENTITY: &str = "firm_profile";
const FIRM_ID: &str = "firm";

/// Returned by the firm write closure when the patch changes nothing: the caller turns it back into a read. Never
/// leaves this module.
const NOTHING_TO_DO: CoreError = CoreError::Conflict {
    key: "firm.nothing_to_do",
};

const FIRM_MISSING: CoreError = CoreError::NotFound {
    entity: FIRM_ENTITY,
};

const DENIED: CoreError = CoreError::PermissionDenied {
    resource: "settings",
};

/// Reads and writes settings: `Shared` ones in the `settings` table (with `change_log`), `Device` ones in a
/// [`DeviceStore`] (`local.json`, no `change_log`). Only Harvey.app builds one with the file store.
pub struct SettingsService {
    registry: &'static Registry,
    device: Arc<dyn DeviceStore>,
    /// The device values, loaded on first use. A tokio mutex held across the store's synchronous `save`: the file is
    /// tiny, and holding it serialises read-modify-save.
    cache: Mutex<Option<Map<String, Value>>>,
}

impl std::fmt::Debug for SettingsService {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SettingsService")
            .field("registry", &self.registry)
            .finish_non_exhaustive()
    }
}

impl SettingsService {
    /// A service over `registry` (the production one is [`super::REGISTRY`]) and the device store.
    #[must_use]
    pub fn new(registry: &'static Registry, device: Arc<dyn DeviceStore>) -> Self {
        Self {
            registry,
            device,
            cache: Mutex::new(None),
        }
    }

    /// The setting's stored value, or its default when nothing (valid) is stored. Any key, any exposure.
    ///
    /// # Errors
    ///
    /// A database or device store read error.
    pub async fn get<T: SettingValue>(
        &self,
        ctx: &Ctx,
        setting: Setting<T>,
    ) -> Result<T, CoreError> {
        let stored = match setting.scope {
            Scope::Shared => shared_value(ctx, setting.key).await?,
            Scope::Device => return self.device_get(setting, ctx.clock().now()).await,
        };
        // `effective` already decoded and validated it (the registry test checks every default does too).
        setting.decode(&effective(&setting, stored)?)
    }

    /// The `Ui` settings named in `keys` (every one when `None`), by key, defaults filled.
    ///
    /// # Errors
    ///
    /// `Validation { field: "key", key: "settings.unknown_key" }`, `PermissionDenied` for an `Internal` key, a read
    /// error.
    pub async fn get_exposed(
        &self,
        ctx: &Ctx,
        keys: Option<&[String]>,
    ) -> Result<Map<String, Value>, CoreError> {
        let entries = match keys {
            None => self
                .registry
                .iter()
                .filter(|s| s.exposure() == Exposure::Ui)
                .collect(),
            Some(keys) => keys
                .iter()
                .map(|key| self.exposed(key))
                .collect::<Result<Vec<_>, _>>()?,
        };
        let shared = if entries.iter().any(|s| s.scope() == Scope::Shared) {
            shared_values(ctx).await?
        } else {
            HashMap::new()
        };
        let device = if entries.iter().any(|s| s.scope() == Scope::Device) {
            self.device_values(ctx).await?
        } else {
            Map::new()
        };
        let mut out = Map::new();
        for entry in entries {
            let stored = match entry.scope() {
                Scope::Shared => shared.get(entry.key()).cloned(),
                Scope::Device => device.get(entry.key()).cloned(),
            };
            out.insert(entry.key().to_owned(), effective(entry, stored)?);
        }
        Ok(out)
    }

    /// Writes a `Ui` setting from the webview. Returns its scope: the caller emits `entity_changed` for a `Device`
    /// one (the change poller only sees `change_log`).
    ///
    /// # Errors
    ///
    /// `PermissionDenied` for an actor other than the app or an `Internal` key; `Validation` for an unknown key
    /// (`settings.unknown_key`), a value of the wrong type (`settings.invalid_type`) or the validator's refusal;
    /// `Storage` when the device file cannot be written; a database error.
    pub async fn update(&self, ctx: &Ctx, key: &str, value: Value) -> Result<Scope, CoreError> {
        ensure_app(ctx)?;
        let entry = self.exposed(key)?;
        let new = entry.decode_json(&value)?;
        self.write(ctx, entry, new).await?;
        Ok(entry.scope())
    }

    /// Writes any setting from Rust.
    ///
    /// # Errors
    ///
    /// As [`update`](Self::update), without the exposure and type checks.
    pub async fn update_internal<T: SettingValue>(
        &self,
        ctx: &Ctx,
        setting: Setting<T>,
        value: T,
    ) -> Result<(), CoreError> {
        ensure_app(ctx)?;
        setting.check(&value)?;
        let new = setting.encode(&value)?;
        self.write(ctx, &setting, new).await
    }

    /// The firm profile (#43). Any actor may read it.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "firm_profile" }` when the singleton row is missing (a corrupt database); a database
    /// error.
    pub async fn firm_profile_get(&self, ctx: &Ctx) -> Result<FirmProfile, CoreError> {
        let row = ctx
            .read(|c| Box::pin(async move { Ok(firm_repo::get(c).await?) }))
            .await?
            .ok_or(FIRM_MISSING)?;
        FirmProfile::from_row(&row)
    }

    /// Applies `patch` to the firm profile and returns the result. A patch that changes nothing writes nothing and
    /// returns the stored profile; otherwise one `change_log` row records the change.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "firm_profile" }` for an actor other than the app;
    /// `Conflict { key: "conflict.stale" }` when `expected_updated_at` is not the stored version (nothing is
    /// written); `Validation { field, key }` (see `FirmProfile::validate`); `NotFound { entity: "firm_profile" }`;
    /// a database error.
    pub async fn firm_profile_update(
        &self,
        ctx: &Ctx,
        patch: &FirmProfilePatch,
        expected_updated_at: UtcInstant,
    ) -> Result<FirmProfile, CoreError> {
        ctx.actor().require_app(FIRM_ENTITY)?;
        let done = ctx
            .write(|tx| {
                Box::pin(async move {
                    firm_profile_apply(tx, patch, expected_updated_at)
                        .await?
                        .ok_or(NOTHING_TO_DO)
                })
            })
            .await;
        match done {
            Err(e) if e == NOTHING_TO_DO => self.firm_profile_get(ctx).await,
            done => done,
        }
    }

    /// The `Ui` setting `key`.
    fn exposed(&self, key: &str) -> Result<&'static dyn ErasedSetting, CoreError> {
        let entry = self.registry.lookup(key)?;
        match entry.exposure() {
            Exposure::Ui => Ok(entry),
            Exposure::Internal => Err(DENIED),
        }
    }

    /// Stores `new` (already decoded and validated) unless it is the value already in effect.
    async fn write(
        &self,
        ctx: &Ctx,
        entry: &dyn ErasedSetting,
        new: Value,
    ) -> Result<(), CoreError> {
        match entry.scope() {
            Scope::Shared => {
                // Before the transaction: a write transaction must record a change (#34).
                let stored = shared_value(ctx, entry.key()).await?;
                if effective(entry, stored)? == new {
                    return Ok(());
                }
                write_shared(ctx, entry.key(), &new).await
            }
            Scope::Device => self.write_device(entry, new, ctx.clock().now()).await,
        }
    }

    async fn write_device(
        &self,
        entry: &dyn ErasedSetting,
        new: Value,
        now: UtcInstant,
    ) -> Result<(), CoreError> {
        let mut cache = self.cache.lock().await;
        self.write_cached(&mut cache, entry, new, now)
    }

    fn write_cached(
        &self,
        cache: &mut Option<Map<String, Value>>,
        entry: &dyn ErasedSetting,
        new: Value,
        now: UtcInstant,
    ) -> Result<(), CoreError> {
        let values = load_cached(cache, self.device.as_ref(), now)?;
        if effective(entry, values.get(entry.key()).cloned())? == new {
            return Ok(());
        }
        let mut next = values.clone();
        next.insert(entry.key().to_owned(), new);
        // TODO(window-frame saving): a synchronous write under the lock is fine for rare settings; saving the
        // window frame on every move needs `spawn_blocking` and a debounce.
        self.device.save(&next)?;
        *cache = Some(next);
        Ok(())
    }

    /// [`get`](Self::get) for a `Device` setting, without a database: for a service that also runs before the
    /// migrations.
    ///
    /// # Errors
    ///
    /// A device store read error.
    pub(crate) async fn device_get<T: SettingValue>(
        &self,
        setting: Setting<T>,
        now: UtcInstant,
    ) -> Result<T, CoreError> {
        debug_assert_eq!(setting.scope, Scope::Device, "{}", setting.key);
        let stored = self.device_value(setting.key, now).await?;
        setting.decode(&effective(&setting, stored)?)
    }

    /// [`update_internal`](Self::update_internal) for a `Device` setting, without a database. The caller checks the
    /// actor.
    ///
    /// # Errors
    ///
    /// The validator's refusal; `Storage` when the device store cannot be written.
    #[cfg(feature = "backup")]
    pub(crate) async fn device_set<T: SettingValue>(
        &self,
        setting: Setting<T>,
        value: &T,
        now: UtcInstant,
    ) -> Result<(), CoreError> {
        debug_assert_eq!(setting.scope, Scope::Device, "{}", setting.key);
        setting.check(value)?;
        self.write_device(&setting, setting.encode(value)?, now)
            .await
    }

    /// [`device_set`](Self::device_set), unless the value in effect is no longer `old`: it then changes nothing.
    ///
    /// # Errors
    ///
    /// As [`device_set`](Self::device_set).
    #[cfg(feature = "backup")]
    pub(crate) async fn device_replace<T: SettingValue>(
        &self,
        setting: Setting<T>,
        old: &T,
        new: &T,
        now: UtcInstant,
    ) -> Result<(), CoreError> {
        debug_assert_eq!(setting.scope, Scope::Device, "{}", setting.key);
        setting.check(new)?;
        let mut cache = self.cache.lock().await;
        let stored = load_cached(&mut cache, self.device.as_ref(), now)?
            .get(setting.key)
            .cloned();
        if effective(&setting, stored)? != setting.encode(old)? {
            return Ok(());
        }
        self.write_cached(&mut cache, &setting, setting.encode(new)?, now)
    }

    /// The device value of `key`, loading the values on first use.
    async fn device_value(&self, key: &str, now: UtcInstant) -> Result<Option<Value>, CoreError> {
        let mut cache = self.cache.lock().await;
        Ok(load_cached(&mut cache, self.device.as_ref(), now)?
            .get(key)
            .cloned())
    }

    /// A copy of the device values, loading them on first use.
    async fn device_values(&self, ctx: &Ctx) -> Result<Map<String, Value>, CoreError> {
        let mut cache = self.cache.lock().await;
        load_cached(&mut cache, self.device.as_ref(), ctx.clock().now()).cloned()
    }
}

fn load_cached<'c>(
    cache: &'c mut Option<Map<String, Value>>,
    device: &dyn DeviceStore,
    now: UtcInstant,
) -> Result<&'c Map<String, Value>, CoreError> {
    if cache.is_none() {
        *cache = Some(device.load(now)?);
    }
    Ok(cache.get_or_insert_default())
}

/// Settings writes, the onboarding's included, are the app's only.
pub(crate) fn ensure_app(ctx: &Ctx) -> Result<(), CoreError> {
    ctx.actor().require_app("settings")
}

/// The value in effect: the stored one when it decodes and validates, else the default.
fn effective(entry: &dyn ErasedSetting, stored: Option<Value>) -> Result<Value, CoreError> {
    if let Some(value) = stored {
        match entry.decode_json(&value) {
            Ok(value) => return Ok(value),
            Err(_) => warn_invalid(entry.key()),
        }
    }
    entry.default_json()
}

/// The key only, never the value (NFR-02).
fn warn_invalid(key: &str) {
    tracing::warn!(key, "stored setting invalid; using default");
}

/// `value_json` parsed; a row whose text is not JSON (the `CHECK` forbids it) reads as `null`, then as invalid.
fn parse_stored(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or(Value::Null)
}

async fn shared_value(ctx: &Ctx, key: &'static str) -> Result<Option<Value>, CoreError> {
    let row = ctx
        .read(|c| Box::pin(async move { stored_row(c, key).await }))
        .await?;
    Ok(row.map(|(text, _)| parse_stored(&text)))
}

/// A `settings` row: `(value_json, updated_at)`.
type StoredRow = (String, UtcInstant);

/// The row of `key`, read on `conn`: the one query every shared read and write goes through.
async fn stored_row(
    conn: &mut SqliteConnection,
    key: &str,
) -> Result<Option<StoredRow>, CoreError> {
    Ok(
        sqlx::query_as("SELECT value_json, updated_at FROM settings WHERE key = ?")
            .bind(key)
            .fetch_optional(conn)
            .await?,
    )
}

async fn shared_values(ctx: &Ctx) -> Result<HashMap<String, Value>, CoreError> {
    let rows: Vec<(String, String)> = ctx
        .read(|c| {
            Box::pin(async move {
                Ok(sqlx::query_as("SELECT key, value_json FROM settings")
                    .fetch_all(c)
                    .await?)
            })
        })
        .await?;
    Ok(rows
        .into_iter()
        .map(|(key, text)| (key, parse_stored(&text)))
        .collect())
}

/// Upserts the row and records the change, sides `{"value": …}`.
async fn write_shared(ctx: &Ctx, key: &'static str, new: &Value) -> Result<(), CoreError> {
    ctx.write(|tx| {
        Box::pin(async move {
            let row = stored_row(tx.conn(), key).await?;
            upsert_shared(tx, key, new, row).await
        })
    })
    .await
}

/// [`write_shared`]'s body, inside an open write transaction; `row` is the key's current row, already read there.
async fn upsert_shared(
    tx: &mut WriteTx<'_>,
    key: &'static str,
    new: &Value,
    row: Option<StoredRow>,
) -> Result<(), CoreError> {
    let entity_id = EntityKey::text(key)?;
    let (now, user) = (tx.now(), tx.actor().user_id);
    let updated_at = row.as_ref().map_or(now, |(_, prev)| tx.touch(*prev));
    sqlx::query(
        "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
         VALUES (?, ?, ?, ?, ?, ?) \
         ON CONFLICT(key) DO UPDATE SET \
         value_json = excluded.value_json, updated_at = excluded.updated_at, \
         updated_by = excluded.updated_by",
    )
    .bind(key)
    .bind(new.to_string())
    .bind(now)
    .bind(updated_at)
    .bind(user)
    .bind(user)
    .execute(tx.conn())
    .await?;
    let change = match row {
        None => Change::create(ENTITY, entity_id, json!({ "value": new })),
        Some((old, _)) => Change::update(
            ENTITY,
            entity_id,
            json!({ "value": parse_stored(&old) }),
            json!({ "value": new }),
        ),
    };
    tx.record(change).await
}

/// The value in effect of a `Shared` setting, read on `conn` (a read transaction's, or [`WriteTx::conn`]), for a
/// service that reads and writes several keys in one transaction.
///
/// # Errors
///
/// A database error.
pub(crate) async fn shared_get_in<T: SettingValue>(
    conn: &mut SqliteConnection,
    setting: Setting<T>,
) -> Result<T, CoreError> {
    let stored = shared_stored_in(conn, &setting).await?;
    setting.decode(&effective(&setting, stored)?)
}

/// [`shared_get_in`] for a caller that must not take the default for a stored value that is not valid.
///
/// # Errors
///
/// `Validation` when the stored value does not decode or is refused by the validator; a database error.
#[cfg(feature = "backup")]
pub(crate) async fn shared_get_valid_in<T: SettingValue>(
    conn: &mut SqliteConnection,
    setting: Setting<T>,
) -> Result<T, CoreError> {
    match shared_stored_in(conn, &setting).await? {
        Some(stored) => setting.decode(&stored),
        None => Ok(setting.default_value()),
    }
}

/// A `settings` row, as it is in the table.
#[cfg(feature = "backup")]
#[derive(sqlx::FromRow)]
pub(crate) struct SettingRow {
    value_json: String,
    created_at: String,
    updated_at: String,
    created_by: String,
    updated_by: String,
}

/// The row of a `Shared` setting whose value is valid; `None` when there is none, the setting then being at its default.
///
/// # Errors
///
/// As [`shared_get_valid_in`].
#[cfg(feature = "backup")]
pub(crate) async fn shared_valid_row_in<T: SettingValue>(
    conn: &mut SqliteConnection,
    setting: Setting<T>,
) -> Result<Option<SettingRow>, CoreError> {
    let row: Option<SettingRow> = sqlx::query_as(
        "SELECT value_json, created_at, updated_at, created_by, updated_by FROM settings WHERE key = ?",
    )
    .bind(setting.key)
    .fetch_optional(conn)
    .await?;
    if let Some(row) = &row {
        setting.decode(&parse_stored(&row.value_json))?;
    }
    Ok(row)
}

/// Makes the row of `key` the given one, or none. No `change_log` row: for a database that is about to replace another.
///
/// # Errors
///
/// A database error.
#[cfg(feature = "backup")]
pub(crate) async fn shared_replace_row_in(
    conn: &mut SqliteConnection,
    key: &'static str,
    row: Option<SettingRow>,
) -> Result<(), CoreError> {
    sqlx::query("DELETE FROM settings WHERE key = ?")
        .bind(key)
        .execute(&mut *conn)
        .await?;
    if let Some(row) = row {
        sqlx::query(
            "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(key)
        .bind(row.value_json)
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .execute(conn)
        .await?;
    }
    Ok(())
}

async fn shared_stored_in<T: SettingValue>(
    conn: &mut SqliteConnection,
    setting: &Setting<T>,
) -> Result<Option<Value>, CoreError> {
    debug_assert_eq!(
        setting.scope,
        Scope::Shared,
        "{} is not shared",
        setting.key
    );
    let row = stored_row(conn, setting.key).await?;
    Ok(row.map(|(text, _)| parse_stored(&text)))
}

/// Writes a `Shared` setting inside an open write transaction, unless `value` is the value already in effect.
/// Returns whether it wrote (and recorded) anything. The caller checks the actor.
///
/// # Errors
///
/// The validator's refusal; a database error.
pub(crate) async fn shared_set_in<T: SettingValue>(
    tx: &mut WriteTx<'_>,
    setting: Setting<T>,
    value: &T,
) -> Result<bool, CoreError> {
    debug_assert_eq!(
        setting.scope,
        Scope::Shared,
        "{} is not shared",
        setting.key
    );
    setting.check(value)?;
    let new = setting.encode(value)?;
    let row = stored_row(tx.conn(), setting.key).await?;
    let stored = row.as_ref().map(|(text, _)| parse_stored(text));
    if effective(&setting, stored)? == new {
        return Ok(false);
    }
    upsert_shared(tx, setting.key, &new, row).await?;
    Ok(true)
}

/// The firm profile, read on `conn`: [`SettingsService::firm_profile_get`] inside a caller's transaction.
///
/// # Errors
///
/// As [`SettingsService::firm_profile_get`].
pub(crate) async fn firm_profile_in(conn: &mut SqliteConnection) -> Result<FirmProfile, CoreError> {
    FirmProfile::from_row(&firm_repo::get(conn).await?.ok_or(FIRM_MISSING)?)
}

/// [`SettingsService::firm_profile_update`]'s body, inside an open write transaction: `Ok(None)` when the patch
/// changes nothing (nothing written). The caller checks the actor.
///
/// # Errors
///
/// As [`SettingsService::firm_profile_update`], without `PermissionDenied`.
pub(crate) async fn firm_profile_apply(
    tx: &mut WriteTx<'_>,
    patch: &FirmProfilePatch,
    expected_updated_at: UtcInstant,
) -> Result<Option<FirmProfile>, CoreError> {
    let mut row = firm_repo::get(tx.conn()).await?.ok_or(FIRM_MISSING)?;
    let before = FirmProfile::from_row(&row)?;
    ensure_version(before.updated_at, expected_updated_at)?;
    let after = before.merged(patch)?;
    if after.same_fields(&before) {
        return Ok(None);
    }
    after.write_to(&mut row);
    row.updated_at = tx.touch(before.updated_at);
    row.updated_by = tx.actor().user_id;
    firm_repo::update(tx.conn(), &row).await?;
    tx.record(Change::update(
        FIRM_ENTITY,
        EntityKey::text(FIRM_ID)?,
        before.change_json(),
        after.change_json(),
    ))
    .await?;
    FirmProfile::from_row(&row).map(Some)
}
