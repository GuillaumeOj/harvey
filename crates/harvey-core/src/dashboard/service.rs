//! `DashboardService`: every section on one snapshot, a failing section isolated.

use super::{
    BackupSection, Dashboard, DashboardCards, DashboardQuery, DashboardRepo, DashboardSection,
    SqlDashboardRepo,
};
use crate::{CoreError, Ctx, LocalDate};

/// The dashboard service, over a repository (the SQL one by default, a fake in tests).
#[derive(Debug, Clone)]
pub struct DashboardService<R = SqlDashboardRepo> {
    ctx: Ctx,
    repo: R,
}

impl DashboardService {
    /// The service over the SQL repository.
    #[must_use]
    pub fn new(ctx: Ctx) -> Self {
        Self::with_repo(ctx, SqlDashboardRepo)
    }
}

impl<R: DashboardRepo> DashboardService<R> {
    /// The service over another repository, for tests.
    #[must_use]
    pub fn with_repo(ctx: Ctx, repo: R) -> Self {
        Self { ctx, repo }
    }

    /// Today in the clock's time zone (the system's for `SystemClock`).
    #[must_use]
    pub fn today(&self) -> LocalDate {
        self.ctx.clock().today()
    }

    /// Every section for `today`, read in one transaction. `backup` comes from the caller, which has the device's facts;
    /// an error there is that of its section.
    ///
    /// # Errors
    ///
    /// `Storage`, `Maintenance` or `SchemaMismatch` from any section, or a database error. Any other section error
    /// leaves that section `None` and lists it in [`Dashboard::failed`].
    pub async fn get(
        &self,
        today: LocalDate,
        backup: Result<Option<BackupSection>, CoreError>,
    ) -> Result<Dashboard, CoreError> {
        let query = DashboardQuery {
            today,
            now: self.ctx.clock().now(),
        };
        let repo = &self.repo;
        let backup = &backup;
        self.ctx
            .read(|conn| {
                Box::pin(async move {
                    // The closure may run again on a busy database: `failed` starts empty each attempt.
                    let mut failed = Vec::new();
                    let welcome = run_section(
                        DashboardSection::Welcome,
                        repo.welcome(conn, query).await,
                        &mut failed,
                    )?;
                    let backup =
                        run_section(DashboardSection::Backup, backup.clone(), &mut failed)?;
                    let prospects_by_status = run_section(
                        DashboardSection::ProspectsByStatus,
                        repo.prospects_by_status(conn, query).await.map(Some),
                        &mut failed,
                    )?;
                    Ok(Dashboard {
                        today,
                        cards: DashboardCards {
                            welcome,
                            backup,
                            prospects_by_status,
                        },
                        failed,
                    })
                })
            })
            .await
    }
}

/// The outcome of one section: its value, or `None` with `section` pushed to `failed` (and a warning) when it
/// failed non-fatally. `Storage`, `Maintenance` and `SchemaMismatch` are returned, they fail the whole call.
pub(super) fn run_section<T>(
    section: DashboardSection,
    result: Result<Option<T>, CoreError>,
    failed: &mut Vec<DashboardSection>,
) -> Result<Option<T>, CoreError> {
    match result {
        Ok(value) => Ok(value),
        Err(e @ (CoreError::Storage | CoreError::Maintenance | CoreError::SchemaMismatch)) => {
            Err(e)
        }
        Err(e) => {
            // Section and kind only: a later error may carry data in its Display.
            tracing::warn!(
                section = section.as_str(),
                kind = kind(&e),
                "dashboard section failed"
            );
            failed.push(section);
            Ok(None)
        }
    }
}

/// The variant name of `error`, for logs.
pub(super) const fn kind(error: &CoreError) -> &'static str {
    match error {
        CoreError::NotFound { .. } => "not_found",
        CoreError::Validation { .. } => "validation",
        CoreError::Conflict { .. } => "conflict",
        CoreError::PermissionDenied { .. } => "permission_denied",
        CoreError::CalendarUnavailable => "calendar_unavailable",
        CoreError::Maintenance => "maintenance",
        CoreError::SchemaMismatch => "schema_mismatch",
        CoreError::Storage => "storage",
        CoreError::Internal => "internal",
    }
}
