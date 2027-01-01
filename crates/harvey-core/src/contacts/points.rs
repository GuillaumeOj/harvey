//! Contact points, on an [`Owner`]: the rules, the change from the stored list to the wanted one, the hard delete.
//!
//! A caller [`plan`]s inside its transaction, writes its own row, then [`Plan::apply`]s.

use std::collections::{HashMap, HashSet};

use harvey_db::repos::company::REGISTERED_ADDRESS_LABEL;
use harvey_db::repos::contact_point::{self as repo, ContactPointRow, Owner};
use serde_json::{Value, json};

use super::CONTACT_POINT;
use super::shared::address_country;
use super::types::{ContactPointInput, ContactPointKind};
use crate::error::intern;
use crate::fields::{clean, invalid, is_country, is_over};
use crate::fold::{fold, phone_key};
use crate::linked_data::{delete_refused, finish_hard_delete};
use crate::{Change, CoreError, Id, WriteTx, redact_change_log};

/// The most points of one owner. It also bounds the interned field paths.
pub(super) const MAX_POINTS: usize = 50;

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
    created: Vec<ContactPointRow>,
}

/// Checks `wanted`, the whole list, and compares it with the stored points of `owner`. Nothing is written.
///
/// # Errors
///
/// `Validation` (see `api-contract.md`), `NotFound { entity: "contact_point" }` for an `id` that is not one of the
/// owner's points, a database error.
pub(super) async fn plan(
    tx: &mut WriteTx<'_>,
    owner: Owner,
    wanted: &[ContactPointInput],
) -> Result<Plan, CoreError> {
    let stored = repo::list(tx.conn(), owner).await?;
    let checked = check(wanted, &stored)?;
    let mut stored: HashMap<Id, ContactPointRow> = stored.into_iter().map(|r| (r.id, r)).collect();
    let mut plan = Plan {
        owner,
        deleted: Vec::new(),
        updated: Vec::new(),
        created: Vec::new(),
    };
    for ((input, (fields, is_primary)), position) in wanted.iter().zip(checked).zip(0_i64..) {
        let before = input
            .id
            .map(|id| stored.remove(&id).ok_or(NOT_FOUND))
            .transpose()?;
        let after = ContactPointRow {
            kind: input.kind.as_str().to_owned(),
            label: stored_label(owner, input.kind, fields.label),
            value: fields.value,
            value_key: fields.value_key,
            address_line1: fields.address_line1,
            address_line2: fields.address_line2,
            postal_code: fields.postal_code,
            city: fields.city,
            country: fields.country,
            is_primary,
            position,
            ..before.clone().unwrap_or_else(|| blank_row(tx, owner))
        };
        match before {
            None => plan.created.push(after),
            Some(before) if after != before => plan.updated.push((before, after)),
            Some(_) => {}
        }
    }
    plan.deleted = stored.into_values().collect();
    plan.deleted.sort_by_key(|row| (row.position, row.id));
    Ok(plan)
}

/// The [`plan`] of a patch: `None` when it leaves the points out, or when they are the stored ones.
///
/// # Errors
///
/// Those of [`plan`].
pub(super) async fn plan_change(
    tx: &mut WriteTx<'_>,
    owner: Owner,
    wanted: Option<&[ContactPointInput]>,
) -> Result<Option<Plan>, CoreError> {
    let Some(wanted) = wanted else {
        return Ok(None);
    };
    let plan = plan(tx, owner, wanted).await?;
    Ok((!plan.is_empty()).then_some(plan))
}

impl Plan {
    /// Whether the wanted list is the stored one.
    fn is_empty(&self) -> bool {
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
        for row in self.created {
            repo::insert(tx.conn(), &row).await?;
            tx.record(Change::create(CONTACT_POINT, row.id, row_json(&row)))
                .await?;
        }
        Ok(())
    }
}

/// A new row with a new id and nothing filled in.
fn blank_row(tx: &WriteTx<'_>, owner: Owner) -> ContactPointRow {
    let (now, user) = (tx.now(), tx.actor().user_id);
    ContactPointRow {
        id: Id::new(),
        owner,
        kind: String::new(),
        label: None,
        value: None,
        value_key: None,
        address_line1: None,
        address_line2: None,
        postal_code: None,
        city: None,
        country: None,
        is_primary: false,
        position: 0,
        created_at: now,
        updated_at: now,
        created_by: user,
        updated_by: user,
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
    // Read before the diffs that hold the owner id are nulled.
    for id in repo::logged_ids(tx.conn(), owner).await? {
        redact_change_log(tx, CONTACT_POINT, id).await?;
    }
    for id in deleted {
        repo::delete(tx.conn(), owner, id)
            .await
            .map_err(|e| delete_refused(e, linked))?;
        finish_hard_delete(tx, CONTACT_POINT, id).await?;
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

/// The label to store: any case or accent variant of « Siège social » on a company's address is written the one way, so
/// that it can be compared as it is.
fn stored_label(owner: Owner, kind: ContactPointKind, label: Option<String>) -> Option<String> {
    match (owner, kind, label) {
        (Owner::Company(_), ContactPointKind::Address, Some(label))
            if fold(&label) == fold(REGISTERED_ADDRESS_LABEL) =>
        {
            Some(REGISTERED_ADDRESS_LABEL.to_owned())
        }
        (_, _, label) => label,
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
        let country = address_country(point.country.as_deref());
        let fields = Fields {
            label,
            address_line1: text(&point.address_line1),
            address_line2: text(&point.address_line2),
            postal_code: text(&point.postal_code),
            city: text(&point.city),
            ..Fields::default()
        };
        if fields.address_line1.is_none() && fields.postal_code.is_none() && fields.city.is_none() {
            return Err(("address_line1", "contact_point.address_required"));
        }
        ensure("address_line1", &fields.address_line1, 200)?;
        ensure("address_line2", &fields.address_line2, 200)?;
        ensure("postal_code", &fields.postal_code, 20)?;
        ensure("city", &fields.city, 100)?;
        if !is_country(&country) {
            return Err(("country", "contact_point.country_invalid"));
        }
        return Ok(Fields {
            country: Some(country),
            ..fields
        });
    }

    let value = text(&point.value).ok_or(("value", "contact_point.value_required"))?;
    let (value, value_key, max, refused) = match point.kind {
        ContactPointKind::Email => {
            let value = lower_domain(&value);
            let key = email_key(&value);
            let refused = key.is_none().then_some("contact_point.email_invalid");
            (value, key, 254, refused)
        }
        ContactPointKind::Phone => {
            let key = number_key(&value);
            let refused = key.is_none().then_some("contact_point.phone_invalid");
            (value, key, 50, refused)
        }
        ContactPointKind::Address | ContactPointKind::Other => (value, None, 500, None),
    };
    let value = Some(value);
    ensure("value", &value, max)?;
    if let Some(key) = refused {
        return Err(("value", key));
    }
    Ok(Fields {
        label,
        value,
        value_key,
        ..Fields::default()
    })
}

/// The `value_key` of an email; `None` for a text that is not one. The duplicate check reads the keys it looks for with
/// this function and [`number_key`], so they are those of the stored points.
pub(super) fn email_key(email: &str) -> Option<String> {
    is_email(email).then(|| fold(email))
}

/// The `value_key` of a phone number; `None` without a digit.
pub(super) fn number_key(phone: &str) -> Option<String> {
    Some(phone_key(phone)).filter(|key| !key.is_empty())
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

/// A row as a `change_log` side: every column. The owner id lets [`hard_delete`] find a removed point again.
fn row_json(row: &ContactPointRow) -> Value {
    let (person_id, company_id) = row.owner.ids();
    json!({
        "id": row.id.to_string(),
        "person_id": person_id.map(|id| id.to_string()),
        "company_id": company_id.map(|id| id.to_string()),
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
