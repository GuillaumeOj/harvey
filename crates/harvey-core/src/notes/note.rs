//! The rules of a note's own fields, on the merged row (stored + patch), in the order of the table of
//! `api-contract.md`.

use harvey_db::repos::note::NoteRow;
use harvey_db::repos::{client, matter};
use serde_json::{Value, json};
use sqlx::SqliteConnection;

use super::types::NotePatch;
use crate::CoreError;
use crate::contacts::CLIENT;
use crate::contacts::shared::{NotesPatch, set_notes};
use crate::fields::{ensure_length, invalid, set_parsed};
use crate::matters::MATTER;
use crate::reference::{RefAssignment, RefList, in_tx};

/// The longest title, in characters.
const MAX_TITLE: usize = 200;

/// `row` with `patch` and its parsed `body` applied and normalised, then checked. The audit columns are left to the
/// caller.
///
/// # Errors
///
/// The first failure, as `Validation { field, key }`; `NotFound` (`client`, `matter`, `ref_value`) for an unknown owner
/// or type; a database error.
pub(super) async fn merged(
    conn: &mut SqliteConnection,
    row: &NoteRow,
    patch: &NotePatch,
    body: &NotesPatch,
) -> Result<NoteRow, CoreError> {
    let mut next = row.clone();
    // A text that is not an id names no record.
    let no_client = CoreError::NotFound { entity: CLIENT };
    set_parsed(&mut next.client_id, patch.client_id.as_deref(), no_client)?;
    let no_matter = CoreError::NotFound { entity: MATTER };
    set_parsed(&mut next.matter_id, patch.matter_id.as_deref(), no_matter)?;
    check_owners(conn, row, &next).await?;

    if let Some(at) = patch.occurred_at {
        next.occurred_at = at;
    }
    if let Some(duration) = patch.duration_s {
        if duration.0 < 0 {
            return Err(invalid("duration_s", "note.duration_negative"));
        }
        next.duration_s = Some(duration.0).filter(|seconds| *seconds > 0);
    }
    if let Some(title) = &patch.title {
        title.trim().clone_into(&mut next.title);
    }
    ensure_length("title", Some(&next.title), MAX_TITLE, "note.too_long")?;
    if let Some(type_id) = patch.type_id {
        next.type_id = type_id;
    }
    let note_type = RefAssignment {
        field: "type_id",
        list: RefList::NoteType,
        before: Some(row.type_id),
        after: Some(next.type_id),
    };
    in_tx::ensure_assignable(conn, &[note_type]).await?;
    set_notes(&mut next.body_json, &mut next.body_text, body, "body")?;
    Ok(next)
}

/// Checks what `next` is attached to. An owner that `row` has already may be archived since; a new one may not.
///
/// # Errors
///
/// `NotFound` for an unknown owner; `Validation`: `note.owner_required`, `note.matter_client_mismatch`,
/// `note.owner_archived`; a database error.
async fn check_owners(
    conn: &mut SqliteConnection,
    row: &NoteRow,
    next: &NoteRow,
) -> Result<(), CoreError> {
    if (next.client_id, next.matter_id) == (None, None) {
        return Err(invalid("client_id", "note.owner_required"));
    }
    if (next.client_id, next.matter_id) == (row.client_id, row.matter_id) {
        return Ok(());
    }
    let client = match next.client_id {
        Some(id) => Some(
            client::get(conn, id)
                .await?
                .ok_or(CoreError::NotFound { entity: CLIENT })?,
        ),
        None => None,
    };
    let matter = match next.matter_id {
        Some(id) => Some(
            matter::get(conn, id)
                .await?
                .ok_or(CoreError::NotFound { entity: MATTER })?,
        ),
        None => None,
    };
    if let (Some(client), Some(matter)) = (&client, &matter)
        && matter.client_id != client.id
    {
        return Err(invalid("matter_id", "note.matter_client_mismatch"));
    }
    if next.client_id != row.client_id && client.is_some_and(|c| c.archived_at.is_some()) {
        return Err(invalid("client_id", "note.owner_archived"));
    }
    if next.matter_id != row.matter_id && matter.is_some_and(|m| m.archived_at.is_some()) {
        return Err(invalid("matter_id", "note.owner_archived"));
    }
    Ok(())
}

/// A row as a `change_log` side: every column.
pub(super) fn row_json(row: &NoteRow) -> Value {
    json!({
        "id": row.id.to_string(),
        "client_id": row.client_id.map(|id| id.to_string()),
        "matter_id": row.matter_id.map(|id| id.to_string()),
        "type_id": row.type_id.to_string(),
        "occurred_at": row.occurred_at.to_string(),
        "duration_s": row.duration_s,
        "title": row.title,
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
        "body_text": row.body_text,
        "body_json": row.body_json,
    })
}
