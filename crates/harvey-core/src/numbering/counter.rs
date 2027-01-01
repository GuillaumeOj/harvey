//! The counters. Schemes of one target with the same reset and scope, active or not, are one **family** and count
//! together (spec › Counters): changing the pattern keeps the count, and going back to a reset and scope finds it.

use harvey_db::repos::{numbering as repo, ref_value};
use sqlx::SqliteConnection;

use super::{
    NumberingReset, NumberingScope, NumberingTarget, Pattern, ReferenceColumn, RenderCtx,
    period_key, render, scope_key,
};
use crate::fields::invalid;
use crate::reference::RefList;
use crate::{CoreError, Id, LocalDate};

/// What one counter counts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct CounterKey {
    pub(super) target: NumberingTarget,
    pub(super) reset: NumberingReset,
    pub(super) scope: NumberingScope,
    /// `""`, `YYYY` or `YYYY-MM`.
    pub(super) period_key: String,
    /// A practice area's id, or `""`.
    pub(super) scope_key: String,
}

impl CounterKey {
    /// The counter of a reference made on `date` in `practice_area_id`.
    pub(super) fn on(
        target: NumberingTarget,
        reset: NumberingReset,
        scope: NumberingScope,
        date: LocalDate,
        practice_area_id: Option<Id>,
    ) -> Self {
        Self {
            target,
            reset,
            scope,
            period_key: period_key(reset, date),
            scope_key: scope_key(scope, practice_area_id),
        }
    }

    pub(super) fn family(&self) -> repo::Family<'static> {
        repo::Family {
            target: self.target.as_str(),
            reset: self.reset.as_str(),
            scope: self.scope.as_str(),
        }
    }
}

/// The next value of a counter: the highest of its family, or 1. Everything that reads a counter reads it here.
pub(super) async fn next_value(
    conn: &mut SqliteConnection,
    key: &CounterKey,
) -> Result<u32, CoreError> {
    let stored =
        repo::highest_next_value(conn, key.family(), &key.period_key, &key.scope_key).await?;
    u32::try_from(stored.unwrap_or(1)).map_err(|_| {
        tracing::error!(target = key.target.as_str(), "counter out of range");
        CoreError::Internal
    })
}

/// The code of the practice area `id`: `None` without an area, or with one that has no code.
///
/// # Errors
///
/// `NotFound { entity: "ref_value" }` for an unknown id; `ref.wrong_list` for a value of another list.
pub(super) async fn area_code(
    conn: &mut SqliteConnection,
    id: Option<Id>,
) -> Result<Option<String>, CoreError> {
    let Some(id) = id else {
        return Ok(None);
    };
    let row = ref_value::get(conn, id).await?.ok_or(CoreError::NotFound {
        entity: crate::reference::ENTITY,
    })?;
    if row.list != RefList::PracticeArea.as_str() {
        return Err(invalid("practice_area_id", "ref.wrong_list"));
    }
    Ok(row.code)
}

/// The first reference of `target`, from `ctx.seq` on, that no column of `columns` holds, and its sequence value.
pub(super) async fn next_free(
    conn: &mut SqliteConnection,
    columns: &[ReferenceColumn],
    target: NumberingTarget,
    pattern: &Pattern,
    mut ctx: RenderCtx<'_>,
) -> Result<(u32, String), CoreError> {
    let columns: Vec<(&str, &str)> = columns
        .iter()
        .filter(|c| c.target == target)
        .map(|c| (c.table, c.column))
        .collect();
    loop {
        let reference = render(pattern, &ctx)?;
        if !repo::is_taken(conn, &columns, &reference).await? {
            return Ok((ctx.seq, reference));
        }
        ctx.seq = ctx.seq.checked_add(1).ok_or(CoreError::Internal)?;
    }
}
