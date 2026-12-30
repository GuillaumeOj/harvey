//! The rules of a client's own fields, on the merged row (stored + patch), in the order of the table of
//! `api-contract.md`. The rules that need the contact are in `client_billing`.

use harvey_db::repos::client::ClientRow;
use harvey_db::repos::contact_point::Owner;
use serde_json::{Value, json};
use sqlx::SqliteConnection;

use super::client_types::{BillingAddress, ClientPatch, ClientStage};
use super::shared::DEFAULT_COUNTRY;
use crate::fields::{clean, invalid, is_country, is_over, set_text};
use crate::identifiers::{compact, compact_vat, valid_siren, valid_vat};
use crate::reference::{self, RefAssignment, RefList, RefSemantic, in_tx};
use crate::{CoreError, Id};

/// `row` with `patch` applied and normalised, then checked. The audit columns are left to the caller.
///
/// A list value is checked when `row` does not have it already: one that was deactivated since stays on its record.
///
/// # Errors
///
/// The first failure, as `Validation { field, key }`; `NotFound { entity: "ref_value" }` for an unknown list value; a
/// database error.
pub(super) async fn merged(
    conn: &mut SqliteConnection,
    row: &ClientRow,
    patch: &ClientPatch,
) -> Result<ClientRow, CoreError> {
    let mut next = row.clone();
    set_statuses(&mut next, patch)?;
    set_value(&mut next.source_id, patch.source_id.as_deref())?;
    set_value(
        &mut next.expected_area_id,
        patch.expected_area_id.as_deref(),
    )?;
    in_tx::ensure_assignable(conn, &newly_assigned(row, &next)).await?;

    let semantic = match next.prospect_status_id {
        Some(id) => in_tx::semantic_of(conn, id).await?,
        None => None,
    };
    if semantic == Some(RefSemantic::Converted) && next.prospect_status_id != row.prospect_status_id
    {
        return Err(invalid("prospect_status_id", "prospect.convert_required"));
    }
    set_lost_reason(
        &mut next.lost_reason,
        &patch.lost_reason,
        semantic == Some(RefSemantic::Lost),
    )?;
    if let Some(text) = &patch.first_contact_date {
        next.first_contact_date = clean(text)
            .map(|date| date.parse())
            .transpose()
            .map_err(|_| invalid("first_contact_date", "client.first_contact_date_invalid"))?;
    }
    if let Some(text) = &patch.short_code {
        next.short_code = short_code(text)?;
    }
    if let Some(is_professional) = patch.is_professional {
        next.is_professional = is_professional;
    }
    set_billing(&mut next, patch)?;
    Ok(next)
}

/// The stage of the patch must be the current one, and so must the stage of the statuses it changes.
fn set_statuses(row: &mut ClientRow, patch: &ClientPatch) -> Result<(), CoreError> {
    let stage = ClientStage::parse(&row.stage)?;
    if patch.stage.is_some_and(|wanted| wanted != stage) {
        return Err(invalid(
            "stage",
            match stage {
                ClientStage::Client => "client.cannot_revert_to_prospect",
                ClientStage::Prospect => "prospect.convert_required",
            },
        ));
    }
    for (field, slot, wanted, of) in [
        (
            "prospect_status_id",
            &mut row.prospect_status_id,
            patch.prospect_status_id,
            ClientStage::Prospect,
        ),
        (
            "client_status_id",
            &mut row.client_status_id,
            patch.client_status_id,
            ClientStage::Client,
        ),
    ] {
        if wanted.is_some() && wanted != *slot {
            if stage != of {
                return Err(invalid(field, "client.status_wrong_stage"));
            }
            *slot = wanted;
        }
    }
    Ok(())
}

/// Applies the patch of an optional list value: `Some("")` clears it. A text that is not an id names no value.
fn set_value(slot: &mut Option<Id>, patch: Option<&str>) -> Result<(), CoreError> {
    if let Some(text) = patch {
        *slot = clean(text)
            .map(|id| id.parse())
            .transpose()
            .map_err(|_| CoreError::NotFound {
                entity: reference::ENTITY,
            })?;
    }
    Ok(())
}

/// The list values of `next` that `row` does not have in the same column.
fn newly_assigned(row: &ClientRow, next: &ClientRow) -> Vec<RefAssignment> {
    [
        (
            "prospect_status_id",
            RefList::ProspectStatus,
            row.prospect_status_id,
            next.prospect_status_id,
        ),
        (
            "client_status_id",
            RefList::ClientStatus,
            row.client_status_id,
            next.client_status_id,
        ),
        (
            "source_id",
            RefList::ProspectSource,
            row.source_id,
            next.source_id,
        ),
        (
            "expected_area_id",
            RefList::PracticeArea,
            row.expected_area_id,
            next.expected_area_id,
        ),
    ]
    .into_iter()
    .filter(|(_, _, before, after)| before != after)
    .filter_map(|(field, list, _, after)| after.map(|id| RefAssignment { field, list, id }))
    .collect()
}

/// A reason goes with a lost status only: any other one clears it and ignores the one sent.
fn set_lost_reason(
    slot: &mut Option<String>,
    patch: &Option<String>,
    is_lost: bool,
) -> Result<(), CoreError> {
    if !is_lost {
        *slot = None;
        return Ok(());
    }
    set_text(slot, patch, clean);
    if slot.is_none() {
        return Err(invalid("lost_reason", "prospect.lost_reason_required"));
    }
    ensure_length("lost_reason", slot.as_deref(), 500)
}

/// The short code to store: trimmed, upper case, 1 to 10 of `A–Z0–9`; `None` when empty. The whole rule is here
/// (SPEC §15 Q7 is open), but for the uniqueness.
fn short_code(text: &str) -> Result<Option<String>, CoreError> {
    let Some(code) = clean(text).map(|code| code.to_ascii_uppercase()) else {
        return Ok(None);
    };
    let is_valid = code.len() <= 10
        && code
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    if is_valid {
        Ok(Some(code))
    } else {
        Err(invalid("short_code", "client.short_code_invalid"))
    }
}

/// The client's own billing values, each one alone.
fn set_billing(row: &mut ClientRow, patch: &ClientPatch) -> Result<(), CoreError> {
    set_text(&mut row.billing_name, &patch.billing_name, clean);
    if let Some(address) = &patch.billing_address {
        set_address(row, address);
    }
    set_text(&mut row.billing_siren, &patch.billing_siren, compact);
    set_text(
        &mut row.billing_vat_number,
        &patch.billing_vat_number,
        compact_vat,
    );

    for (field, value, max) in [
        ("billing_name", &row.billing_name, 200),
        ("billing_address.line1", &row.billing_address_line1, 200),
        ("billing_address.line2", &row.billing_address_line2, 200),
        ("billing_address.postal_code", &row.billing_postal_code, 20),
        ("billing_address.city", &row.billing_city, 100),
    ] {
        ensure_length(field, value.as_deref(), max)?;
    }
    if row
        .billing_country
        .as_deref()
        .is_some_and(|c| !is_country(c))
    {
        return Err(invalid("billing_address.country", "client.country_invalid"));
    }
    if row
        .billing_siren
        .as_deref()
        .is_some_and(|s| !valid_siren(s))
    {
        return Err(invalid("billing_siren", "client.siren_invalid"));
    }
    if row
        .billing_vat_number
        .as_deref()
        .is_some_and(|v| !valid_vat(v))
    {
        return Err(invalid("billing_vat_number", "client.vat_number_invalid"));
    }
    Ok(())
}

/// Replaces the whole address. A country alone is no address: the client follows its contact.
fn set_address(row: &mut ClientRow, address: &BillingAddress) {
    let text = |value: &Option<String>| value.as_deref().and_then(clean);
    row.billing_address_line1 = text(&address.line1);
    row.billing_address_line2 = text(&address.line2);
    row.billing_postal_code = text(&address.postal_code);
    row.billing_city = text(&address.city);
    let is_empty = row.billing_address_line1.is_none()
        && row.billing_address_line2.is_none()
        && row.billing_postal_code.is_none()
        && row.billing_city.is_none();
    row.billing_country = (!is_empty).then(|| {
        text(&address.country).map_or_else(
            || DEFAULT_COUNTRY.to_owned(),
            |country| country.to_ascii_uppercase(),
        )
    });
}

fn ensure_length(field: &'static str, value: Option<&str>, max: usize) -> Result<(), CoreError> {
    if is_over(value, max) {
        return Err(invalid(field, "client.too_long"));
    }
    Ok(())
}

/// A row as a `change_log` side: every column.
pub(super) fn row_json(row: &ClientRow) -> Value {
    let id = |id: Option<Id>| id.map(|id| id.to_string());
    let (person_id, company_id) = match row.owner {
        Owner::Person(id) => (Some(id), None),
        Owner::Company(id) => (None, Some(id)),
    };
    json!({
        "id": row.id.to_string(),
        "person_id": id(person_id),
        "company_id": id(company_id),
        "stage": row.stage,
        "prospect_status_id": id(row.prospect_status_id),
        "client_status_id": id(row.client_status_id),
        "lost_reason": row.lost_reason,
        "source_id": id(row.source_id),
        "expected_area_id": id(row.expected_area_id),
        "first_contact_date": row.first_contact_date.map(|d| d.to_string()),
        "converted_at": row.converted_at.map(|at| at.to_string()),
        "short_code": row.short_code,
        "is_professional": row.is_professional,
        "billing_name": row.billing_name,
        "billing_address_line1": row.billing_address_line1,
        "billing_address_line2": row.billing_address_line2,
        "billing_postal_code": row.billing_postal_code,
        "billing_city": row.billing_city,
        "billing_country": row.billing_country,
        "billing_siren": row.billing_siren,
        "billing_vat_number": row.billing_vat_number,
        "mcp_excluded": row.mcp_excluded,
        "archived_at": row.archived_at.map(|at| at.to_string()),
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}
