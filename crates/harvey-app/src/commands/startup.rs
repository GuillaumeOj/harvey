//! `app_ready`: the startup result, for the UI's startup gate.

use tauri::State;

use crate::error::AppError;
use crate::startup::Startup;

/// Waits for startup to finish. `Ok` once the database is open, migrated and the change feed runs; otherwise the
/// error that stopped startup. Idempotent: every call returns the same result.
#[tauri::command]
#[specta::specta]
pub async fn app_ready(startup: State<'_, Startup>) -> Result<(), AppError> {
    startup.services().await.map(|_| ())
}
