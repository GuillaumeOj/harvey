//! Contact points, on an [`Owner`]: the rules, the change from the stored list to the wanted one, the hard delete.
//!
//! A caller [`plan`]s inside its transaction, writes its own row, then [`Plan::apply`]s.

use std::collections::{HashMap, HashSet};

use harvey_db::repos::contact_point::{self as repo, ContactPointRow, Owner};
use serde_json::{Value, json};
use sqlx::SqliteConnection;

use super::types::{ContactPointInput, ContactPointKind};
use super::{CONTACT_POINT, clean, delete_refused, invalid, is_over};
use crate::error::intern;
use crate::fold::{fold, phone_key};
use crate::{Change, CoreError, Id, WriteTx, redact_change_log};

/// The most points of one owner. It also bounds the interned field paths.
const MAX_POINTS: usize = 50;
/// The country of an address that names none.
const DEFAULT_COUNTRY: &str = "FR";

const NOT_FOUND: CoreError = CoreError::NotFound {
    entity: CONTACT_POINT,
};

/// The normalised columns of a wanted point. It has no `Debug`: it is personal data.
#[derive(Default)]
struct Fields {
    label: Option<String>,
    value: Option<String>,
    value_key: Option<String>,
    address_line1: Option<String>,
    address_line2: Option<String>,
    postal_code: Option<String>,
    city: Option<String>,
    country: Option<String>,
}

/// The writes that turn the stored points of an owner into the wanted ones.
pub(super) struct Plan {
    owner: Owner,
    /// Stored points that are not wanted any more.
    deleted: Vec<ContactPointRow>,
    /// `(before, after)`, only those that differ.
    updated: Vec<(ContactPointRow, ContactPointRow)>,
    created: Vec<NewPoint>,
}

struct NewPoint {
    kind: ContactPointKind,
    fields: Fields,
    is_primary: bool,
    position: i64,
}

/// Checks `wanted`, the whole list, and compares it with the stored points of `owner`. Nothing is written.
///
/// # Errors
///
/// `Validation` (see `api-contract.md`), `NotFound { entity: "contact_point" }` for an `id` that is not one of the
/// owner's points, a database error.
pub(super) async fn plan(
    conn: &mut SqliteConnection,
    owner: Owner,
    wanted: &[ContactPointInput],
) -> Result<Plan, CoreError> {
    let stored = repo::list(conn, owner).await?;
    let checked = check(wanted, &stored)?;
    let mut stored: HashMap<Id, ContactPointRow> = stored.into_iter().map(|r| (r.id, r)).collect();
    let mut plan = Plan {
        owner,
        deleted: Vec::new(),
        updated: Vec::new(),
        created: Vec::new(),
    };
    for ((input, (fields, is_primary)), position) in wanted.iter().zip(checked).zip(0_i64..) {
        let Some(id) = input.id else {
            plan.created.push(NewPoint {
                kind: input.kind,
                fields,
                is_primary,
                position,
            });
            continue;
        };
        let before = stored.remove(&id).ok_or(NOT_FOUND)?;
        let after = ContactPointRow {
            kind: input.kind.as_str().to_owned(),
            label: fields.label,
            value: fields.value,
            value_key: fields.value_key,
            address_line1: fields.address_line1,
            address_line2: fields.address_line2,
            postal_code: fields.postal_code,
            city: fields.city,
            country: fields.country,
            is_primary,
            position,
            ..before.clone()
        };
        if after != before {
            plan.updated.push((before, after));
        }
    }
    plan.deleted = stored.into_values().collect();
    plan.deleted.sort_by_key(|row| (row.position, row.id));
    Ok(plan)
}

impl Plan {
    /// Whether the wanted list is the stored one.
    pub(super) fn is_empty(&self) -> bool {
        self.deleted.is_empty() && self.updated.is_empty() && self.created.is_empty()
    }

    /// Writes the plan, with one `change_log` row per point.
    ///
    /// # Errors
    ///
    /// A database error.
    pub(super) async fn apply(self, tx: &mut WriteTx<'_>) -> Result<(), CoreError> {
        let user = tx.actor().user_id;
        for row in self.deleted {
            repo::delete(tx.conn(), self.owner, row.id).await?;
            tx.record(Change::delete(CONTACT_POINT, row.id, row_json(&row)))
                .await?;
        }
        // The primary indexes are checked at each statement: every flag that goes or changes kind is cleared before one
        // is set.
        for (before, after) in &self.updated {
            if before.is_primary && !(after.is_primary && after.kind == before.kind) {
                repo::unset_primary(tx.conn(), self.owner, before.id).await?;
            }
        }
        for (before, mut after) in self.updated {
            after.updated_at = tx.touch(before.updated_at);
            after.updated_by = user;
            repo::update(tx.conn(), &after).await?;
            tx.record(Change::update(
                CONTACT_POINT,
                after.id,
                row_json(&before),
                row_json(&after),
            ))
            .await?;
        }
        for new in self.created {
            let row = ContactPointRow {
                id: Id::new(),
                owner: self.owner,
                kind: new.kind.as_str().to_owned(),
                label: new.fields.label,
                value: new.fields.value,
                value_key: new.fields.value_key,
                address_line1: new.fields.address_line1,
                address_line2: new.fields.address_line2,
                postal_code: new.fields.postal_code,
                city: new.fields.city,
                country: new.fields.country,
                is_primary: new.is_primary,
                position: new.position,
                created_at: tx.now(),
                updated_at: tx.now(),
                created_by: user,
                updated_by: user,
            };
            repo::insert(tx.conn(), &row).await?;
            tx.record(Change::create(CONTACT_POINT, row.id, row_json(&row)))
                .await?;
        }
        Ok(())
    }
}

/// The contact-point half of an owner's hard delete (FR-08): deletes the points, nulls the diffs of every point the
/// owner ever had (one removed long ago still has its email there) and records a `hard_delete` per deleted point.
///
/// # Errors
///
/// `Conflict { key: linked }` when a foreign key refuses; a database error.
pub(super) async fn hard_delete(
    tx: &mut WriteTx<'_>,
    owner: Owner,
    linked: &'static str,
) -> Result<(), CoreError> {
    let deleted: Vec<Id> = repo::list(tx.conn(), owner)
        .await?
        .iter()
        .map(|row| row.id)
        .collect();
    let mut ever: HashSet<Id> = repo::logged_ids(tx.conn(), owner)
        .await?
        .into_iter()
        .collect();
    ever.extend(&deleted);
    for id in &deleted {
        repo::delete(tx.conn(), owner, *id)
            .await
            .map_err(|e| delete_refused(e, linked))?;
    }
    for id in ever {
        redact_change_log(tx, CONTACT_POINT, id).await?;
    }
    for id in deleted {
        tx.record(Change::hard_delete(CONTACT_POINT, id)).await?;
    }
    Ok(())
}

/// The normalised fields and the primary flag of each wanted point, in order.
fn check(
    wanted: &[ContactPointInput],
    stored: &[ContactPointRow],
) -> Result<Vec<(Fields, bool)>, CoreError> {
    if wanted.len() > MAX_POINTS {
        return Err(invalid("contact_points", "contact_point.too_many"));
    }
    let mut ids = HashSet::new();
    if !wanted.iter().filter_map(|p| p.id).all(|id| ids.insert(id)) {
        return Err(invalid("contact_points", "contact_point.duplicate_id"));
    }
    wanted
        .iter()
        .enumerate()
        .map(|(index, point)| {
            let fields =
                normalised(point).map_err(|(field, key)| invalid(path(index, field), key))?;
            let is_primary = keeps_primary(index, wanted, stored)
                .map_err(|key| invalid(path(index, "is_primary"), key))?;
            Ok((fields, is_primary))
        })
        .collect()
}

/// `contact_points.<index>.<field>`: at most [`MAX_POINTS`] indexes and the field names below.
fn path(index: usize, field: &'static str) -> &'static str {
    intern(&format!("contact_points.{index}.{field}"))
}

/// Whether the point at `index` ends up primary. When several points of its kind are marked, the only one that was not
/// already the primary of that kind wins; with none or several such points, the second marked one is refused.
fn keeps_primary(
    index: usize,
    wanted: &[ContactPointInput],
    stored: &[ContactPointRow],
) -> Result<bool, &'static str> {
    let point = &wanted[index];
    if !point.is_primary {
        return Ok(false);
    }
    let marked: Vec<usize> = (0..wanted.len())
        .filter(|&i| wanted[i].is_primary && wanted[i].kind == point.kind)
        .collect();
    if marked.len() == 1 {
        return Ok(true);
    }
    let was_primary = |i: usize| {
        stored.iter().any(|row| {
            Some(row.id) == wanted[i].id && row.is_primary && row.kind == point.kind.as_str()
        })
    };
    let mut newly = marked.iter().copied().filter(|&i| !was_primary(i));
    match (newly.next(), newly.next()) {
        (Some(winner), None) => Ok(winner == index),
        _ if index == marked[0] => Ok(true),
        _ => Err("contact_point.multiple_primary"),
    }
}

/// The columns of `point`, or the first refused field and its key.
fn normalised(point: &ContactPointInput) -> Result<Fields, (&'static str, &'static str)> {
    const TOO_LONG: &str = "contact_point.too_long";
    let text = |value: &Option<String>| value.as_deref().and_then(clean);
    let ensure = |field, value: &Option<String>, max| {
        if is_over(value.as_deref(), max) {
            Err((field, TOO_LONG))
        } else {
            Ok(())
        }
    };

    let label = text(&point.label);
    ensure("label", &label, 100)?;
    if point.kind == ContactPointKind::Address {
        let fields = Fields {
            label,
            address_line1: text(&point.address_line1),
            address_line2: text(&point.address_line2),
            postal_code: text(&point.postal_code),
            city: text(&point.city),
            country: Some(text(&point.country).map_or_else(
                || DEFAULT_COUNTRY.to_owned(),
                |country| country.to_ascii_uppercase(),
            )),
            ..Fields::default()
        };
        if fields.address_line1.is_none() && fields.postal_code.is_none() && fields.city.is_none() {
            return Err(("address_line1", "contact_point.address_required"));
        }
        ensure("address_line1", &fields.address_line1, 200)?;
        ensure("address_line2", &fields.address_line2, 200)?;
        ensure("postal_code", &fields.postal_code, 20)?;
        ensure("city", &fields.city, 100)?;
        if !fields.country.as_deref().is_some_and(is_country) {
            return Err(("country", "contact_point.country_invalid"));
        }
        return Ok(fields);
    }

    let value = text(&point.value).ok_or(("value", "contact_point.value_required"))?;
    let (value, value_key, max) = match point.kind {
        ContactPointKind::Email => {
            let value = lower_domain(&value);
            let key = fold(&value);
            (value, Some(key), 254)
        }
        ContactPointKind::Phone => {
            let key = phone_key(&value);
            (value, Some(key), 50)
        }
        ContactPointKind::Address | ContactPointKind::Other => (value, None, 500),
    };
    let value = Some(value);
    ensure("value", &value, max)?;
    match point.kind {
        ContactPointKind::Email if !value.as_deref().is_some_and(is_email) => {
            return Err(("value", "contact_point.email_invalid"));
        }
        ContactPointKind::Phone if value_key.as_deref().is_none_or(str::is_empty) => {
            return Err(("value", "contact_point.phone_invalid"));
        }
        _ => {}
    }
    Ok(Fields {
        label,
        value,
        value_key,
        ..Fields::default()
    })
}

/// The email with its domain in lower case; the part before `@` as typed.
fn lower_domain(email: &str) -> String {
    match email.rsplit_once('@') {
        Some((local, domain)) => format!("{local}@{}", domain.to_lowercase()),
        None => email.to_owned(),
    }
}

/// No whitespace, one `@`, 1 to 64 characters before it, then a domain with a dot and no empty label.
fn is_email(text: &str) -> bool {
    let Some((local, domain)) = text.split_once('@') else {
        return false;
    };
    !text.contains(char::is_whitespace)
        && !domain.contains('@')
        && (1..=64).contains(&local.chars().count())
        && domain.contains('.')
        && domain.split('.').all(|label| !label.is_empty())
}

fn is_country(text: &str) -> bool {
    text.len() == 2 && text.bytes().all(|b| b.is_ascii_uppercase())
}

/// A row as a `change_log` side: every column. The owner id lets [`hard_delete`] find a removed point again.
fn row_json(row: &ContactPointRow) -> Value {
    let (person_id, company_id) = match row.owner {
        Owner::Person(id) => (Some(id.to_string()), None),
        Owner::Company(id) => (None, Some(id.to_string())),
    };
    json!({
        "id": row.id.to_string(),
        "person_id": person_id,
        "company_id": company_id,
        "kind": row.kind,
        "label": row.label,
        "value": row.value,
        "value_key": row.value_key,
        "address_line1": row.address_line1,
        "address_line2": row.address_line2,
        "postal_code": row.postal_code,
        "city": row.city,
        "country": row.country,
        "is_primary": row.is_primary,
        "position": row.position,
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}
