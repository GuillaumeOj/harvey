//! The settings window's own commands (#42): open it, the À propos facts, the maintenance state.

use harvey_core::onboarding::FileVaultStatus;
use harvey_core::settings::SettingsSection;
use harvey_core::{CoreError, Ctx};
use harvey_db::{DbError, ManagedDb};
use serde::Serialize;
use tauri::{AppHandle, State};

use super::BuildChannel;
use crate::error::AppError;
use crate::events::MaintenanceState;
use crate::settings_window::{self, TauriWindows};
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

/// Whether a migration or a restore holds the database.
#[tauri::command]
#[specta::specta]
pub async fn maintenance_status(startup: State<'_, Startup>) -> Result<MaintenanceState, AppError> {
    let state = startup.services().await?;
    maintenance_state(state.db().managed()).await
}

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

/// With `check`, which reopens the pools that a restore closed: `status` alone could not tell until another command did.
async fn maintenance_state(db: &ManagedDb) -> Result<MaintenanceState, AppError> {
    match db.check().await {
        Ok(_) => Ok(MaintenanceState { active: false }),
        Err(DbError::Maintenance) => Ok(MaintenanceState { active: true }),
        Err(e) => Err(AppError::from_startup(&e)),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use harvey_core::migrate::{self, NoopHooks};
    use harvey_core::{Actor, Db, SystemClock};
    use harvey_db::{DataDir, DbConfig, LATEST_SCHEMA_VERSION, OpenRole};
    use serde_json::json;
    use tempfile::TempDir;

    use super::*;
    use crate::test_support::restore_guard;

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
        let managed = ManagedDb::open(config(&env.dir)).await.unwrap();
        assert_eq!(
            maintenance_state(&managed).await,
            Ok(MaintenanceState { active: false })
        );
    }

    #[tokio::test]
    async fn maintenance_is_active_while_the_lock_is_held() {
        let env = env().await;
        let managed = ManagedDb::open(config(&env.dir)).await.unwrap();
        let guard = restore_guard(env.ctx.db()).await;
        assert_eq!(
            maintenance_state(&managed).await,
            Ok(MaintenanceState { active: true })
        );
        guard.finish().await.unwrap();
        assert_eq!(
            maintenance_state(&managed).await,
            Ok(MaintenanceState { active: false })
        );
    }

    #[tokio::test]
    async fn a_closed_database_is_reopened_and_a_missing_one_is_an_error() {
        let env = env().await;
        let managed = ManagedDb::open(config(&env.dir)).await.unwrap();
        // As a restore leaves it.
        managed.close().await;
        assert_eq!(
            maintenance_state(&managed).await,
            Ok(MaintenanceState { active: false })
        );
        managed.close().await;
        env.ctx.db().close().await;
        std::fs::remove_dir_all(env.dir.dir()).unwrap();
        std::fs::write(env.dir.dir(), "x").unwrap();
        assert!(maintenance_state(&managed).await.is_err());
    }
}
