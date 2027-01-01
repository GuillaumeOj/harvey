//! The settings window's own commands (#42): open and close it, the À propos facts, the maintenance state.

use harvey_core::onboarding::FileVaultStatus;
use harvey_core::settings::SettingsSection;
use harvey_core::{CoreError, Ctx};
use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State};

use super::BuildChannel;
use super::alias::window_alias;
use crate::error::AppError;
use crate::events::MaintenanceState;
use crate::settings_window::{self, SETTINGS_WINDOW, TauriWindows};
use crate::startup::Startup;

/// What the À propos section shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct AboutInfo {
    /// The package version, e.g. `0.1.0`.
    pub version: String,
    pub build_channel: BuildChannel,
    /// `PRAGMA user_version` of the open database.
    pub schema_version: u32,
    /// Whether FileVault protects the disk (#46).
    pub filevault: FileVaultStatus,
}

impl AboutInfo {
    pub fn new(
        version: String,
        identifier: &str,
        schema_version: u32,
        filevault: FileVaultStatus,
    ) -> Self {
        Self {
            version,
            build_channel: BuildChannel::from_identifier(identifier),
            schema_version,
            filevault,
        }
    }
}

/// Opens the settings window, or brings it to the front (single instance), at `section` when given (the onboarding's
/// done step and reminder). The menu item calls the same function with none.
#[tauri::command]
#[specta::specta]
pub async fn settings_window_open(
    app: AppHandle,
    section: Option<SettingsSection>,
) -> Result<(), AppError> {
    settings_window::open(&TauriWindows::new(app), section).await
}

/// Destroys the settings window, for the page that holds its close while it has unsaved changes (#72): no close
/// request is made again. No other window can be named, and one that is gone already is a success. Granted to the
/// settings window only.
#[tauri::command]
#[specta::specta]
pub async fn settings_window_close(app: AppHandle) -> Result<(), AppError> {
    close(&app)
}

fn close<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    let Some(window) = app.get_webview_window(SETTINGS_WINDOW) else {
        return Ok(());
    };
    window.destroy().map_err(|e| {
        tracing::error!(error = %e, "the settings window could not be closed");
        AppError::Internal
    })
}

/// Version, build channel, schema version and FileVault status. Waits for startup like the other service commands.
#[tauri::command]
#[specta::specta]
pub async fn settings_about(
    app: AppHandle,
    startup: State<'_, Startup>,
) -> Result<AboutInfo, AppError> {
    let state = startup.services().await?;
    let schema_version = schema_version(&state.ctx().await?).await?;
    Ok(AboutInfo::new(
        app.package_info().version.to_string(),
        &app.config().identifier,
        schema_version,
        state.filevault().status().await,
    ))
}

/// Whether a migration or a restore holds the database, and whether only a restart of Harvey can end it.
#[tauri::command]
#[specta::specta]
pub async fn maintenance_status(startup: State<'_, Startup>) -> Result<MaintenanceState, AppError> {
    startup.services().await?.db().maintenance_state().await
}

window_alias!(
    main,
    async maintenance_status(startup: State<'_, Startup>) -> Result<MaintenanceState, AppError>
);

/// `PRAGMA user_version` of the open database.
async fn schema_version(ctx: &Ctx) -> Result<u32, CoreError> {
    ctx.read(|conn| {
        Box::pin(async move {
            let version: i64 = sqlx::query_scalar("PRAGMA user_version")
                .fetch_one(conn)
                .await
                .map_err(|_| CoreError::Storage)?;
            u32::try_from(version).map_err(|_| CoreError::Internal)
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use harvey_core::migrate::{self, NoopHooks};
    use harvey_core::{Actor, Db, SystemClock};
    use harvey_db::{DataDir, DbConfig, LATEST_SCHEMA_VERSION, ManagedDb, OpenRole};
    use serde_json::json;
    use tauri::test::mock_app;
    use tempfile::TempDir;

    use super::*;
    use crate::app_db::AppDb;
    use crate::test_support::{open_window, restore_guard};

    struct Env {
        _tmp: TempDir,
        dir: DataDir,
        ctx: Ctx,
    }

    fn config(dir: &DataDir) -> DbConfig {
        DbConfig::new(
            dir.clone(),
            OpenRole::App {
                latest_version: LATEST_SCHEMA_VERSION,
            },
        )
    }

    async fn env() -> Env {
        let tmp = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let db = Db::open(config(&dir)).await.unwrap();
        migrate::run(&db, &NoopHooks).await.unwrap();
        Env {
            _tmp: tmp,
            ctx: Ctx::new(Arc::new(db), Arc::new(SystemClock), Actor::app()),
            dir,
        }
    }

    async fn app_db(dir: &DataDir) -> AppDb {
        let managed = ManagedDb::open(config(dir)).await.unwrap();
        AppDb::new(managed, Arc::new(SystemClock))
    }

    #[test]
    fn about_info_serializes_the_contract() {
        let info = AboutInfo::new(
            "0.1.0".into(),
            "com.harvey.dev",
            12,
            FileVaultStatus::Inactive,
        );
        assert_eq!(
            serde_json::to_value(info).unwrap(),
            json!({
                "version": "0.1.0",
                "build_channel": "dev",
                "schema_version": 12,
                "filevault": "inactive",
            })
        );
        let release = AboutInfo::new("1.0.0".into(), "com.harvey", 3, FileVaultStatus::Active);
        assert_eq!(release.build_channel, BuildChannel::Release);
    }

    #[tokio::test]
    async fn the_schema_version_is_the_pragma_of_the_open_database() {
        let env = env().await;
        assert_eq!(
            schema_version(&env.ctx).await.unwrap(),
            LATEST_SCHEMA_VERSION
        );
    }

    #[tokio::test]
    async fn maintenance_is_inactive_when_idle() {
        let env = env().await;
        let db = app_db(&env.dir).await;
        assert_eq!(db.in_maintenance().await, Ok(false));
    }

    #[tokio::test]
    async fn maintenance_is_active_while_the_lock_is_held() {
        let env = env().await;
        let db = app_db(&env.dir).await;
        let guard = restore_guard(env.ctx.db()).await;
        assert_eq!(db.in_maintenance().await, Ok(true));
        guard.finish().await.unwrap();
        assert_eq!(db.in_maintenance().await, Ok(false));
    }

    #[tokio::test]
    async fn a_closed_database_is_reopened_and_a_missing_one_is_an_error() {
        let env = env().await;
        let db = app_db(&env.dir).await;
        // As a restore leaves it.
        db.managed().close().await;
        assert_eq!(db.in_maintenance().await, Ok(false));
        db.managed().close().await;
        env.ctx.db().close().await;
        std::fs::remove_dir_all(env.dir.dir()).unwrap();
        std::fs::write(env.dir.dir(), "x").unwrap();
        assert!(db.in_maintenance().await.is_err());
    }

    #[test]
    fn closing_the_settings_window_leaves_the_other_windows() {
        let app = mock_app();
        let _main = open_window(&app, crate::MAIN_WINDOW);
        // Gone already: a success.
        assert_eq!(close(app.handle()), Ok(()));
        let _settings = open_window(&app, SETTINGS_WINDOW);
        assert_eq!(close(app.handle()), Ok(()));
        assert!(app.get_webview_window(crate::MAIN_WINDOW).is_some());
    }
}
