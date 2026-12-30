//! The rules of an affiliation: pure functions on the merged row (stored + patch), and its reading.
//!
//! A period includes both of its days; a date that is missing leaves it open on that side.

use std::cmp::Reverse;
use std::collections::HashMap;

use harvey_db::repos::person_company::{
    self as repo, AffiliationDetailRow, Owner, PersonCompanyRow,
};
use serde_json::{Value, json};
use sqlx::SqliteConnection;

use super::affiliation_types::{Affiliation, AffiliationPatch};
use super::person::search_name;
use super::shared::display_name;
use crate::fields::{clean, invalid};
use crate::fold::fold;
use crate::{CoreError, Id, LocalDate};

const DUPLICATE: CoreError = CoreError::Conflict {
    key: "affiliation.duplicate",
};
const OVERLAP: CoreError = CoreError::Conflict {
    key: "affiliation.overlap",
};

/// `row` with the dates and the primary-contact flag of `patch` applied, the dates checked in the order of the table
/// of `api-contract.md`. The role is checked before, by the caller: that needs the database.
///
/// # Errors
///
/// The first failure, as `Validation { field, key }`.
pub(super) fn merged(
    row: &PersonCompanyRow,
    patch: &AffiliationPatch,
) -> Result<PersonCompanyRow, CoreError> {
    let mut next = row.clone();
    set_date(
        &mut next.start_date,
        "start_date",
        patch.start_date.as_deref(),
    )?;
    set_date(&mut next.end_date, "end_date", patch.end_date.as_deref())?;
    if !in_order(next.start_date, next.end_date) {
        return Err(invalid("end_date", "affiliation.end_before_start"));
    }
    if let Some(is_primary_contact) = patch.is_primary_contact {
        next.is_primary_contact = is_primary_contact;
    }
    Ok(next)
}

fn set_date(
    slot: &mut Option<LocalDate>,
    field: &'static str,
    patch: Option<&str>,
) -> Result<(), CoreError> {
    if let Some(text) = patch {
        *slot = clean(text)
            .map(|date| date.parse())
            .transpose()
            .map_err(|_| invalid(field, "affiliation.date_invalid"))?;
    }
    Ok(())
}

/// Whether a period may start on `start` and end on `end`: always, when one is open.
fn in_order(start: Option<LocalDate>, end: Option<LocalDate>) -> bool {
    match (start, end) {
        (Some(start), Some(end)) => start <= end,
        _ => true,
    }
}

/// Checks `row` against `siblings`, the other links of the same person, company and role.
///
/// # Errors
///
/// `Conflict`: `affiliation.duplicate` when one has the same `start_date`, else `affiliation.overlap` when one shares
/// a day.
pub(super) fn ensure_no_conflict(
    row: &PersonCompanyRow,
    siblings: &[PersonCompanyRow],
) -> Result<(), CoreError> {
    if siblings.iter().any(|s| s.start_date == row.start_date) {
        return Err(DUPLICATE);
    }
    let shares_a_day = |s: &PersonCompanyRow| {
        in_order(s.start_date, row.end_date) && in_order(row.start_date, s.end_date)
    };
    if siblings.iter().any(shares_a_day) {
        return Err(OVERLAP);
    }
    Ok(())
}

/// Whether a link that ends on `end_date` is active on `today`: its last day counts, and one that starts later is
/// active too. The names of the list rows follow the same rule in SQL (`repos::person_company`).
pub(super) fn is_active(end_date: Option<LocalDate>, today: LocalDate) -> bool {
    end_date.is_none_or(|end| end >= today)
}

/// The links of `owner`: the active ones first, then the latest `start_date` (none last), then the other side by name
/// as the lists sort it (a person by last name), then the id.
///
/// # Errors
///
/// `Internal` for a stored colour the schema forbids; a database error.
pub(super) async fn affiliations_of(
    conn: &mut SqliteConnection,
    owner: Owner,
    today: LocalDate,
) -> Result<Vec<Affiliation>, CoreError> {
    let mut rows = repo::details_of(conn, owner).await?;
    rows.sort_by_cached_key(|row| {
        (
            !is_active(row.link.end_date, today),
            Reverse(row.link.start_date),
            other_side(row, owner),
            row.link.id,
        )
    });
    rows.into_iter()
        .map(|row| Affiliation::from_row(row, today))
        .collect()
}

/// The folded name of the side that is not `owner`.
fn other_side(row: &AffiliationDetailRow, owner: Owner) -> String {
    match owner {
        Owner::Person(_) => fold(&row.company.name),
        Owner::Company(_) => search_name(&row.person.last_name, row.person.first_name.as_deref()),
    }
}

/// The names to show on each row of a list page.
pub(super) type NamesById = HashMap<Id, Vec<String>>;

/// For each person of a page, the names of the companies of their active links.
///
/// # Errors
///
/// A database error.
pub(super) async fn company_names(
    conn: &mut SqliteConnection,
    person_ids: &[Id],
    today: LocalDate,
) -> Result<NamesById, CoreError> {
    let companies = repo::active_companies(conn, person_ids, today).await?;
    Ok(distinct_names(
        companies
            .into_iter()
            .map(|(id, company)| (id, company.name)),
    ))
}

/// For each company of a page, the names of the persons of its active links.
///
/// # Errors
///
/// A database error.
pub(super) async fn person_names(
    conn: &mut SqliteConnection,
    company_ids: &[Id],
    today: LocalDate,
) -> Result<NamesById, CoreError> {
    let persons = repo::active_persons(conn, company_ids, today).await?;
    Ok(distinct_names(persons.into_iter().map(|(id, person)| {
        (
            id,
            display_name(person.first_name.as_deref(), &person.last_name),
        )
    })))
}

/// The names of each id in their order, two records of the same name shown once.
fn distinct_names(names: impl Iterator<Item = (Id, String)>) -> NamesById {
    let mut by_id = NamesById::new();
    for (id, name) in names {
        let known = by_id.entry(id).or_default();
        if !known.contains(&name) {
            known.push(name);
        }
    }
    by_id
}

/// A row as a `change_log` side: every column. The ids of both sides let a hard delete find a removed link again.
pub(super) fn row_json(row: &PersonCompanyRow) -> Value {
    json!({
        "id": row.id.to_string(),
        "person_id": row.person_id.to_string(),
        "company_id": row.company_id.to_string(),
        "role_id": row.role_id.to_string(),
        "start_date": row.start_date.map(|d| d.to_string()),
        "end_date": row.end_date.map(|d| d.to_string()),
        "is_primary_contact": row.is_primary_contact,
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}
