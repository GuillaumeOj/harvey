//! Persons, companies, their contact points, and which of them are prospects or clients (SPEC §3.1, #54).
//!
//! - [`ContactService`]: `service` has its person part, `company_service` its company part, `affiliation_service` the
//!   links between the two (#56), `client_service` its client part (#57).
//! - `duplicate_service`: the records that may be the one being created (#60); its rules are in `duplicate`.
//! - [`billing_profile`]: what an invoice of a client uses.
//! - [`LAST_ACTIVITY_SOURCES`]: what the last activity of a client or prospect is read from.
//! - [`PersonMentionSource`], [`CompanyMentionSource`]: the current label of a mentioned person or company.
//! - `points`: the contact-point rules, written on an owner so that both use them; `shared`: the rest they share.
//!
//! This is personal data: no `Debug` prints a value of a record or a search, and errors and logs carry ids, field names
//! and keys only (NFR-02).

mod affiliation;
mod affiliation_service;
mod affiliation_types;
mod client;
mod client_billing;
mod client_service;
mod client_types;
mod company;
mod company_service;
mod company_types;
mod duplicate;
mod duplicate_service;
mod duplicate_types;
mod last_activity;
mod mentions;
mod person;
mod points;
mod service;
pub(crate) mod shared;
mod types;

pub use affiliation_types::{
    Affiliation, AffiliationCreate, AffiliationParty, AffiliationPatch, AffiliationRole,
};
pub(crate) use client_billing::Contact;
pub use client_billing::billing_profile;
pub(crate) use client_types::kind_and_id;
pub use client_types::{
    BillingAddress, Client, ClientArchiveOptions, ClientBilling, ClientContact, ClientCreate,
    ClientLink, ClientListFilter, ClientPage, ClientPatch, ClientRow, ClientSort, ClientStage,
    ContactKind,
};
pub use company_types::{
    Company, CompanyCreate, CompanyListFilter, CompanyPage, CompanyPatch, CompanyRow, CompanySort,
};
pub use duplicate_types::{DuplicateCandidate, DuplicateCriterion, DuplicateDraft};
pub use last_activity::LAST_ACTIVITY_SOURCES;
pub use mentions::{CompanyMentionSource, PersonMentionSource};
pub use service::ContactService;
pub use types::{
    ArchivedFilter, Civility, CivilityPatch, ContactPoint, ContactPointInput, ContactPointKind,
    Person, PersonCreate, PersonListFilter, PersonPage, PersonPatch, PersonRow, PersonSort,
};
pub(crate) use types::{ascending, default_limit};

/// The `change_log.entity` of a person.
pub const PERSON: &str = "person";
/// The `change_log.entity` of a company.
pub const COMPANY: &str = "company";
/// The `change_log.entity` of a client or prospect.
pub const CLIENT: &str = "client";
/// The `change_log.entity` of a contact point.
pub const CONTACT_POINT: &str = "contact_point";
/// The `change_log.entity` of an affiliation.
pub const PERSON_COMPANY: &str = "person_company";
