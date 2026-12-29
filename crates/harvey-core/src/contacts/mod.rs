//! Persons, companies and their contact points (SPEC §3.1, #54).
//!
//! - [`ContactService`]: persons today; #55 adds companies to it.
//! - [`PersonMentionSource`]: the current label of a mentioned person.
//! - `points`: the contact-point rules, written on an owner so that both use them.
//!
//! This is personal data: no `Debug` prints a value of a record or a search, and errors and logs carry ids, field names
//! and keys only (NFR-02).

mod mentions;
mod person;
mod points;
mod service;
mod types;

pub use mentions::PersonMentionSource;
pub use service::ContactService;
pub use types::{
    ArchivedFilter, Civility, CivilityPatch, ContactPoint, ContactPointInput, ContactPointKind,
    Person, PersonCreate, PersonListFilter, PersonPage, PersonPatch, PersonRow, PersonSort,
};

/// The `change_log.entity` of a person.
pub const PERSON: &str = "person";
/// The `change_log.entity` of a contact point.
pub const CONTACT_POINT: &str = "contact_point";
