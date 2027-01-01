//! `dashboard_get` (#45): a thin adapter over `harvey_core::dashboard::DashboardService`. The sections, their
//! isolation and the one-transaction snapshot live there. Logs: duration and failed-section count, no values.

use std::time::Instant;

use harvey_core::dashboard::{Dashboard, DashboardService};
use tauri::State;

use crate::error::AppError;
use crate::startup::Startup;

/// The dashboard for today in the system time zone: one optional section per card, and the sections that failed.
#[tauri::command]
#[specta::specta]
pub async fn dashboard_get(startup: State<'_, Startup>) -> Result<Dashboard, AppError> {
    let state = startup.services().await?;
    let ctx = state.ctx().await?;
    let started = Instant::now();
    let backup = state.backup_runner().dashboard_section(&ctx).await;
    let service = DashboardService::new(ctx);
    let result = service.get(service.today(), backup.map(Some)).await;
    // Logged on failure too, so a slow `Storage` error can be measured.
    tracing::debug!(
        elapsed_ms = started.elapsed().as_millis(),
        ok = result.is_ok(),
        failed = result.as_ref().map_or(0, |d| d.failed.len()),
        "dashboard_get"
    );
    Ok(result?)
}
