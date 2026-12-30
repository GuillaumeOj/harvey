//! The last-activity registry (#57): where the "last activity" of a client or prospect comes from (FR-07).

/// One SQL scalar subquery per source. It reads the client as `cl.id` and gives a UTC instant
/// (`YYYY-MM-DDTHH:MM:SS.sssZ`), a local date (`YYYY-MM-DD`) or `NULL`; the greatest value wins. For example:
/// `SELECT max(n.occurred_at) FROM note AS n WHERE n.client_id = cl.id`.
///
/// Empty until notes (#77), time entries (#84), calendar items (#103) and invoices (#93) append theirs, so the last
/// activity is `None`.
pub const LAST_ACTIVITY_SOURCES: &[&str] = &[];
