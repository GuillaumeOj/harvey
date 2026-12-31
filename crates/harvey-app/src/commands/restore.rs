//! The restore of a backup (#65, `api-contract.md`), for the settings window. Thin adapters over
//! `harvey_core::backup::restore`. A path never goes in or out: a picked file is a token and a name.

use std::fmt;

use harvey_core::Actor;
use harvey_core::backup::SecretText;
use harvey_core::backup::restore::{RestorePreview, RestoreSource};
use serde::{Deserialize, Deserializer, Serialize};
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};
use tauri_specta::Event;

use crate::error::AppError;
use crate::events::BackupRestoreProgress;
use crate::native_panel::PanelFailed;
use crate::open_panel::{OpenPanel, PlatformOpenPanel};
use crate::settings_window::SETTINGS_WINDOW;
use crate::startup::{AppState, Startup};

/// The file picked in the open panel.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct PickedBackup {
    /// For `backup_restore_prepare`. Valid until the next pick or the end of the app.
    pub token: String,
    /// To show the user what they picked.
    pub file_name: String,
}

/// No file name (NFR-02).
impl fmt::Debug for PickedBackup {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PickedBackup").finish_non_exhaustive()
    }
}

/// The recovery key the user typed or pasted, zeroised and redacted as soon as it arrives.
#[derive(Debug, specta::Type)]
#[specta(transparent, inline)]
pub struct TypedKey(#[specta(type = String)] SecretText);

impl<'de> Deserialize<'de> for TypedKey {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        String::deserialize(deserializer).map(|text| Self(text.into()))
    }
}

/// What `backup_recovery_key_import` did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
pub struct RecoveryKeyImport {
    /// Whether the key is now the one of this Mac's new backups. `false`: stored for older files only.
    pub active: bool,
}

/// Opens the native panel to pick a backup file. `null` when the user closed it.
#[tauri::command]
#[specta::specta]
pub async fn backup_restore_pick_file(
    window: WebviewWindow,
    startup: State<'_, Startup>,
) -> Result<Option<PickedBackup>, AppError> {
    pick_file(startup.services().await?, &PlatformOpenPanel(window)).await
}

/// Decrypts, checks and migrates a private copy of a backup, and says what it holds. The live database is only read.
/// `backup_restore_progress` events tell how far it is.
#[tauri::command]
#[specta::specta]
pub async fn backup_restore_prepare(
    app: AppHandle,
    startup: State<'_, Startup>,
    source: RestoreSource,
) -> Result<RestorePreview, AppError> {
    let state = startup.services().await?;
    let preview = prepare(&app, state, source).await?;
    keep_if_open(&app, state).await?;
    Ok(preview)
}

/// Replaces the content of the live database with the prepared copy. It goes on to its end when the window closes.
#[tauri::command]
#[specta::specta]
pub async fn backup_restore_commit(
    startup: State<'_, Startup>,
    prepared_id: String,
) -> Result<(), AppError> {
    let restore = startup.services().await?.restore();
    Ok(restore.commit(Actor::app(), &prepared_id).await?)
}

/// Stops a running prepare and deletes the prepared copy, if any. It never stops a commit.
#[tauri::command]
#[specta::specta]
pub async fn backup_restore_cancel(startup: State<'_, Startup>) -> Result<(), AppError> {
    let restore = startup.services().await?.restore();
    Ok(restore.cancel(Actor::app()).await?)
}

/// Stores a recovery key, to open the backups made with it.
#[tauri::command]
#[specta::specta]
pub async fn backup_recovery_key_import(
    startup: State<'_, Startup>,
    text: TypedKey,
) -> Result<RecoveryKeyImport, AppError> {
    let state = startup.services().await?;
    refuse_during_maintenance(state).await?;
    let import = state.backup().import_recovery_key(Actor::app(), text.0);
    let active = import.await?.active;
    state.notify_backup_changed();
    Ok(RecoveryKeyImport { active })
}

async fn pick_file(
    state: &AppState,
    panel: &impl OpenPanel,
) -> Result<Option<PickedBackup>, AppError> {
    // Both held while the panel is open: neither a restore nor a panel of the backups beside it.
    let slot = state.restore().begin_pick(Actor::app())?;
    let _open = state
        .panel_slot()
        .take()
        .map_err(|_| AppError::conflict("backup.restore_in_progress"))?;
    refuse_during_maintenance(state).await?;
    let chosen = panel.choose().await.map_err(|PanelFailed| {
        tracing::warn!("the open panel failed");
        AppError::Storage
    })?;
    let Some(path) = chosen else {
        return Ok(None);
    };
    let file_name = path
        .file_name()
        .ok_or(AppError::NotFound)?
        .to_string_lossy()
        .into_owned();
    let token = slot.picked(path);
    Ok(Some(PickedBackup { token, file_name }))
}

async fn prepare<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    source: RestoreSource,
) -> Result<RestorePreview, AppError> {
    let app = app.clone();
    let progress = move |progress| {
        let event = BackupRestoreProgress(progress);
        if event.emit_to(&app, SETTINGS_WINDOW).is_err() {
            tracing::warn!("backup_restore_progress could not be emitted");
        }
    };
    let prepared = state.restore().prepare(Actor::app(), source, progress);
    Ok(prepared.await?)
}

/// A prepare that was asked for just before the window closed starts after the cancel of
/// [`on_settings_closed`](crate::restore::on_settings_closed): nobody would delete its copy before it expires.
async fn keep_if_open<R: Runtime>(app: &AppHandle<R>, state: &AppState) -> Result<(), AppError> {
    if app.get_webview_window(SETTINGS_WINDOW).is_some() {
        return Ok(());
    }
    state.restore().cancel(Actor::app()).await?;
    Err(AppError::conflict("backup.restore_cancelled"))
}

/// For the commands that do not use the database. Another problem with it is not theirs.
pub(super) async fn refuse_during_maintenance(state: &AppState) -> Result<(), AppError> {
    match state.db().in_maintenance().await {
        Ok(true) => Err(AppError::Maintenance),
        _ => Ok(()),
    }
}

#[cfg(test)]
#[path = "restore_tests.rs"]
mod tests;
