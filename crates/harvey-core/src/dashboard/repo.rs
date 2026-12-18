//! The reads behind the dashboard sections.

use std::future::Future;

use sqlx::SqliteConnection;

use super::Welcome;
use crate::{CoreError, LocalDate, UtcInstant};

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
/// The futures are `Send` as `ctx.read` requires. A method returns `Ok(None)` when its card has nothing to show.
pub trait DashboardRepo: Send + Sync {
    /// `Some(Welcome {})` while `client` has no row, archived ones included.
    fn welcome<'c>(
        &'c self,
        conn: &'c mut SqliteConnection,
        query: DashboardQuery,
    ) -> impl Future<Output = Result<Option<Welcome>, CoreError>> + Send + 'c;
}

/// The SQL implementation.
#[derive(Debug, Clone, Copy, Default)]
pub struct SqlDashboardRepo;

impl DashboardRepo for SqlDashboardRepo {
    fn welcome<'c>(
        &'c self,
        _conn: &'c mut SqliteConnection,
        _query: DashboardQuery,
    ) -> impl Future<Output = Result<Option<Welcome>, CoreError>> + Send + 'c {
        // TODO(#57): once `client` exists, `SELECT NOT EXISTS (SELECT 1 FROM client)` (never a count). Until then
        // there is no client, so the welcome card always shows.
        std::future::ready(Ok(Some(Welcome {})))
    }
}
