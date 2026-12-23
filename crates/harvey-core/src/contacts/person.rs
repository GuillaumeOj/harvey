//! The rules of a person's own fields: pure functions on the merged row (stored + patch).

use harvey_db::repos::person::PersonRow;
use serde_json::{Value, json};

use super::types::PersonPatch;
use crate::fields::{clean, invalid, is_over};
use crate::fold::fold;
use crate::richtext::{RichTextColumns, RichTextError};
use crate::{CoreError, LocalDate};

/// The notes of a patch, parsed before the write transaction: `None` leaves the stored ones. The error waits for its
/// turn in the order of the rules.
pub(super) type NotesPatch = Option<Result<RichTextColumns, RichTextError>>;

/// Parses the notes of `patch`.
pub(super) fn parse_notes(patch: &PersonPatch) -> NotesPatch {
    patch
        .notes
        .as_ref()
        .map(|notes| notes.to_rich_text().map(|n| n.to_columns()))
}

/// `row` with `patch` applied and normalised, checked in the order of the table of `api-contract.md`. The audit
/// columns are left to the caller.
///
/// # Errors
///
/// The first failure, as `Validation { field, key }`.
pub(super) fn merged(
    row: &PersonRow,
    patch: &PersonPatch,
    notes: &NotesPatch,
    today: LocalDate,
) -> Result<PersonRow, CoreError> {
    let mut next = row.clone();
    if let Some(civility) = patch.civility {
        next.civility = civility.value().map(|c| c.as_str().to_owned());
    }
    if let Some(last_name) = &patch.last_name {
        last_name.trim().clone_into(&mut next.last_name);
    }
    set_text(&mut next.first_name, patch.first_name.as_deref());
    set_text(&mut next.birth_place, patch.birth_place.as_deref());
    set_text(&mut next.nationality, patch.nationality.as_deref());
    set_text(&mut next.profession, patch.profession.as_deref());

    if next.last_name.is_empty() {
        return Err(invalid("last_name", "person.last_name_required"));
    }
    ensure_length("last_name", Some(&next.last_name), 100)?;
    ensure_length("first_name", next.first_name.as_deref(), 100)?;
    if let Some(text) = &patch.birth_date {
        next.birth_date = clean(text)
            .map(|date| date.parse())
            .transpose()
            .map_err(|_| invalid("birth_date", "person.birth_date_invalid"))?;
    }
    if next.birth_date.is_some_and(|date| date > today) {
        return Err(invalid("birth_date", "person.birth_date_future"));
    }
    ensure_length("birth_place", next.birth_place.as_deref(), 200)?;
    ensure_length("profession", next.profession.as_deref(), 200)?;
    ensure_length("nationality", next.nationality.as_deref(), 100)?;
    if let Some(notes) = notes {
        let columns = notes.as_ref().map_err(|e| e.for_field("notes"))?;
        next.notes_json.clone_from(&columns.json);
        next.notes_text.clone_from(&columns.text);
    }
    next.search_name = search_name(&next);
    Ok(next)
}

/// The folded `last_name first_name`.
fn search_name(row: &PersonRow) -> String {
    let first_name = row.first_name.as_deref().unwrap_or_default();
    fold(&format!("{} {first_name}", row.last_name))
}

/// Applies a patch field: `None` leaves `slot`.
fn set_text(slot: &mut Option<String>, patch: Option<&str>) {
    if let Some(text) = patch {
        *slot = clean(text);
    }
}

fn ensure_length(field: &'static str, value: Option<&str>, max: usize) -> Result<(), CoreError> {
    if is_over(value, max) {
        return Err(invalid(field, "person.too_long"));
    }
    Ok(())
}

/// A row as a `change_log` side: every column.
pub(super) fn row_json(row: &PersonRow) -> Value {
    json!({
        "id": row.id.to_string(),
        "civility": row.civility,
        "first_name": row.first_name,
        "last_name": row.last_name,
        "birth_date": row.birth_date.map(|d| d.to_string()),
        "birth_place": row.birth_place,
        "nationality": row.nationality,
        "profession": row.profession,
        "notes_json": row.notes_json,
        "notes_text": row.notes_text,
        "search_name": row.search_name,
        "archived_at": row.archived_at.map(|at| at.to_string()),
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}
