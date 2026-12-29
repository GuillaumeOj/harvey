//! The backups to the folder that the user chose (#63): choose it, back up now, status and list. Thin adapters over
//! [`BackupRunner`], in the settings window.
//!
//! No path crosses IPC: the panel's answer goes straight to the runner, and a screen gets the folder's own name only.

use harvey_core::Actor;
use harvey_core::backup::{BackupFile, BackupOutcome, BackupRunner, BackupStatus};
use serde::Serialize;
use tauri::{State, WebviewWindow};

use super::backup::PanelSlot;
use crate::error::AppError;
use crate::folder_panel::{FolderPanel, NativeFolderPanel};
use crate::startup::Startup;

/// What `backup_pick_folder` did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BackupFolderChoice {
    /// The folder is the backup folder now. Nothing is written there yet.
    Chosen,
    /// The panel was closed: the previous folder stays.
    Cancelled,
}

/// The state of the backups: the folder, the last attempt, the next one. It answers within a few seconds, even when the
/// folder does not.
#[tauri::command]
#[specta::specta]
pub async fn backup_status(startup: State<'_, Startup>) -> Result<BackupStatus, AppError> {
    let state = startup.services().await?;
    Ok(state.backup_runner().status(&state.ctx()).await?)
}

/// Makes a backup, even if nothing changed, and returns how it ended. It goes on if the window closes.
#[tauri::command]
#[specta::specta]
pub async fn backup_now(startup: State<'_, Startup>) -> Result<BackupOutcome, AppError> {
    let state = startup.services().await?;
    Ok(state.backup_runner().back_up_now(&state.ctx()).await?)
}

/// The backups in the folder, newest first.
#[tauri::command]
#[specta::specta]
pub async fn backup_list(startup: State<'_, Startup>) -> Result<Vec<BackupFile>, AppError> {
    let state = startup.services().await?;
    Ok(state.backup_runner().list(Actor::app()).await?)
}

/// Lets the user choose the backup folder in the native panel. A refused folder keeps the previous one.
#[tauri::command]
#[specta::specta]
pub async fn backup_pick_folder(
    window: WebviewWindow,
    startup: State<'_, Startup>,
) -> Result<BackupFolderChoice, AppError> {
    let state = startup.services().await?;
    pick(
        state.backup_runner(),
        state.panel_slot(),
        &NativeFolderPanel(window),
    )
    .await
}

async fn pick(
    runner: &BackupRunner,
    slot: &PanelSlot,
    panel: &impl FolderPanel,
) -> Result<BackupFolderChoice, AppError> {
    let open = slot.take()?;
    let start = runner.panel_folder(Actor::app()).await?;
    let chosen = panel.choose(start).await.map_err(|_| {
        tracing::warn!("the folder panel failed");
        AppError::Storage
    })?;
    // The panel is closed. A folder that does not answer must not keep the others from opening.
    drop(open);
    let Some(folder) = chosen else {
        return Ok(BackupFolderChoice::Cancelled);
    };
    runner.choose_folder(Actor::app(), folder).await?;
    Ok(BackupFolderChoice::Chosen)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};

    use harvey_core::backup::{BackupFolderState, FakePlatform};
    use serde_json::json;
    use tauri::test::{MockRuntime, mock_app};
    use tauri::{App, Manager};

    use super::super::test_logs::CapturedLogs;
    use super::*;
    use crate::save_panel::PanelFailed;
    use crate::startup::testing::{boot_in, data_dir, fake_platform};
    use crate::startup::{AppState, Platform, take_app_lock};

    /// Answers with `answer`, and notes where it was asked to open.
    struct FakePanel {
        answer: Result<Option<PathBuf>, PanelFailed>,
        opened_in: Mutex<Vec<Option<PathBuf>>>,
    }

    impl FakePanel {
        fn new(answer: Result<Option<PathBuf>, PanelFailed>) -> Self {
            Self {
                answer,
                opened_in: Mutex::default(),
            }
        }

        fn choosing(folder: &Path) -> Self {
            Self::new(Ok(Some(folder.to_owned())))
        }

        fn opened_in(&self) -> Vec<Option<PathBuf>> {
            self.opened_in.lock().unwrap().clone()
        }
    }

    impl FolderPanel for FakePanel {
        async fn choose(&self, start: Option<PathBuf>) -> Result<Option<PathBuf>, PanelFailed> {
            self.opened_in.lock().unwrap().push(start);
            self.answer.clone()
        }
    }

    /// A started app, so that the commands are called as they are.
    struct Fixture {
        app: App<MockRuntime>,
        platform: Arc<FakePlatform>,
        /// Last: the database closes before its directory goes.
        root: tempfile::TempDir,
    }

    impl Fixture {
        async fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let platform = Arc::new(FakePlatform::new());
            let parts = Platform {
                folders: Arc::clone(&platform) as _,
                ..fake_platform()
            };
            let startup = Startup::pending(take_app_lock(&data_dir(root.path())).unwrap());
            startup.finish(boot_in(root.path(), parts, |_| {}, |_| {}).await);
            let app = mock_app();
            app.manage(startup);
            Self {
                app,
                platform,
                root,
            }
        }

        fn startup(&self) -> State<'_, Startup> {
            self.app.state()
        }

        fn folder(&self, name: &str) -> PathBuf {
            let folder = self.root.path().join(name);
            fs::create_dir_all(&folder).unwrap();
            folder
        }

        async fn pick(&self, panel: &FakePanel) -> Result<BackupFolderChoice, AppError> {
            let startup = self.app.state::<Startup>();
            let state: &AppState = startup.services().await.unwrap();
            pick(state.backup_runner(), state.panel_slot(), panel).await
        }

        async fn status(&self) -> BackupStatus {
            backup_status(self.startup()).await.unwrap()
        }
    }

    const CHOSEN: Result<BackupFolderChoice, AppError> = Ok(BackupFolderChoice::Chosen);

    fn refused(key: &'static str) -> AppError {
        AppError::validation("folder", key)
    }

    #[tokio::test]
    async fn choose_back_up_and_list() {
        let fx = Fixture::new().await;
        let status = fx.status().await;
        assert_eq!(status.folder_state, BackupFolderState::NotSet);
        assert_eq!(status.next_scheduled_at, None);
        assert_eq!(backup_list(fx.startup()).await.unwrap(), []);
        assert_eq!(
            backup_now(fx.startup()).await.unwrap_err(),
            refused("backup.folder_not_set")
        );

        let folder = fx.folder("Sauvegardes");
        assert_eq!(fx.pick(&FakePanel::choosing(&folder)).await, CHOSEN);
        assert_eq!(backup_now(fx.startup()).await, Ok(BackupOutcome::Ok));
        let files = backup_list(fx.startup()).await.unwrap();
        assert_eq!(files.len(), 1);
        assert!(files[0].verified);

        // What a screen gets: the folder's own name, and no path.
        let status = serde_json::to_value(fx.status().await).unwrap();
        assert_eq!(
            status["folder"],
            json!({ "name": "Sauvegardes", "kind": "local" })
        );
        assert_eq!(status["last_attempt"]["outcome"], json!({ "kind": "ok" }));
        let sent = format!("{status}{}", serde_json::to_value(&files).unwrap());
        assert!(!sent.contains(fx.root.path().to_str().unwrap()), "{sent}");

        fs::remove_dir_all(&folder).unwrap();
        assert_eq!(
            backup_list(fx.startup()).await.unwrap_err(),
            refused("backup.folder_unreachable")
        );
    }

    #[tokio::test]
    async fn the_panel_opens_in_the_current_or_the_suggested_folder() {
        let fx = Fixture::new().await;
        let folder = fx.folder("backups");
        let panel = FakePanel::choosing(&folder);
        fx.pick(&panel).await.unwrap();
        fx.pick(&panel).await.unwrap();
        fs::remove_dir(&folder).unwrap();
        let icloud = fx.folder("iCloud");
        fx.platform.set_icloud_drive(&icloud);
        fx.pick(&panel).await.unwrap_err();
        assert_eq!(panel.opened_in(), [None, Some(folder), Some(icloud)]);
    }

    #[tokio::test]
    async fn a_closed_failed_or_refused_choice_keeps_the_folder() {
        let fx = Fixture::new().await;
        fx.pick(&FakePanel::choosing(&fx.folder("backups")))
            .await
            .unwrap();
        let before = fx.status().await;
        let harvey = data_dir(fx.root.path());
        for (panel, want) in [
            (FakePanel::new(Ok(None)), Ok(BackupFolderChoice::Cancelled)),
            (FakePanel::new(Err(PanelFailed)), Err(AppError::Storage)),
            (
                FakePanel::choosing(harvey.dir()),
                Err(refused("backup.folder_in_container")),
            ),
            (
                FakePanel::choosing(&fx.folder(".Trash/backups")),
                Err(refused("backup.folder_in_trash")),
            ),
            (
                FakePanel::choosing(&fx.root.path().join("missing")),
                Err(refused("backup.folder_not_writable")),
            ),
        ] {
            assert_eq!(fx.pick(&panel).await, want);
            assert_eq!(fx.status().await.folder, before.folder);
        }
    }

    #[tokio::test]
    async fn one_native_panel_at_a_time() {
        let fx = Fixture::new().await;
        let panel = FakePanel::new(Ok(None));
        {
            // The save panel of the recovery key.
            let startup = fx.startup();
            let state = startup.services().await.unwrap();
            let _open = state.panel_slot().take().unwrap();
            assert_eq!(
                fx.pick(&panel).await.unwrap_err(),
                AppError::conflict("backup.save_panel_open")
            );
            assert!(panel.opened_in().is_empty());
        }
        for answer in [Ok(None), Err(PanelFailed)] {
            let _ = fx.pick(&FakePanel::new(answer)).await;
        }
        assert_eq!(fx.pick(&panel).await, Ok(BackupFolderChoice::Cancelled));
    }

    #[tokio::test]
    async fn no_path_in_logs_or_errors() {
        let fx = Fixture::new().await;
        let logs = CapturedLogs::start();
        let mut errors = String::new();
        for panel in [
            FakePanel::new(Err(PanelFailed)),
            FakePanel::choosing(&fx.root.path().join("secret-missing")),
        ] {
            let error = fx.pick(&panel).await.unwrap_err();
            errors.push_str(&format!("{error} {error:?}"));
        }
        let folder = fx.folder("secret-folder");
        fx.pick(&FakePanel::choosing(&folder)).await.unwrap();
        assert_eq!(backup_now(fx.startup()).await, Ok(BackupOutcome::Ok));
        let logs = logs.finish();
        assert!(logs.contains("the folder panel failed"), "{logs}");
        assert!(logs.contains("backup attempt finished"), "{logs}");
        for secret in ["secret-", ".harvey-backup"] {
            assert!(!logs.contains(secret), "in the logs: {logs}");
            assert!(!errors.contains(secret), "in an error: {errors}");
        }
    }

    #[test]
    fn the_answer_serializes_as_the_contract_says() {
        assert_eq!(
            json!([BackupFolderChoice::Chosen, BackupFolderChoice::Cancelled]),
            json!([{ "kind": "chosen" }, { "kind": "cancelled" }])
        );
    }
}
