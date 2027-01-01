//! [`allocate`]: the next reference of a record, inside the transaction that inserts it.

use std::fmt;

use harvey_db::repos::numbering as repo;
use harvey_db::time::local_date_of;
use sqlx::SqliteConnection;

use super::counter::{CounterKey, area_code, next_free, next_value};
use super::{
    NumberingError, NumberingReset, NumberingScope, NumberingTarget, Pattern, REFERENCE_COLUMNS,
    ReferenceColumn, RenderCtx,
};
use crate::repo::WriteTx;
use crate::{Clock, CoreError, Id, LocalDate};

/// The `NotFound` of a target without an active scheme.
const NO_SCHEME: CoreError = CoreError::NotFound {
    entity: super::SCHEME_ENTITY,
};

/// What a reference is made from. `Debug` hides the client's code.
#[derive(Clone, Copy)]
pub struct AllocateCtx<'a> {
    /// The creation (matter) or issue (invoice) date: [`creation_date`] of the transaction that inserts the record.
    pub local_date: LocalDate,
    /// The record's practice area.
    pub practice_area_id: Option<Id>,
    /// The client's short code.
    pub client_short_code: Option<&'a str>,
}

impl fmt::Debug for AllocateCtx<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AllocateCtx")
            .field("local_date", &self.local_date)
            .field("practice_area_id", &self.practice_area_id)
            .finish_non_exhaustive()
    }
}

/// The local date of the transaction, for [`AllocateCtx::local_date`]. Not a `today()` read before it: at midnight,
/// the record and its reference would disagree.
#[must_use]
pub fn creation_date(tx: &WriteTx<'_>, clock: &dyn Clock) -> LocalDate {
    local_date_of(tx.now(), &clock.time_zone())
}

/// The active scheme of a target, typed.
pub(super) struct ActiveScheme {
    pub(super) row: repo::SchemeRow,
    pub(super) reset: NumberingReset,
    pub(super) scope: NumberingScope,
}

impl ActiveScheme {
    /// Its pattern, parsed.
    ///
    /// # Errors
    ///
    /// `Internal` for one that does not parse: it was checked when it was stored.
    pub(super) fn pattern(&self) -> Result<Pattern, CoreError> {
        Pattern::parse(&self.row.pattern).map_err(|_| {
            tracing::error!(id = %self.row.id, "stored numbering pattern refused");
            CoreError::Internal
        })
    }
}

/// # Errors
///
/// `NotFound { entity: "numbering_scheme" }` without one; `Internal` for a row the schema forbids.
pub(super) async fn active_scheme(
    conn: &mut SqliteConnection,
    target: NumberingTarget,
) -> Result<ActiveScheme, CoreError> {
    let row = repo::active_scheme(conn, target.as_str())
        .await?
        .ok_or(NO_SCHEME)?;
    let (Some(reset), Some(scope)) = (
        NumberingReset::parse(&row.reset),
        NumberingScope::parse(&row.scope),
    ) else {
        tracing::error!(id = %row.id, "numbering_scheme row out of the schema's sets");
        return Err(CoreError::Internal);
    };
    Ok(ActiveScheme { row, reset, scope })
}

/// The next unique reference of `target`, whose counter moves past it. It writes no `change_log` row: the caller's
/// `create` row is in the same transaction and holds the reference. A caller that fails after this rolls the counter
/// back with the rest, so no number is lost.
///
/// # Errors
///
/// `NotFound { entity: "numbering_scheme" }` without an active scheme, `NotFound { entity: "ref_value" }` for an
/// unknown area. `Validation`: `practice_area_id` (`ref.wrong_list`, `numbering.area_code_missing`),
/// `client.short_code` (`numbering.client_short_code_missing`). A database error.
pub async fn allocate(
    tx: &mut WriteTx<'_>,
    target: NumberingTarget,
    ctx: &AllocateCtx<'_>,
) -> Result<String, CoreError> {
    allocate_in(REFERENCE_COLUMNS, tx, target, ctx).await
}

/// [`allocate`] over another registry, for tests.
///
/// # Errors
///
/// As [`allocate`].
#[cfg(any(test, feature = "test-util"))]
pub async fn allocate_with_columns(
    columns: &[ReferenceColumn],
    tx: &mut WriteTx<'_>,
    target: NumberingTarget,
    ctx: &AllocateCtx<'_>,
) -> Result<String, CoreError> {
    allocate_in(columns, tx, target, ctx).await
}

async fn allocate_in(
    columns: &[ReferenceColumn],
    tx: &mut WriteTx<'_>,
    target: NumberingTarget,
    ctx: &AllocateCtx<'_>,
) -> Result<String, CoreError> {
    let (now, by) = (tx.now(), tx.actor().user_id);
    let conn = tx.conn();
    let scheme = active_scheme(conn, target).await?;
    let pattern = scheme.pattern()?;
    let code = area_code(conn, ctx.practice_area_id).await?;
    if scheme.scope == NumberingScope::PracticeArea && ctx.practice_area_id.is_none() {
        return Err(NumberingError::AreaCodeMissing.into());
    }
    let key = CounterKey::on(
        target,
        scheme.reset,
        scheme.scope,
        ctx.local_date,
        ctx.practice_area_id,
    );
    let render = RenderCtx {
        local_date: ctx.local_date,
        seq: next_value(conn, &key).await?,
        area_code: code.as_deref(),
        client_short_code: ctx.client_short_code,
    };
    let (used, reference) = next_free(conn, columns, target, &pattern, render).await?;
    repo::upsert_counter(
        conn,
        scheme.row.id,
        &key.period_key,
        &key.scope_key,
        i64::from(used) + 1,
        now,
        by,
    )
    .await?;
    Ok(reference)
}
