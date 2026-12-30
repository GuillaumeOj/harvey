//! The full export (#67), for the settings window. The destination is picked natively and never crosses IPC.

use harvey_core::backup::export::ExportFormat;
use tauri::{AppHandle, State};
use tauri_specta::Event;

use crate::error::AppError;
use crate::events::ExportProgress;
use crate::export::{ExportOutcome, Exporter, Session};
use crate::settings_window::SETTINGS_WINDOW;
use crate::startup::Startup;

/// Exports every table. `confirm: false` opens the native panel; `confirm: true` exports to the destination that the
/// last call kept when it answered `needs_confirmation`.
#[tauri::command]
#[specta::specta]
pub async fn export_all(
    app: AppHandle,
    startup: State<'_, Startup>,
    exporter: State<'_, Exporter>,
    format: ExportFormat,
    confirm: bool,
) -> Result<ExportOutcome, AppError> {
    let state = startup.services().await?;
    let session = Session {
        ctx: state.ctx().await?,
        db: state.managed_db(),
        app_version: &app.package_info().version.to_string(),
    };
    let emit = |progress: ExportProgress| {
        if progress.emit_to(&app, SETTINGS_WINDOW).is_err() {
            tracing::warn!("export_progress could not be emitted");
        }
    };
    exporter.export(session, format, confirm, emit).await
}

/// Selects the last export of this session in the Finder.
#[tauri::command]
#[specta::specta]
pub async fn export_reveal(exporter: State<'_, Exporter>) -> Result<(), AppError> {
    exporter.reveal().await
}
