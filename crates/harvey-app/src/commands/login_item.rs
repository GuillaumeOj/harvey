//! The Démarrage section's commands (#47), settings window only. Thin adapters over [`LoginItems`], which runs every
//! system call off the main thread.

use tauri::State;

use crate::error::AppError;
use crate::login_item::{LoginItemStatus, LoginItems};

/// Whether Harvey opens at login. `requires_approval` and `unavailable` are statuses, not errors.
#[tauri::command]
#[specta::specta]
pub async fn login_item_status(items: State<'_, LoginItems>) -> Result<LoginItemStatus, AppError> {
    items.status().await
}

/// Turns opening at login on or off, then returns the status read afterwards.
#[tauri::command]
#[specta::specta]
pub async fn login_item_set(
    items: State<'_, LoginItems>,
    enabled: bool,
) -> Result<LoginItemStatus, AppError> {
    items.set(enabled).await
}

/// Opens System Settings › Général › Ouverture, where the user approves the login item.
#[tauri::command]
#[specta::specta]
pub async fn login_item_open_settings(items: State<'_, LoginItems>) -> Result<(), AppError> {
    items.open_settings().await
}
