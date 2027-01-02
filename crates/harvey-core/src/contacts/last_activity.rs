//! The last-activity registry (#57): where the "last activity" of a client or prospect comes from (FR-07).

use harvey_db::time::local_date_of;

use crate::{Clock, CoreError, LocalDate, UtcInstant};

/// One SQL scalar subquery per source. It reads the client as `cl.id` and gives a UTC instant
/// (`YYYY-MM-DDTHH:MM:SS.sssZ`), a local date (`YYYY-MM-DD`) or `NULL`; the greatest value wins. For example:
/// `SELECT max(e.start_date) FROM entry AS e WHERE e.client_id = cl.id`.
///
/// Time entries (#84), calendar items (#103) and invoices (#93) append theirs.
pub const LAST_ACTIVITY_SOURCES: &[&str] = &[
    // The notes that name the client (#77).
    "SELECT max(n.occurred_at) FROM note AS n WHERE n.client_id = cl.id",
    // The notes of its matters, archived or not. The inner query takes the first entry of its index for each matter.
    "SELECT max((SELECT max(n.occurred_at) FROM note AS n WHERE n.matter_id = m.id)) FROM matter AS m \
     WHERE m.client_id = cl.id",
];

/// The local date of a value of an activity source: a local date, or a UTC instant read in the user's time zone.
///
/// # Errors
///
/// `Internal`, logged without the value, for any other text: a bug in a source.
pub(super) fn activity_date(raw: &str, clock: &dyn Clock) -> Result<LocalDate, CoreError> {
    if let Ok(instant) = raw.parse::<UtcInstant>() {
        return Ok(local_date_of(instant, &clock.time_zone()));
    }
    raw.parse().map_err(|_| {
        tracing::error!("a last-activity source gives neither an instant nor a date");
        CoreError::Internal
    })
}
