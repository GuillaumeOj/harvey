//! The reads behind the dashboard sections.

use std::future::Future;

use harvey_db::repos::client;
use sqlx::SqliteConnection;

use super::{ProspectStatusCount, ProspectsByStatus, RecentMatters, Welcome};
use crate::matters::{DisplayPrivacy, quick_matters};
use crate::reference::RefSemantic;
use crate::{CoreError, LocalDate, UtcInstant};

/// The lines of the « Dossiers récents » card.
const RECENT_MATTERS: u32 = 8;

/// What every section query may need: the day the caller asked for and the instant `get` started. The two are not
/// one clock reading (`today` comes from the caller), so near local midnight they can name different days.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DashboardQuery {
    /// Today in the system time zone.
    pub today: LocalDate,
    /// Now, for sections with an instant threshold.
    pub now: UtcInstant,
}

/// One method per section. The service calls them all with the connection of ONE read transaction, so the cards
/// show the same snapshot; a fake ignores `conn`.
///
/// The futures are `Send` as `ctx.read` requires. A method whose card can have nothing to show
/// returns an `Option`, `None` then.
pub trait DashboardRepo: Send + Sync {
    /// `Some(Welcome {})` while `client` has no row, archived ones included.
    fn welcome<'c>(
        &'c self,
        conn: &'c mut SqliteConnection,
        query: DashboardQuery,
    ) -> impl Future<Output = Result<Option<Welcome>, CoreError>> + Send + 'c;

    /// Live prospects per status of semantic `open`, in the order of the list.
    fn prospects_by_status<'c>(
        &'c self,
        conn: &'c mut SqliteConnection,
        query: DashboardQuery,
    ) -> impl Future<Output = Result<ProspectsByStatus, CoreError>> + Send + 'c;

    /// The pinned matters, then the recent ones.
    fn recent_matters<'c>(
        &'c self,
        conn: &'c mut SqliteConnection,
        query: DashboardQuery,
    ) -> impl Future<Output = Result<RecentMatters, CoreError>> + Send + 'c;
}

/// The SQL implementation.
#[derive(Debug, Clone, Copy, Default)]
pub struct SqlDashboardRepo;

impl DashboardRepo for SqlDashboardRepo {
    async fn welcome<'c>(
        &'c self,
        conn: &'c mut SqliteConnection,
        _query: DashboardQuery,
    ) -> Result<Option<Welcome>, CoreError> {
        Ok((!client::any(conn).await?).then_some(Welcome {}))
    }

    async fn prospects_by_status<'c>(
        &'c self,
        conn: &'c mut SqliteConnection,
        _query: DashboardQuery,
    ) -> Result<ProspectsByStatus, CoreError> {
        let statuses = client::prospect_counts(conn, RefSemantic::Open.as_str())
            .await?
            .into_iter()
            .map(|(status, count)| {
                Ok(ProspectStatusCount {
                    status: status.try_into()?,
                    count: u32::try_from(count).map_err(|_| CoreError::Internal)?,
                })
            })
            .collect::<Result<_, CoreError>>()?;
        Ok(ProspectsByStatus { statuses })
    }

    async fn recent_matters<'c>(
        &'c self,
        conn: &'c mut SqliteConnection,
        _query: DashboardQuery,
    ) -> Result<RecentMatters, CoreError> {
        let matters = quick_matters(conn, RECENT_MATTERS, DisplayPrivacy::Full).await?;
        Ok(RecentMatters { matters })
    }
}
