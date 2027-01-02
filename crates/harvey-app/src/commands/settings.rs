//! `settings_get` / `settings_update`: the `Ui` settings of the typed registry (#37, FR-142). Keys and JSON values
//! only, no path crosses IPC; `Internal` keys are refused by the service.
//!
//! The commands belong to the settings window (`capabilities/settings.json`). The main window reads and writes
//! settings of its own (`ui.sidebar_collapsed`, `ui.table_sorts`, `ui.prospects_view`), so it gets the
//! WS3 wrappers `main__settings_get` / `main__settings_update`.

use harvey_core::settings::{Scope, SettingsService, SettingsValues};
use harvey_core::{CoreError, Ctx};
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_specta::Event;

use super::alias::window_alias;
use crate::error::AppError;
use crate::events::{EntityChanged, EntitySource};
use crate::startup::Startup;

/// The `entity` of the event a device-scoped update emits (the `change_log` entity of a shared one).
const ENTITY: &str = "settings";

/// A JSON value from the webview. `serde_json::Value` cannot be exported (its numbers include `i64`), and the
/// service checks the type of each key anyway, so TypeScript sees `unknown`.
#[derive(Debug, serde::Deserialize, specta::Type)]
#[serde(transparent)]
pub struct JsonValue(#[specta(type = specta_typescript::Unknown)] Value);

/// The exposed settings named in `keys` (all of them when `None`), defaults filled.
#[tauri::command]
#[specta::specta]
pub async fn settings_get(
    startup: State<'_, Startup>,
    keys: Option<Vec<String>>,
) -> Result<SettingsValues, AppError> {
    let state = startup.services().await?;
    get(state.settings(), &state.ctx().await?, keys.as_deref())
        .await
        .map_err(Into::into)
}

/// Writes an exposed setting. A device-scoped one is not in `change_log`, so the poller cannot see it: emit
/// `entity_changed` here so every window refreshes.
#[tauri::command]
#[specta::specta]
pub async fn settings_update(
    app: AppHandle,
    startup: State<'_, Startup>,
    key: String,
    value: JsonValue,
) -> Result<(), AppError> {
    let state = startup.services().await?;
    update(
        state.settings(),
        &state.ctx().await?,
        key,
        value.0,
        |event| {
            if event.emit(&app).is_err() {
                tracing::warn!("entity_changed could not be emitted");
            }
        },
    )
    .await
    .map_err(Into::into)
}

window_alias!(
    main,
    async settings_get(startup: State<'_, Startup>, keys: Option<Vec<String>>) -> Result<SettingsValues, AppError>
);

window_alias!(
    main,
    async settings_update(app: AppHandle, startup: State<'_, Startup>, key: String, value: JsonValue) -> Result<(), AppError>
);

async fn get(
    service: &SettingsService,
    ctx: &Ctx,
    keys: Option<&[String]>,
) -> Result<SettingsValues, CoreError> {
    let map = service.get_exposed(ctx, keys).await?;
    // The registry and `SettingsValues` come from one macro call: a mismatch is a registry test failure, so this is
    // a bug in the app, not a storage problem (`Storage` reads as "try again" to the UI).
    serde_json::from_value(Value::Object(map)).map_err(|_| CoreError::Internal)
}

/// The command body, with the event behind `emit` so tests need no Tauri runtime.
async fn update(
    service: &SettingsService,
    ctx: &Ctx,
    key: String,
    value: Value,
    emit: impl FnOnce(EntityChanged),
) -> Result<(), CoreError> {
    let scope = service.update(ctx, &key, value).await?;
    if scope == Scope::Device {
        emit(EntityChanged {
            entity: ENTITY.to_owned(),
            ids: vec![key],
            source: EntitySource::App,
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::sync::Arc;

    use harvey_core::migrate::{self, NoopHooks};
    use harvey_core::settings::{
        ErasedSetting, Exposure, MemoryDeviceStore, REGISTRY, Registry, Scope, Setting,
        SettingsService,
    };
    use harvey_core::{Actor, CoreError, Ctx, Db, SystemClock};
    use harvey_db::{DataDir, DbConfig, LATEST_SCHEMA_VERSION, OpenRole};
    use serde_json::json;
    use tempfile::TempDir;

    use super::{get, update};
    use crate::events::{EntityChanged, EntitySource};

    const fn setting(key: &'static str, scope: Scope, exposure: Exposure) -> Setting<bool> {
        Setting {
            key,
            scope,
            exposure,
            default: || false,
            validate: None,
        }
    }

    static DEVICE_UI: Setting<bool> = setting("test.device_flag", Scope::Device, Exposure::Ui);
    static DEVICE_INTERNAL: Setting<bool> =
        setting("test.device_secret", Scope::Device, Exposure::Internal);
    /// Device-scoped `Ui` and `Internal` keys: the production `REGISTRY` has no device `Ui` key yet, so the event a
    /// device update emits needs its own registry.
    static DEVICE_REGISTRY: Registry =
        Registry::new(&[&DEVICE_UI as &dyn ErasedSetting, &DEVICE_INTERNAL]);

    struct Env {
        _tmp: TempDir,
        ctx: Ctx,
    }

    async fn env() -> Env {
        let tmp = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let db = Db::open(DbConfig::new(
            dir,
            OpenRole::App {
                latest_version: LATEST_SCHEMA_VERSION,
            },
        ))
        .await
        .unwrap();
        migrate::run(&db, &NoopHooks).await.unwrap();
        Env {
            _tmp: tmp,
            ctx: Ctx::new(Arc::new(db), Arc::new(SystemClock), Actor::app()),
        }
    }

    fn production() -> SettingsService {
        SettingsService::new(&REGISTRY, Arc::new(MemoryDeviceStore::new()))
    }

    fn device() -> SettingsService {
        SettingsService::new(&DEVICE_REGISTRY, Arc::new(MemoryDeviceStore::new()))
    }

    fn keys(keys: &[&str]) -> Option<Vec<String>> {
        Some(keys.iter().map(ToString::to_string).collect())
    }

    /// Runs `update` and returns the result with the events it emitted.
    async fn run_update(
        service: &SettingsService,
        ctx: &Ctx,
        key: &str,
        value: serde_json::Value,
    ) -> (Result<(), CoreError>, Vec<EntityChanged>) {
        let events = RefCell::new(Vec::new());
        let result = update(service, ctx, key.to_owned(), value, |e| {
            events.borrow_mut().push(e);
        })
        .await;
        (result, events.into_inner())
    }

    #[tokio::test]
    async fn get_all_fills_the_defaults() {
        let env = env().await;
        let values = get(&production(), &env.ctx, None).await.unwrap();
        assert_eq!(
            serde_json::to_value(values).unwrap(),
            json!({
                "display.reference_only": true,
                "ui.sidebar_collapsed": false,
                "ui.settings_section": "general",
                "ui.table_sorts": {},
                "ui.prospects_view": "table",
                "contacts.person_identity_fields_enabled": false,
                "backup.interval_hours": 4,
                "backup.retention.all_hours": 48,
                "backup.retention.daily_days": 30,
                "backup.retention.monthly_months": 12,
            })
        );
    }

    #[tokio::test]
    async fn get_a_subset() {
        let env = env().await;
        let service = production();
        let values = get(
            &service,
            &env.ctx,
            keys(&["display.reference_only"]).as_deref(),
        )
        .await
        .unwrap();
        assert_eq!(values.display_reference_only, Some(true));
        let none = get(&service, &env.ctx, Some(&[])).await.unwrap();
        assert_eq!(none.display_reference_only, None);
    }

    #[tokio::test]
    async fn get_refuses_an_unknown_and_an_internal_key() {
        let env = env().await;
        let unknown = get(&production(), &env.ctx, keys(&["nope.key"]).as_deref()).await;
        assert!(matches!(
            unknown,
            Err(CoreError::Validation {
                key: "settings.unknown_key",
                ..
            })
        ));
        let internal = get(
            &production(),
            &env.ctx,
            keys(&["ui.window_state"]).as_deref(),
        )
        .await;
        assert_eq!(
            internal.unwrap_err(),
            CoreError::PermissionDenied {
                resource: "settings"
            }
        );
    }

    #[tokio::test]
    async fn a_shared_update_is_stored_and_emits_nothing() {
        let env = env().await;
        let service = production();
        let (result, events) =
            run_update(&service, &env.ctx, "display.reference_only", json!(false)).await;
        assert_eq!(result, Ok(()));
        assert_eq!(events, []);
        let values = get(&service, &env.ctx, None).await.unwrap();
        assert_eq!(values.display_reference_only, Some(false));
    }

    #[tokio::test]
    async fn a_device_update_emits_entity_changed() {
        let env = env().await;
        let service = device();
        let (result, events) =
            run_update(&service, &env.ctx, "test.device_flag", json!(true)).await;
        assert_eq!(result, Ok(()));
        assert_eq!(
            events,
            [EntityChanged {
                entity: "settings".into(),
                ids: vec!["test.device_flag".into()],
                source: EntitySource::App,
            }]
        );
        let map = service.get_exposed(&env.ctx, None).await.unwrap();
        assert_eq!(map["test.device_flag"], json!(true));
    }

    #[tokio::test]
    async fn table_sorts_update_emits_entity_changed_and_reads_back() {
        let env = env().await;
        let service = production();
        let sorts = json!({ "clients": { "column": "name", "direction": "desc" } });
        let (result, events) =
            run_update(&service, &env.ctx, "ui.table_sorts", sorts.clone()).await;
        assert_eq!(result, Ok(()));
        assert_eq!(
            events,
            [EntityChanged {
                entity: "settings".into(),
                ids: vec!["ui.table_sorts".into()],
                source: EntitySource::App,
            }]
        );
        let values = get(&service, &env.ctx, keys(&["ui.table_sorts"]).as_deref())
            .await
            .unwrap();
        assert_eq!(
            serde_json::to_value(values).unwrap(),
            json!({ "ui.table_sorts": sorts })
        );

        let bad = json!({ "Clients": { "column": "name", "direction": "asc" } });
        let (result, events) = run_update(&service, &env.ctx, "ui.table_sorts", bad).await;
        assert_eq!(
            result,
            Err(CoreError::Validation {
                field: "ui.table_sorts",
                key: "settings.invalid_value"
            })
        );
        assert_eq!(events, []);
    }

    #[tokio::test]
    async fn a_refused_update_emits_nothing() {
        let env = env().await;
        let wrong_type = run_update(
            &production(),
            &env.ctx,
            "display.reference_only",
            json!("x"),
        )
        .await;
        assert!(matches!(
            wrong_type,
            (
                Err(CoreError::Validation {
                    key: "settings.invalid_type",
                    ..
                }),
                ref e
            ) if e.is_empty()
        ));
        let internal = run_update(&device(), &env.ctx, "test.device_secret", json!(true)).await;
        assert_eq!(
            internal,
            (
                Err(CoreError::PermissionDenied {
                    resource: "settings"
                }),
                vec![]
            )
        );
        let unknown = run_update(&production(), &env.ctx, "nope.key", json!(1)).await;
        assert!(unknown.0.is_err() && unknown.1.is_empty());
    }
}
