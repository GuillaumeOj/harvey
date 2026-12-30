//! `ReferenceService`: the rules of reference lists (spec #39 › Rules and error keys).

use std::collections::HashSet;

use harvey_db::repos::ref_value as repo;
use harvey_db::repos::ref_value::RefValueRow;
use harvey_db::repos::references::{is_referenced, referenced_ids};
use serde_json::{Value, json};
use sqlx::SqliteConnection;

use super::helpers::{list_of, semantic_invalid, to_value};
use super::seed::SEED;
use super::usage::columns_of;
use super::{
    ENTITY, NOT_FOUND, REF_USAGES, RefColor, RefCreate, RefList, RefPatch, RefSemantic, RefUsage,
    RefValue,
};
use crate::repo::WriteTx;
use crate::{Change, CoreError, Ctx, Id};

/// The longest label, in characters.
const LABEL_MAX: usize = 100;
/// The longest code, in ASCII characters.
const CODE_MAX: usize = 10;

/// Returned by a write closure that finds, on fresh data, nothing to do: the caller turns it back into a read. Never
/// leaves this module.
const NOTHING_TO_DO: CoreError = CoreError::Conflict {
    key: "ref.nothing_to_do",
};

const fn validation(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

/// The reference-list service. Every mutation runs in one write transaction ([`Ctx::write`]) and records a
/// [`Change`] on entity `"ref_value"` per row it touches; a call that would change nothing writes nothing.
///
/// **FR-14: there is no "set status" here.** A record's status (prospect, client, matter, invoice, provision) is
/// moved by its own service through computed transitions on the semantics (#94/#95), using
/// [`values_with_semantic`](super::values_with_semantic) and [`default_for`](super::default_for); this service only
/// edits the lists themselves.
#[derive(Debug, Clone)]
pub struct ReferenceService {
    ctx: Ctx,
    usages: &'static [RefUsage],
}

impl ReferenceService {
    /// The service over [`REF_USAGES`].
    #[must_use]
    pub fn new(ctx: Ctx) -> Self {
        Self {
            ctx,
            usages: REF_USAGES,
        }
    }

    /// The service over another usage registry, for tests that add referencing columns of their own.
    #[cfg(any(test, feature = "test-util"))]
    #[must_use]
    pub fn with_usages(ctx: Ctx, usages: &'static [RefUsage]) -> Self {
        Self { ctx, usages }
    }

    /// The values of `list` by position, inactive ones included, each with its `in_use`.
    ///
    /// # Errors
    ///
    /// A database error.
    pub async fn list(&self, list: RefList) -> Result<Vec<RefValue>, CoreError> {
        let usages = self.usages;
        self.ctx
            .read(|c| Box::pin(list_values(c, list, usages)))
            .await
    }

    /// Adds a value at the end of `input.list`: active, not the default.
    ///
    /// # Errors
    ///
    /// `Validation`: `label` (`ref.label_required`, `ref.label_too_long`), `semantic` (`ref.semantic_required`,
    /// `ref.semantic_invalid`, `ref.semantic_not_allowed`), `code` (`ref.code_not_editable`, `ref.code_invalid`).
    /// `Conflict`: `ref.label_taken`, `ref.code_taken`. A database error.
    pub async fn create(&self, input: &RefCreate) -> Result<RefValue, CoreError> {
        let list = input.list;
        let label = clean_label(&input.label)?;
        let semantic = match (list.is_status(), input.semantic) {
            (true, None) => return Err(validation("semantic", "ref.semantic_required")),
            (true, Some(s)) if !list.semantics().contains(&s) => return Err(semantic_invalid()),
            (false, Some(_)) => return Err(validation("semantic", "ref.semantic_not_allowed")),
            (_, s) => s,
        };
        let code = match &input.code {
            Some(code) => clean_code(list, code)?,
            None => None,
        };
        let (label, code) = (&label, &code);
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let rows = repo::list(tx.conn(), list.as_str()).await?;
                    ensure_free(&rows, None, Some(label.as_str()), code.as_deref())?;
                    let position = rows.iter().map(|r| r.position + 1).max().unwrap_or(0);
                    let row = insert_new(
                        tx,
                        NewValue {
                            list,
                            label,
                            code: code.as_deref(),
                            color: input.color,
                            position,
                            semantic,
                            is_default: false,
                        },
                    )
                    .await?;
                    to_value(row, false)
                })
            })
            .await
    }

    /// Changes the label, colour, code or default flag of value `id`. The semantic never changes.
    ///
    /// Making a value the default clears the previous default in the same transaction.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "ref_value" }`. `Validation`: `label` (`ref.label_required`, `ref.label_too_long`),
    /// `code` (`ref.code_not_editable`, `ref.code_invalid`), `is_default` (`ref.default_inactive`,
    /// `ref.default_required`). `Conflict`: `ref.label_taken`, `ref.code_taken`. A database error.
    pub async fn update(&self, id: Id, patch: &RefPatch) -> Result<RefValue, CoreError> {
        let label = patch.label.as_deref().map(clean_label).transpose()?;
        self.mutate(
            id,
            Op::Update {
                label: label.as_deref(),
                patch,
            },
        )
        .await
    }

    /// Puts the values of `list` in the order of `ids`, at positions `0..n`.
    ///
    /// # Errors
    ///
    /// `Validation { field: "ids", key: "ref.reorder_mismatch" }` unless `ids` holds every id of the list exactly
    /// once and nothing else. A database error.
    pub async fn reorder(&self, list: RefList, ids: &[Id]) -> Result<Vec<RefValue>, CoreError> {
        let usages = self.usages;
        // A reorder into the current order answers from the read: no write transaction.
        let unchanged = self
            .ctx
            .read(|c| {
                Box::pin(async move {
                    let rows = repo::list(&mut *c, list.as_str()).await?;
                    if plan_reorder(&rows, ids)?.is_empty() {
                        Ok(Some(list_values(c, list, usages).await?))
                    } else {
                        Ok(None)
                    }
                })
            })
            .await?;
        if let Some(values) = unchanged {
            return Ok(values);
        }
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let rows = repo::list(tx.conn(), list.as_str()).await?;
                    let moves = plan_reorder(&rows, ids)?;
                    if moves.is_empty() {
                        return Err(NOTHING_TO_DO);
                    }
                    for (before, position) in moves {
                        let mut after = before.clone();
                        after.position = position;
                        save(tx, &before, after).await?;
                    }
                    list_values(tx.conn(), list, usages).await
                })
            })
            .await;
        match done {
            // Someone reordered the same way between the read and the write.
            Err(e) if e == NOTHING_TO_DO => self.list(list).await,
            done => done,
        }
    }

    /// Deactivates (`active = false`) or reactivates (`active = true`) value `id`.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "ref_value" }`. When deactivating: `Validation { field: "active" }` with
    /// `ref.default_cannot_deactivate` (the default) or `ref.semantic_last_active` (the last active value of its
    /// semantic). A database error.
    pub async fn deactivate(&self, id: Id, active: bool) -> Result<RefValue, CoreError> {
        self.mutate(id, Op::Active(active)).await
    }

    /// Deletes value `id`.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "ref_value" }`. `Validation { field: "semantic", key: "ref.semantic_not_deletable" }` for
    /// a status value (checked first); `Validation { field: "is_default", key: "ref.default_not_deletable" }` for the
    /// default; `Conflict { key: "ref.in_use" }` when a registered column references it. A database error.
    pub async fn delete(&self, id: Id) -> Result<(), CoreError> {
        let usages = self.usages;
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    if before.semantic.is_some() {
                        return Err(validation("semantic", "ref.semantic_not_deletable"));
                    }
                    if before.is_default {
                        return Err(validation("is_default", "ref.default_not_deletable"));
                    }
                    let list = list_of(&before)?;
                    if is_referenced(tx.conn(), id, &columns_of(usages, list)).await? {
                        return Err(CoreError::Conflict { key: "ref.in_use" });
                    }
                    repo::delete(tx.conn(), id).await?;
                    tx.record(Change::delete(ENTITY, id, row_json(&before)))
                        .await
                })
            })
            .await
    }

    /// Seeds every list that has no row with its French defaults (Appendix A, [`SEED`]): one write transaction per
    /// list, one `change_log` `create` per value. A list that has any row is left alone. Returns the lists seeded.
    ///
    /// Harvey.app calls it at startup, after the migrations and before the change feed starts, and after a restore.
    ///
    /// # Errors
    ///
    /// A database error; the lists seeded before it stay seeded.
    pub async fn seed_defaults_if_empty(&self) -> Result<Vec<RefList>, CoreError> {
        let filled = self
            .ctx
            .read(|c| Box::pin(async move { Ok(repo::lists_with_rows(c).await?) }))
            .await?;
        let mut seeded = Vec::new();
        for &(list, values) in SEED {
            if filled.contains(list.as_str()) {
                continue;
            }
            let done = self
                .ctx
                .write(|tx| {
                    Box::pin(async move {
                        // Checked again under the write lock: another process may have seeded it meanwhile.
                        if repo::count(tx.conn(), list.as_str()).await? > 0 {
                            return Err(NOTHING_TO_DO);
                        }
                        for ((index, value), position) in values.iter().enumerate().zip(0_i64..) {
                            insert_new(
                                tx,
                                NewValue {
                                    list,
                                    label: value.label,
                                    code: value.code,
                                    color: value.color.unwrap_or_else(|| RefColor::rotation(index)),
                                    position,
                                    semantic: value.semantic,
                                    is_default: value.is_default,
                                },
                            )
                            .await?;
                        }
                        Ok(())
                    })
                })
                .await;
            match done {
                Ok(()) => {
                    tracing::info!(
                        list = list.as_str(),
                        values = values.len(),
                        "reference list seeded"
                    );
                    seeded.push(list);
                }
                Err(e) if e == NOTHING_TO_DO => {}
                Err(e) => return Err(e),
            }
        }
        Ok(seeded)
    }

    /// Plans `op` on value `id` in a read transaction, then writes the plan: nothing at all (no transaction, no
    /// `change_log` row) when it is empty, the value is then read in that same transaction. The plan is made again
    /// on fresh data inside the write transaction.
    async fn mutate(&self, id: Id, op: Op<'_>) -> Result<RefValue, CoreError> {
        let usages = self.usages;
        let unchanged = self
            .ctx
            .read(|c| {
                Box::pin(async move {
                    if plan(&mut *c, id, op).await?.is_empty() {
                        Ok(Some(value_of(c, id, usages).await?))
                    } else {
                        Ok(None)
                    }
                })
            })
            .await?;
        if let Some(value) = unchanged {
            return Ok(value);
        }
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let writes = plan(tx.conn(), id, op).await?;
                    if writes.is_empty() {
                        return Err(NOTHING_TO_DO);
                    }
                    for (before, after) in writes {
                        save(tx, &before, after).await?;
                    }
                    value_of(tx.conn(), id, usages).await
                })
            })
            .await;
        match done {
            // Someone made the same change between the read and the write: nothing left to write.
            Err(e) if e == NOTHING_TO_DO => {
                self.ctx.read(|c| Box::pin(value_of(c, id, usages))).await
            }
            done => done,
        }
    }
}

/// A single-value mutation, planned by [`plan`].
#[derive(Clone, Copy)]
enum Op<'a> {
    /// `update`: the cleaned label, and the patch for the rest.
    Update {
        label: Option<&'a str>,
        patch: &'a RefPatch,
    },
    /// `deactivate`: the wanted `active`.
    Active(bool),
}

/// The row writes `op` makes on value `id`, in order, as `(before, after)` pairs. Empty when nothing changes.
async fn plan(
    conn: &mut SqliteConnection,
    id: Id,
    op: Op<'_>,
) -> Result<Vec<(RefValueRow, RefValueRow)>, CoreError> {
    let before = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
    let list = list_of(&before)?;
    let rows = repo::list(conn, list.as_str()).await?;
    let mut after = before.clone();
    let mut writes = Vec::new();
    match op {
        Op::Update { label, patch } => {
            let label = label.filter(|l| *l != before.label);
            if let Some(label) = label {
                label.clone_into(&mut after.label);
            }
            if let Some(color) = patch.color {
                color.as_str().clone_into(&mut after.color);
            }
            let mut code = None;
            if let Some(text) = &patch.code {
                after.code = clean_code(list, text)?;
                code = after
                    .code
                    .as_deref()
                    .filter(|c| Some(*c) != before.code.as_deref());
            }
            ensure_free(&rows, Some(id), label, code)?;
            match patch.is_default {
                Some(true) if !before.is_default => {
                    if !before.active {
                        return Err(validation("is_default", "ref.default_inactive"));
                    }
                    if let Some(previous) = rows.iter().find(|r| r.is_default) {
                        let mut cleared = previous.clone();
                        cleared.is_default = false;
                        writes.push((previous.clone(), cleared));
                    }
                    after.is_default = true;
                }
                Some(false) if before.is_default => {
                    return Err(validation("is_default", "ref.default_required"));
                }
                _ => {}
            }
        }
        Op::Active(active) => {
            if !active && before.active {
                if before.is_default {
                    return Err(validation("active", "ref.default_cannot_deactivate"));
                }
                let semantic = before.semantic.as_deref();
                if semantic.is_some()
                    && !rows
                        .iter()
                        .any(|r| r.id != id && r.active && r.semantic.as_deref() == semantic)
                {
                    return Err(validation("active", "ref.semantic_last_active"));
                }
            }
            after.active = active;
        }
    }
    if after != before {
        writes.push((before, after));
    }
    Ok(writes)
}

/// Value `id` with its `in_use`.
async fn value_of(
    conn: &mut SqliteConnection,
    id: Id,
    usages: &[RefUsage],
) -> Result<RefValue, CoreError> {
    let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
    let mut value = to_value(row, false)?;
    value.in_use = is_referenced(conn, id, &columns_of(usages, value.list)).await?;
    Ok(value)
}

/// Every value of `list` with its `in_use`.
async fn list_values(
    conn: &mut SqliteConnection,
    list: RefList,
    usages: &[RefUsage],
) -> Result<Vec<RefValue>, CoreError> {
    let used = referenced_ids(conn, &columns_of(usages, list)).await?;
    repo::list(conn, list.as_str())
        .await?
        .into_iter()
        .map(|row| {
            let in_use = used.contains(&row.id);
            to_value(row, in_use)
        })
        .collect()
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`) and records the change.
async fn save(
    tx: &mut WriteTx<'_>,
    before: &RefValueRow,
    mut after: RefValueRow,
) -> Result<(), CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after).await?;
    tx.record(Change::update(
        ENTITY,
        after.id,
        row_json(before),
        row_json(&after),
    ))
    .await
}

/// A value to insert: what `create` and the seed decide; the rest of the row is stamped by [`insert_new`].
struct NewValue<'a> {
    list: RefList,
    label: &'a str,
    code: Option<&'a str>,
    color: RefColor,
    position: i64,
    semantic: Option<RefSemantic>,
    is_default: bool,
}

/// Inserts a new, active value (new id, stamped with the transaction's instant and actor) and records its
/// creation.
async fn insert_new(tx: &mut WriteTx<'_>, value: NewValue<'_>) -> Result<RefValueRow, CoreError> {
    let (now, user) = (tx.now(), tx.actor().user_id);
    let row = RefValueRow {
        id: Id::new(),
        list: value.list.as_str().to_owned(),
        label: value.label.to_owned(),
        code: value.code.map(str::to_owned),
        color: value.color.as_str().to_owned(),
        position: value.position,
        semantic: value.semantic.map(|s| s.as_str().to_owned()),
        is_default: value.is_default,
        active: true,
        created_at: now,
        updated_at: now,
        created_by: user,
        updated_by: user,
    };
    repo::insert(tx.conn(), &row).await?;
    tx.record(Change::create(ENTITY, row.id, row_json(&row)))
        .await?;
    Ok(row)
}

/// The moves of a reorder: each row whose position changes, with its new position. Empty when nothing moves.
fn plan_reorder(rows: &[RefValueRow], ids: &[Id]) -> Result<Vec<(RefValueRow, i64)>, CoreError> {
    let mismatch = validation("ids", "ref.reorder_mismatch");
    let wanted: HashSet<Id> = ids.iter().copied().collect();
    if wanted.len() != ids.len()
        || ids.len() != rows.len()
        || rows.iter().any(|r| !wanted.contains(&r.id))
    {
        return Err(mismatch);
    }
    let mut moves = Vec::new();
    for (position, id) in (0_i64..).zip(ids) {
        let row = rows.iter().find(|r| r.id == *id).ok_or(mismatch)?;
        if row.position != position {
            moves.push((row.clone(), position));
        }
    }
    Ok(moves)
}

/// Trims a label and checks its length.
fn clean_label(label: &str) -> Result<String, CoreError> {
    let label = label.trim();
    if label.is_empty() {
        return Err(validation("label", "ref.label_required"));
    }
    if label.chars().count() > LABEL_MAX {
        return Err(validation("label", "ref.label_too_long"));
    }
    Ok(label.to_owned())
}

/// Checks a code for `list`: `practice_area` only, `^[A-Z0-9]{1,10}$`; `""` means no code.
fn clean_code(list: RefList, code: &str) -> Result<Option<String>, CoreError> {
    if !list.has_editable_code() {
        return Err(validation("code", "ref.code_not_editable"));
    }
    if code.is_empty() {
        return Ok(None);
    }
    if code.len() > CODE_MAX
        || !code
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
    {
        return Err(validation("code", "ref.code_invalid"));
    }
    Ok(Some(code.to_owned()))
}

/// The label (case-insensitive) and the code must be free in the list, `except` the value being edited.
fn ensure_free(
    rows: &[RefValueRow],
    except: Option<Id>,
    label: Option<&str>,
    code: Option<&str>,
) -> Result<(), CoreError> {
    let others = || rows.iter().filter(move |r| Some(r.id) != except);
    if let Some(label) = label {
        let folded = label.to_lowercase();
        if others().any(|r| r.label.to_lowercase() == folded) {
            return Err(CoreError::Conflict {
                key: "ref.label_taken",
            });
        }
    }
    if let Some(code) = code
        && others().any(|r| r.code.as_deref() == Some(code))
    {
        return Err(CoreError::Conflict {
            key: "ref.code_taken",
        });
    }
    Ok(())
}

/// A row as a `change_log` side: every column.
fn row_json(row: &RefValueRow) -> Value {
    json!({
        "id": row.id.to_string(),
        "list": row.list,
        "label": row.label,
        "code": row.code,
        "color": row.color,
        "position": row.position,
        "semantic": row.semantic,
        "is_default": row.is_default,
        "active": row.active,
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}
