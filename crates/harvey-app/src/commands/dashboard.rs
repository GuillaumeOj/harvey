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
    let service = DashboardService::new(startup.services().await?.ctx());
    let started = Instant::now();
    let dashboard = service.get(service.today()).await?;
    tracing::debug!(
        elapsed_ms = started.elapsed().as_millis(),
        failed = dashboard.failed.len(),
        "dashboard_get"
    );
    Ok(dashboard)
}
