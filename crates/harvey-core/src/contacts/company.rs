//! The rules of a company's own fields: pure functions on the merged row (stored + patch).

use harvey_db::repos::company::CompanyRow;
use serde_json::{Value, json};

use super::company_types::CompanyPatch;
use super::shared::{NotesPatch, set_notes, set_text};
use crate::CoreError;
use crate::fields::{invalid, is_over};
use crate::fold::fold;
use crate::identifiers::{
    compact, compact_vat, valid_siren, valid_siret, valid_vat_format, vat_siren,
};
use crate::links::{LinkScheme, check_href};

/// `row` with `patch` applied and normalised, checked in the order of the table of `api-contract.md`. The audit
/// columns are left to the caller.
///
/// The whole row is checked, not only what the patch sets: a new SIREN can be refused on the stored SIRET.
///
/// # Errors
///
/// The first failure, as `Validation { field, key }`.
pub(super) fn merged(
    row: &CompanyRow,
    patch: &CompanyPatch,
    notes: &NotesPatch,
) -> Result<CompanyRow, CoreError> {
    let mut next = row.clone();
    if let Some(name) = &patch.name {
        name.trim().clone_into(&mut next.name);
    }
    set_text(&mut next.legal_form, patch.legal_form.as_deref());
    if let Some(siren) = &patch.siren {
        next.siren = compact(siren);
    }
    if let Some(siret) = &patch.siret {
        next.siret = compact(siret);
    }
    if let Some(vat_number) = &patch.vat_number {
        next.vat_number = compact_vat(vat_number);
    }
    set_text(&mut next.website, patch.website.as_deref());

    if next.name.is_empty() {
        return Err(invalid("name", "company.name_required"));
    }
    if is_over(Some(&next.name), 200) {
        return Err(invalid("name", "company.too_long"));
    }
    if is_over(next.legal_form.as_deref(), 100) {
        return Err(invalid("legal_form", "company.too_long"));
    }
    check_identifiers(&next)?;
    if let Some(website) = &next.website
        && check_href(website) != Ok(LinkScheme::Https)
    {
        return Err(invalid("website", "company.website_invalid"));
    }
    set_notes(&mut next.notes_json, &mut next.notes_text, notes)?;
    next.search_name = fold(&next.name);
    Ok(next)
}

/// The SIREN, then the SIRET, then the VAT number: each one alone, then against the SIREN.
fn check_identifiers(row: &CompanyRow) -> Result<(), CoreError> {
    let siren = row.siren.as_deref();
    if siren.is_some_and(|siren| !valid_siren(siren)) {
        return Err(invalid("siren", "company.siren_invalid"));
    }
    if let Some(siret) = &row.siret {
        if !valid_siret(siret) {
            return Err(invalid("siret", "company.siret_invalid"));
        }
        if siren.is_some_and(|siren| !siret.starts_with(siren)) {
            return Err(invalid("siret", "company.siret_siren_mismatch"));
        }
    }
    if let Some(vat) = &row.vat_number {
        let embedded = vat_siren(vat);
        let valid = if vat.starts_with("FR") {
            embedded.is_some()
        } else {
            valid_vat_format(vat)
        };
        if !valid {
            return Err(invalid("vat_number", "company.vat_number_invalid"));
        }
        if let (Some(embedded), Some(siren)) = (embedded, siren)
            && embedded != siren
        {
            return Err(invalid("vat_number", "company.vat_siren_mismatch"));
        }
    }
    Ok(())
}

/// A row as a `change_log` side: every column.
pub(super) fn row_json(row: &CompanyRow) -> Value {
    json!({
        "id": row.id.to_string(),
        "name": row.name,
        "legal_form": row.legal_form,
        "siren": row.siren,
        "siret": row.siret,
        "vat_number": row.vat_number,
        "website": row.website,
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
