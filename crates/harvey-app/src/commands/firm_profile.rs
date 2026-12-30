//! `firm_profile_get` / `firm_profile_update`: the firm's identity (#43). Thin adapters over
//! `harvey_core::settings::SettingsService`: the rules live there, a `CoreError` reaches the UI as the same
//! `AppError`. Nothing about the firm is logged here.
//!
//! The commands belong to the settings window (`capabilities/settings.json`).

use harvey_core::UtcInstant;
use harvey_core::settings::{FirmProfile, FirmProfilePatch};
use tauri::State;

use crate::error::AppError;
use crate::startup::Startup;

/// The firm profile.
#[tauri::command]
#[specta::specta]
pub async fn firm_profile_get(startup: State<'_, Startup>) -> Result<FirmProfile, AppError> {
    let state = startup.services().await?;
    Ok(state
        .settings()
        .firm_profile_get(&state.ctx().await?)
        .await?)
}

/// Applies `patch` if `expected_updated_at` is the stored version; returns the profile.
#[tauri::command]
#[specta::specta]
pub async fn firm_profile_update(
    startup: State<'_, Startup>,
    patch: FirmProfilePatch,
    expected_updated_at: UtcInstant,
) -> Result<FirmProfile, AppError> {
    let state = startup.services().await?;
    Ok(state
        .settings()
        .firm_profile_update(&state.ctx().await?, &patch, expected_updated_at)
        .await?)
}
