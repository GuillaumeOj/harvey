//! The Tableau de bord (SPEC §3.13, #45): `dashboard_get` builds every card's data in one read transaction.
//!
//! - [`DashboardService`]: `today()` (the system-time-zone date) and `get(today)`, all sections on one snapshot.
//! - [`DashboardRepo`]: one method per section, given the open transaction's connection. [`SqlDashboardRepo`] is the
//!   real one; tests write a fake that ignores the connection.
//! - [`Dashboard`] / [`DashboardCards`] / [`DashboardSection`]: the payload, one `Option` field and one section
//!   variant per card. A section whose query fails (other than `Storage` / `Maintenance` / `SchemaMismatch`, which
//!   fail the whole call) is `None` and listed in [`Dashboard::failed`].
//!
//! # Adding a card
//!
//! 1. Add `pub <name>: Option<YourSection>` to [`DashboardCards`] and a [`DashboardSection`] variant with the same
//!    name (field = variant = UI card id).
//! 2. Add one method to [`DashboardRepo`] and its SQL implementation: one bounded query, indexed unless a scan is
//!    measured to be cheap. An `Option` only if the card can have nothing to show (`None`); an empty list is its empty
//!    state.
//! 3. Add one `run_section` call to `DashboardService::get`, and a fake-repo test.
//! 4. Regenerate `ui/src/bindings.ts` and register the UI card.
//!
//! The backup section is not a query: its facts are not in the database, so the caller passes them to `get`.
//!
//! The cards belong to their own issues (agenda #107, timers and invoices #123, backup #66, MCP
//! approvals #127); #45 owns the framework and `welcome`, #59 `prospects_by_status`, #74 `recent_matters`. Logs carry section names and
//! error kinds only, never values. The list of reserved names and the UI side are in
//! `.orchestrator/features/dashboard-shell-card-framework-and-dashb/api-contract.md`.

mod repo;
mod service;
mod types;

pub use repo::{DashboardQuery, DashboardRepo, SqlDashboardRepo};
pub use service::DashboardService;
pub use types::{
    BackupSection, Dashboard, DashboardBackupAlert, DashboardCards, DashboardSection,
    ProspectStatusCount, ProspectsByStatus, RecentMatters, Welcome,
};

#[cfg(test)]
mod tests;
