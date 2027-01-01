//! The rules of a matter's own fields, on the merged row (stored + patch), in the order of the table of
//! `api-contract.md`.

use harvey_db::repos::matter::MatterRow;
use serde_json::{Value, json};
use sqlx::SqliteConnection;

use super::types::MatterPatch;
use crate::contacts::shared::{NotesPatch, set_notes};
use crate::fields::{ensure_length, invalid, set_date, set_parsed};
use crate::fold::fold;
use crate::reference::{self, MatterSemantic, RefAssignment, RefList, in_tx};
use crate::{CoreError, Id, UtcInstant};

const TOO_LONG: &str = "matter.too_long";
/// The longest title and the longest reference, in characters.
const MAX_TEXT: usize = 200;

/// `row` with `patch` applied and normalised, then checked. `now` is the `closed_at` of a matter that closes. The audit
/// columns are left to the caller.
///
/// # Errors
///
/// The first failure, as `Validation { field, key }`; `NotFound { entity: "ref_value" }` for an unknown list value; a
/// database error.
pub(super) async fn merged(
    conn: &mut SqliteConnection,
    row: &MatterRow,
    patch: &MatterPatch,
    summary: &NotesPatch,
    now: UtcInstant,
) -> Result<MatterRow, CoreError> {
    let mut next = row.clone();
    if patch.client_id.is_some_and(|id| id != row.client_id) {
        return Err(invalid("client_id", "matter.client_immutable"));
    }
    if let Some(title) = &patch.title {
        title.trim().clone_into(&mut next.title);
    }
    if next.title.is_empty() {
        return Err(invalid("title", "matter.title_required"));
    }
    ensure_length("title", Some(&next.title), MAX_TEXT, TOO_LONG)?;
    // A new matter whose reference is still to be generated has an empty one and none in its patch.
    if let Some(reference) = &patch.reference {
        reference.trim().clone_into(&mut next.reference);
        if next.reference.is_empty() {
            return Err(invalid("reference", "matter.reference_required"));
        }
        ensure_length("reference", Some(&next.reference), MAX_TEXT, TOO_LONG)?;
    }
    let bad_date = ("opened_date", "matter.opened_date_invalid");
    let mut opened = Some(next.opened_date);
    set_date(
        &mut opened,
        patch.opened_date.as_deref(),
        bad_date.0,
        bad_date.1,
    )?;
    next.opened_date = opened.ok_or(invalid(bad_date.0, bad_date.1))?;

    if let Some(status) = patch.status_id {
        next.status_id = status;
    }
    // A text that is not an id names no value.
    let unknown = CoreError::NotFound {
        entity: reference::ENTITY,
    };
    set_parsed(
        &mut next.practice_area_id,
        patch.practice_area_id.as_deref(),
        unknown,
    )?;
    in_tx::ensure_assignable(conn, &assignments(row, &next)).await?;
    if next.status_id != row.status_id {
        let before = semantic(conn, row.status_id).await?;
        let after = semantic(conn, next.status_id).await?;
        next.closed_at = closed_at(before, after, row.closed_at, now);
    }
    set_notes(
        &mut next.summary_json,
        &mut next.summary_text,
        summary,
        "summary",
    )?;
    next.search_title = search_title(&next);
    Ok(next)
}

/// The two list columns, from `row` to `next`.
fn assignments(row: &MatterRow, next: &MatterRow) -> [RefAssignment; 2] {
    [
        RefAssignment {
            field: "status_id",
            list: RefList::MatterStatus,
            before: Some(row.status_id),
            after: Some(next.status_id),
        },
        RefAssignment {
            field: "practice_area_id",
            list: RefList::PracticeArea,
            before: row.practice_area_id,
            after: next.practice_area_id,
        },
    ]
}

/// What the matter status `id` means.
async fn semantic(conn: &mut SqliteConnection, id: Id) -> Result<MatterSemantic, CoreError> {
    in_tx::semantic_of(conn, id)
        .await?
        // `trg_matter_status_id_list_*`: a stored status is of a list whose values all have a semantic.
        .ok_or(CoreError::Internal)?
        .try_into()
}

/// When a matter that goes from a status to another was closed (FR-20): `now` when it closes, nothing when it opens
/// again, the `stored` instant otherwise.
fn closed_at(
    before: MatterSemantic,
    after: MatterSemantic,
    stored: Option<UtcInstant>,
    now: UtcInstant,
) -> Option<UtcInstant> {
    match (before, after) {
        (MatterSemantic::Open, MatterSemantic::Closed) => Some(now),
        (MatterSemantic::Closed, MatterSemantic::Open) => None,
        (MatterSemantic::Open, MatterSemantic::Open)
        | (MatterSemantic::Closed, MatterSemantic::Closed) => stored,
    }
}

/// The folded title, a line feed, the folded reference. [`fold`] leaves no line feed in either, and it sorts before any
/// of their characters.
pub(super) fn search_title(row: &MatterRow) -> String {
    format!("{}\n{}", fold(&row.title), fold(&row.reference))
}

/// A row as a `change_log` side: every column.
pub(super) fn row_json(row: &MatterRow) -> Value {
    json!({
        "id": row.id.to_string(),
        "reference": row.reference,
        "client_id": row.client_id.to_string(),
        "title": row.title,
        "search_title": row.search_title,
        "practice_area_id": row.practice_area_id.map(|id| id.to_string()),
        "status_id": row.status_id.to_string(),
        "opened_date": row.opened_date.to_string(),
        "closed_at": row.closed_at.map(|at| at.to_string()),
        "summary_json": row.summary_json,
        "summary_text": row.summary_text,
        "mcp_excluded": row.mcp_excluded,
        "archived_at": row.archived_at.map(|at| at.to_string()),
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}
