//! [`NumberingService`]: the scheme of each target, its preview and its counter (spec › NumberingService).

use harvey_db::repos::{numbering as repo, ref_value};
use serde_json::{Value, json};
use sqlx::SqliteConnection;

use super::allocate::{ActiveScheme, active_scheme, creation_date};
use super::counter::{CounterKey, area_code, next_free, next_value};
use super::{
    AllocateCtx, COUNTER_ENTITY, NumberingIssue, NumberingPreview, NumberingPreviewInput,
    NumberingReset, NumberingScheme, NumberingScope, NumberingSetNext, NumberingState,
    NumberingTarget, NumberingUpdate, Pattern, REFERENCE_COLUMNS, ReferenceColumn, RenderCtx,
    SCHEME_ENTITY, missing_codes, presets, validate,
};
use crate::fields::invalid;
use crate::reference::RefList;
use crate::repo::{Action, WriteTx};
use crate::{Change, CoreError, Ctx, Id, LocalDate};

/// The highest value `set_next` accepts: eight digits is the widest `{SEQ:n}`, and a counter never goes down.
const MAX_SET_NEXT: i64 = 99_999_999;

/// Returned by a write closure that finds, on fresh data, nothing to do: the caller turns it back into success. Never
/// leaves this module.
const NOTHING_TO_DO: CoreError = CoreError::Conflict {
    key: "numbering.nothing_to_do",
};

/// The numbering service. Each mutation runs in one write transaction; a call that would change nothing writes
/// nothing.
#[derive(Debug, Clone)]
pub struct NumberingService {
    ctx: Ctx,
    columns: &'static [ReferenceColumn],
}

impl NumberingService {
    /// The service over [`REFERENCE_COLUMNS`].
    #[must_use]
    pub fn new(ctx: Ctx) -> Self {
        Self {
            ctx,
            columns: REFERENCE_COLUMNS,
        }
    }

    /// The service over another registry, for tests.
    #[cfg(any(test, feature = "test-util"))]
    #[must_use]
    pub fn with_columns(ctx: Ctx, columns: &'static [ReferenceColumn]) -> Self {
        Self { ctx, columns }
    }

    /// The active scheme of `target`, with its next value for today. With a per-area scope, the next value is the
    /// first active practice area's.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "numbering_scheme" }` without an active scheme. A database error.
    pub async fn get(&self, target: NumberingTarget) -> Result<NumberingState, CoreError> {
        let today = self.ctx.clock().today();
        self.ctx.read(|c| Box::pin(state(c, target, today))).await
    }

    /// Replaces the active scheme of a target: the old row stays, inactive. No reference is renumbered, and the count
    /// goes on while the reset and the scope stay the same.
    ///
    /// # Errors
    ///
    /// `Validation`: the first error of [`validate`]. `NotFound { entity: "numbering_scheme" }` when the target has no
    /// active scheme. A database error.
    pub async fn update(&self, input: &NumberingUpdate) -> Result<NumberingState, CoreError> {
        let pattern = input.pattern.trim();
        validate(pattern, input.reset, input.scope, input.target).map_err(|errors| {
            errors
                .first()
                .map_or(CoreError::Internal, |&e| CoreError::from(e))
        })?;
        let target = input.target;
        let (reset, scope) = (input.reset, input.scope);
        let unchanged = self
            .ctx
            .read(|c| {
                Box::pin(async move {
                    let row = active_scheme(c, target).await?.row;
                    Ok(same_scheme(&row, pattern, reset, scope))
                })
            })
            .await?;
        if !unchanged {
            let done = self
                .ctx
                .write(|tx| {
                    Box::pin(async move {
                        if apply_scheme(tx, target, pattern, reset, scope).await? {
                            Ok(())
                        } else {
                            Err(NOTHING_TO_DO)
                        }
                    })
                })
                .await;
            match done {
                // Someone saved the same scheme between the read and the write.
                Err(e) if e == NOTHING_TO_DO => {}
                done => done?,
            }
        }
        self.get(target).await
    }

    /// The next reference of a scheme that need not be saved: its errors, else what it lacks of `input` and why
    /// `set_next` would refuse `start_at`, else the reference. It only reads.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "ref_value" }` for an unknown area, `Validation { practice_area_id, ref.wrong_list }` for
    /// an id of another list. A database error.
    pub async fn preview(
        &self,
        input: &NumberingPreviewInput,
    ) -> Result<NumberingPreview, CoreError> {
        let (target, reset, scope) = (input.target, input.reset, input.scope);
        let pattern = match validate(input.pattern.trim(), reset, scope, target) {
            Ok(pattern) => pattern,
            Err(errors) => return Ok(refused(errors)),
        };
        let today = self.ctx.clock().today();
        let columns = self.columns;
        let ctx = AllocateCtx {
            local_date: today,
            practice_area_id: input.practice_area_id,
            client_short_code: input.client_short_code.as_deref(),
        };
        let start_at = input.start_at;
        let pattern = &pattern;
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let counter = (reset, scope);
                    preview_in(c, columns, target, pattern, counter, &ctx, start_at).await
                })
            })
            .await
    }

    /// Moves the counter of the active scheme up, for the current period (and the given practice area with a per-area
    /// scope; the area is ignored with a global one). The value it has already writes nothing.
    ///
    /// # Errors
    ///
    /// `NotFound`: `numbering_scheme` without an active scheme, `ref_value` for an unknown area. `Validation`:
    /// `practice_area_id` (`numbering.area_required`, `ref.wrong_list`), `value` (`numbering.next_below_one`,
    /// `numbering.next_too_large`, `numbering.next_below_current`). A database error.
    pub async fn set_next(&self, input: &NumberingSetNext) -> Result<(), CoreError> {
        let input = *input;
        let today = self.ctx.clock().today();
        let planned = self
            .ctx
            .read(|c| Box::pin(plan_set_next(c, input, today)))
            .await?;
        if planned.is_none() {
            return Ok(());
        }
        let clock = self.ctx.clock();
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let date = creation_date(tx, clock.as_ref());
                    let plan = plan_set_next(tx.conn(), input, date)
                        .await?
                        .ok_or(NOTHING_TO_DO)?;
                    write_set_next(tx, plan).await
                })
            })
            .await;
        match done {
            Err(e) if e == NOTHING_TO_DO => Ok(()),
            done => done,
        }
    }
}

/// What [`allocate`](super::allocate) would give with the active scheme of `target`, on an open connection. It only
/// reads.
///
/// # Errors
///
/// `NotFound`: `numbering_scheme` without an active scheme, `ref_value` for an unknown area.
/// `Validation { practice_area_id, ref.wrong_list }` for an id of another list. A database error.
pub(crate) async fn preview_active(
    conn: &mut SqliteConnection,
    target: NumberingTarget,
    ctx: &AllocateCtx<'_>,
) -> Result<NumberingPreview, CoreError> {
    let scheme = active_scheme(conn, target).await?;
    let pattern = scheme.pattern()?;
    let counter = (scheme.reset, scheme.scope);
    preview_in(
        conn,
        REFERENCE_COLUMNS,
        target,
        &pattern,
        counter,
        ctx,
        None,
    )
    .await
}

/// The next reference of a valid scheme, or what it lacks of `ctx`. With `start_at`, the one the counter would give once
/// moved there, or why it cannot.
async fn preview_in(
    conn: &mut SqliteConnection,
    columns: &[ReferenceColumn],
    target: NumberingTarget,
    pattern: &Pattern,
    (reset, scope): (NumberingReset, NumberingScope),
    ctx: &AllocateCtx<'_>,
    start_at: Option<i64>,
) -> Result<NumberingPreview, CoreError> {
    let area = ctx.practice_area_id;
    let code = area_code(conn, area).await?;
    let mut render = RenderCtx {
        local_date: ctx.local_date,
        seq: 1,
        area_code: code.as_deref(),
        client_short_code: ctx.client_short_code,
    };
    let missing = missing_codes(pattern, &render);
    // A per-area counter is unknown until an area is picked. With a missing code, only `start_at` needs the counter.
    let known = scope != NumberingScope::PracticeArea || area.is_some();
    let counter = if known && (start_at.is_some() || missing.is_empty()) {
        let key = CounterKey::on(target, reset, scope, ctx.local_date, area);
        Some(next_value(conn, &key).await?)
    } else {
        None
    };
    let mut preview = refused(missing);
    let start = match start_at.map(|value| checked_next(value, counter)) {
        Some(Err(key)) => {
            preview.next_value = counter;
            preview.errors.push(NumberingIssue {
                field: "value".to_owned(),
                key: key.to_owned(),
            });
            None
        }
        start => start.and_then(Result::ok),
    };
    // Without an error, there is no missing code, so the counter is known.
    if let (Some(next), true) = (counter, preview.errors.is_empty()) {
        render.seq = start.unwrap_or(next);
        let (_, reference) = next_free(conn, columns, target, pattern, render).await?;
        preview.reference = Some(reference);
        preview.next_value = Some(next);
    }
    Ok(preview)
}

fn same_scheme(
    row: &repo::SchemeRow,
    pattern: &str,
    reset: NumberingReset,
    scope: NumberingScope,
) -> bool {
    row.pattern == pattern && row.reset == reset.as_str() && row.scope == scope.as_str()
}

/// The active scheme of `target`.
///
/// # Errors
///
/// `NotFound { entity: "numbering_scheme" }` without one. A database error.
pub(crate) async fn current_scheme(
    conn: &mut SqliteConnection,
    target: NumberingTarget,
) -> Result<NumberingScheme, CoreError> {
    let ActiveScheme { row, reset, scope } = active_scheme(conn, target).await?;
    Ok(NumberingScheme {
        id: row.id,
        target,
        pattern: row.pattern,
        reset,
        scope,
    })
}

/// Makes a scheme, already validated, the active one of `target`, in the caller's transaction: the old row stays,
/// inactive. Returns `false`, having written nothing, when it is the scheme in force.
///
/// # Errors
///
/// `NotFound { entity: "numbering_scheme" }` without an active scheme. A database error.
pub(crate) async fn apply_scheme(
    tx: &mut WriteTx<'_>,
    target: NumberingTarget,
    pattern: &str,
    reset: NumberingReset,
    scope: NumberingScope,
) -> Result<bool, CoreError> {
    let ActiveScheme { row: old, .. } = active_scheme(tx.conn(), target).await?;
    if same_scheme(&old, pattern, reset, scope) {
        return Ok(false);
    }
    let mut retired = old.clone();
    retired.active = false;
    retired.updated_at = tx.touch(old.updated_at);
    retired.updated_by = tx.actor().user_id;
    repo::deactivate_scheme(tx.conn(), &retired).await?;
    tx.record(Change::update(
        SCHEME_ENTITY,
        old.id,
        scheme_json(&old),
        scheme_json(&retired),
    ))
    .await?;
    let row = repo::SchemeRow {
        id: Id::new(),
        target: target.as_str().to_owned(),
        pattern: pattern.to_owned(),
        reset: reset.as_str().to_owned(),
        scope: scope.as_str().to_owned(),
        active: true,
        created_at: tx.now(),
        updated_at: tx.now(),
        created_by: tx.actor().user_id,
        updated_by: tx.actor().user_id,
    };
    repo::insert_scheme(tx.conn(), &row).await?;
    tx.record(Change::create(SCHEME_ENTITY, row.id, scheme_json(&row)))
        .await?;
    Ok(true)
}

fn refused(errors: Vec<super::NumberingError>) -> NumberingPreview {
    NumberingPreview {
        reference: None,
        next_value: None,
        errors: errors.into_iter().map(Into::into).collect(),
    }
}

/// The first active practice area, by position.
async fn first_area(conn: &mut SqliteConnection) -> Result<Option<Id>, CoreError> {
    let areas = ref_value::list(conn, RefList::PracticeArea.as_str()).await?;
    Ok(areas.into_iter().find(|a| a.active).map(|a| a.id))
}

async fn state(
    conn: &mut SqliteConnection,
    target: NumberingTarget,
    today: LocalDate,
) -> Result<NumberingState, CoreError> {
    let scheme = current_scheme(conn, target).await?;
    let practice_area_id = first_area(conn).await?;
    let key = CounterKey::on(target, scheme.reset, scheme.scope, today, practice_area_id);
    Ok(NumberingState {
        next_value: next_value(conn, &key).await?,
        scheme,
        practice_area_id,
        presets: presets(today)?,
    })
}

/// A counter that `set_next` moves.
struct SetNext {
    scheme_id: Id,
    key: CounterKey,
    before: u32,
    after: i64,
}

/// What `set_next` would write on this data: `None` when the counter has the value already.
async fn plan_set_next(
    conn: &mut SqliteConnection,
    input: NumberingSetNext,
    today: LocalDate,
) -> Result<Option<SetNext>, CoreError> {
    let ActiveScheme { row, reset, scope } = active_scheme(conn, input.target).await?;
    let area = match scope {
        NumberingScope::Global => None,
        NumberingScope::PracticeArea => {
            let id = input
                .practice_area_id
                .ok_or(invalid("practice_area_id", "numbering.area_required"))?;
            area_code(conn, Some(id)).await?;
            Some(id)
        }
    };
    let key = CounterKey::on(input.target, reset, scope, today, area);
    let before = next_value(conn, &key).await?;
    let after = checked_next(input.value, Some(before)).map_err(|key| invalid("value", key))?;
    Ok((after != before).then(|| SetNext {
        scheme_id: row.id,
        key,
        before,
        after: i64::from(after),
    }))
}

/// `value` as the next value of a counter that stands at `current` (`None`: unknown, only the bounds count), else the
/// message key of why not. What `set_next` accepts, and `preview` says of `start_at`.
fn checked_next(value: i64, current: Option<u32>) -> Result<u32, &'static str> {
    if value < 1 {
        return Err("numbering.next_below_one");
    }
    if value > MAX_SET_NEXT {
        return Err("numbering.next_too_large");
    }
    u32::try_from(value)
        .ok()
        .filter(|&value| current.is_none_or(|current| value >= current))
        .ok_or("numbering.next_below_current")
}

async fn write_set_next(tx: &mut WriteTx<'_>, plan: SetNext) -> Result<(), CoreError> {
    let (now, by) = (tx.now(), tx.actor().user_id);
    repo::upsert_counter(
        tx.conn(),
        plan.scheme_id,
        &plan.key.period_key,
        &plan.key.scope_key,
        plan.after,
        now,
        by,
    )
    .await?;
    // Both sides hold the whole key: `Change::update` would drop the columns that do not change.
    let side = |next_value: i64| {
        json!({
            "scheme_id": plan.scheme_id,
            "period_key": plan.key.period_key,
            "scope_key": plan.key.scope_key,
            "next_value": next_value,
        })
    };
    let mut change = Change::create(COUNTER_ENTITY, plan.scheme_id, side(plan.after))
        .with_action(Action::custom("set_next"));
    change.before = Some(side(i64::from(plan.before)));
    tx.record(change).await
}

fn scheme_json(row: &repo::SchemeRow) -> Value {
    json!({
        "id": row.id,
        "target": row.target,
        "pattern": row.pattern,
        "reset": row.reset,
        "scope": row.scope,
        "active": row.active,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
        "created_by": row.created_by,
        "updated_by": row.updated_by,
    })
}
