//! The rules of a party, on the merged row (stored + patch), in the order of the table of `api-contract.md` of #71, and
//! what persons and companies read of their parties.

use harvey_db::repos::matter_party::{self as repo, MatterPartyRow, Owner, PartyOwner};
use serde_json::{Value, json};
use sqlx::SqliteConnection;

use super::party_types::{MatterPartyPatch, MatterRole};
use crate::contacts::shared::{NotesPatch, contact_name, set_notes};
use crate::fields::{clean, ensure_length, invalid, set_text};
use crate::reference::{RefList, in_tx};
use crate::{CoreError, Id};

const TOO_LONG: &str = "party.too_long";
/// The longest free name, court, chamber and case number, in characters.
const MAX_TEXT: usize = 200;
/// The longest other references, in characters.
const MAX_REFERENCES: usize = 500;

/// `row` with `patch` applied and normalised, then checked. `stored_role` is the role the party has today, which it can
/// keep once deactivated: `None` for a new one. The audit columns and the duplicate are left to the caller.
///
/// # Errors
///
/// The first failure, as `Validation { field, key }`; `NotFound` for an unknown person, company or role (`ref_value`); a
/// database error.
pub(super) async fn merged(
    conn: &mut SqliteConnection,
    row: &MatterPartyRow,
    stored_role: Option<Id>,
    patch: &MatterPartyPatch,
    notes: &NotesPatch,
) -> Result<MatterPartyRow, CoreError> {
    let mut next = row.clone();
    if let Some(owner) = given_owner(patch)? {
        if let Some(contact) = owner.contact() {
            // `NotFound` unless it exists, archived or not.
            contact_name(conn, contact).await?;
        }
        next.owner = owner;
    } else if stored_role.is_none() {
        return Err(OWNER_REQUIRED);
    }
    if let Some(role_id) = patch.role_id {
        next.role_id = role_id;
    }
    in_tx::ensure_selectable(
        conn,
        next.role_id,
        RefList::PartyRole,
        "role_id",
        stored_role,
    )
    .await?;
    set_text(&mut next.court, &patch.court, clean);
    set_text(&mut next.chamber, &patch.chamber, clean);
    set_text(&mut next.case_number, &patch.case_number, clean);
    set_text(&mut next.other_references, &patch.other_references, clean);
    for (field, value, max) in [
        ("court", &next.court, MAX_TEXT),
        ("chamber", &next.chamber, MAX_TEXT),
        ("case_number", &next.case_number, MAX_TEXT),
        ("other_references", &next.other_references, MAX_REFERENCES),
    ] {
        ensure_length(field, value.as_deref(), max, TOO_LONG)?;
    }
    set_notes(&mut next.notes_json, &mut next.notes_text, notes, "notes")?;
    Ok(next)
}

const OWNER_REQUIRED: CoreError = invalid("person_id", "party.owner_required");

/// The owner that `patch` gives, `None` when it gives none. That the contact exists is left to the caller.
///
/// # Errors
///
/// `Validation`: `person_id` when it gives several, `free_name` when that is blank or too long.
fn given_owner(patch: &MatterPartyPatch) -> Result<Option<PartyOwner>, CoreError> {
    let owner = match (patch.person_id, patch.company_id, &patch.free_name) {
        (None, None, None) => return Ok(None),
        (Some(id), None, None) => PartyOwner::Contact(Owner::Person(id)),
        (None, Some(id), None) => PartyOwner::Contact(Owner::Company(id)),
        (None, None, Some(name)) => {
            let name = clean(name).ok_or(invalid("free_name", "party.free_name_required"))?;
            ensure_length("free_name", Some(&name), MAX_TEXT, TOO_LONG)?;
            PartyOwner::Free(name)
        }
        _ => return Err(OWNER_REQUIRED),
    };
    Ok(Some(owner))
}

/// The roles of `owner` in matters, one per party: live matters first, then the latest opened, then the reference, then
/// the position. A matter where they are only the client is not one.
///
/// # Errors
///
/// `Internal` for a stored value the schema forbids; a database error.
pub(crate) async fn party_roles_for(
    conn: &mut SqliteConnection,
    owner: Owner,
) -> Result<Vec<MatterRole>, CoreError> {
    repo::roles_of(conn, owner)
        .await?
        .into_iter()
        .map(TryInto::try_into)
        .collect()
}

/// A row as a `change_log` side: every column. The ids of the owner let a hard delete find a party that left it.
pub(super) fn row_json(row: &MatterPartyRow) -> Value {
    let (person_id, company_id) = row.owner.contact().map_or((None, None), Owner::ids);
    let free_name = match &row.owner {
        PartyOwner::Free(name) => Some(name),
        PartyOwner::Contact(_) => None,
    };
    json!({
        "id": row.id.to_string(),
        "matter_id": row.matter_id.to_string(),
        "person_id": person_id.map(|id| id.to_string()),
        "company_id": company_id.map(|id| id.to_string()),
        "free_name": free_name,
        "role_id": row.role_id.to_string(),
        "court": row.court,
        "chamber": row.chamber,
        "case_number": row.case_number,
        "other_references": row.other_references,
        "notes_json": row.notes_json,
        "notes_text": row.notes_text,
        "position": row.position,
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}
