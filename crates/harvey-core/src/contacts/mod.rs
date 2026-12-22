//! Persons, companies and their contact points (SPEC §3.1, #54).
//!
//! - [`ContactService`]: persons today; #55 adds companies to it.
//! - `points`: the contact-point rules, written on an owner so that both use them.
//!
//! Everything here is personal data: no type derives `Debug`, and errors and logs carry ids, field names and keys only
//! (NFR-02).

mod person;
mod points;
mod service;
mod types;

pub use service::ContactService;
pub use types::{
    ArchivedFilter, Civility, CivilityPatch, ContactPoint, ContactPointInput, ContactPointKind,
    Person, PersonCreate, PersonListFilter, PersonPage, PersonPatch, PersonRow, PersonSort,
};

/// The `change_log.entity` of a person.
pub const PERSON: &str = "person";
/// The `change_log.entity` of a contact point.
pub const CONTACT_POINT: &str = "contact_point";

const fn invalid(field: &'static str, key: &'static str) -> crate::CoreError {
    crate::CoreError::Validation { field, key }
}

/// `text` trimmed; nothing when that leaves it empty.
fn clean(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

/// Whether `value` is over `max` characters.
fn is_over(value: Option<&str>, max: usize) -> bool {
    value.is_some_and(|text| text.chars().count() > max)
}

/// The error of a refused hard delete: `Conflict { key: linked }` when a foreign key refuses it, so a column missing
/// from [`LINKED_DATA`](crate::linked_data::LINKED_DATA) still gives the right message.
fn delete_refused(error: harvey_db::DbError, linked: &'static str) -> crate::CoreError {
    if error.is_foreign_key() {
        crate::CoreError::Conflict { key: linked }
    } else {
        error.into()
    }
}
