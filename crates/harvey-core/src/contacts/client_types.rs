//! The IPC types of clients and prospects: `api-contract.md` of #57.

use std::fmt;

use harvey_db::repos::client as repo;
use harvey_db::repos::contact_point::Owner;
use serde::{Deserialize, Serialize};
use specta::Type;

use super::company_types::CompanyCreate;
use super::shared::{display_name, list_name};
use super::types::{ArchivedFilter, ContactPoint, PersonCreate, ascending, default_limit};
use crate::reference::{RefSemantic, RefTag};
use crate::settings::SortDirection;
use crate::{CoreError, Id, LocalDate, UtcInstant, redacted_debug};

/// Where a client record stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ClientStage {
    /// Not a client yet.
    Prospect,
    /// A client, converted or created as one.
    Client,
}

impl ClientStage {
    /// The stored text, which is also the serde name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Prospect => "prospect",
            Self::Client => "client",
        }
    }

    pub(crate) fn parse(text: &str) -> Result<Self, CoreError> {
        match text {
            "prospect" => Ok(Self::Prospect),
            "client" => Ok(Self::Client),
            _ => Err(CoreError::Internal),
        }
    }
}

/// What a client record is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ContactKind {
    /// A person.
    Person,
    /// A company.
    Company,
}

/// The kind and the id of `owner`.
pub(crate) const fn kind_and_id(owner: Owner) -> (ContactKind, Id) {
    match owner {
        Owner::Person(id) => (ContactKind::Person, id),
        Owner::Company(id) => (ContactKind::Company, id),
    }
}

/// A postal address to bill. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `ContactPoint`
pub struct BillingAddress {
    #[serde(default)]
    pub line1: Option<String>,
    #[serde(default)]
    pub line2: Option<String>,
    #[serde(default)]
    pub postal_code: Option<String>,
    #[serde(default)]
    pub city: Option<String>,
    /// ISO 3166-1 alpha-2. `"FR"` when left out of an input; always there in an answer.
    #[serde(default)]
    pub country: Option<String>,
}

impl fmt::Debug for BillingAddress {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BillingAddress").finish_non_exhaustive()
    }
}

/// What an invoice of a client uses: the client's own values, else those of its contact. `Debug` shows no field.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are those of `Client`
pub struct ClientBilling {
    pub name: String,
    pub address: Option<BillingAddress>,
    pub siren: Option<String>,
    pub vat_number: Option<String>,
}

impl fmt::Debug for ClientBilling {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ClientBilling").finish_non_exhaustive()
    }
}

/// The person or the company of a client. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct ClientContact {
    /// A person or a company.
    pub kind: ContactKind,
    /// The id of the person or the company.
    pub id: Id,
    /// « Prénom Nom », or the company name.
    pub display_name: String,
    /// When the person or the company was archived.
    pub archived_at: Option<UtcInstant>,
}

redacted_debug!(ClientContact, id);

/// A client or a prospect. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are the columns of `client` (docs/schema.md)
pub struct Client {
    pub id: Id,
    pub stage: ClientStage,
    pub contact: ClientContact,
    /// Those of the person or the company, by position.
    pub contact_points: Vec<ContactPoint>,
    /// `None` on a client created directly.
    pub prospect_status: Option<RefTag>,
    /// `None` on a prospect.
    pub client_status: Option<RefTag>,
    /// Only with a status of semantic `lost`.
    pub lost_reason: Option<String>,
    pub source: Option<RefTag>,
    pub expected_area: Option<RefTag>,
    pub first_contact_date: Option<LocalDate>,
    pub converted_at: Option<UtcInstant>,
    pub short_code: Option<String>,
    pub is_professional: bool,
    /// The client's own value; `None` follows the contact, like the next three.
    pub billing_name: Option<String>,
    pub billing_address: Option<BillingAddress>,
    pub billing_siren: Option<String>,
    pub billing_vat_number: Option<String>,
    /// What an invoice would use.
    pub billing: ClientBilling,
    /// Read only until #114.
    pub mcp_excluded: bool,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(Client, id);

/// The client record of a person or a company, as they show it. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct ClientLink {
    /// The id of the client record.
    pub id: Id,
    /// Its stage.
    pub stage: ClientStage,
    /// The status of that stage.
    pub status: RefTag,
    /// When the client record was archived.
    pub archived_at: Option<UtcInstant>,
}

redacted_debug!(ClientLink, id);

/// A new client or prospect. `Debug` shows the stage only.
#[derive(Clone, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Client`
pub struct ClientCreate {
    /// Exactly one of `person_id`, `company_id`, `new_person` and `new_company`.
    #[serde(default)]
    pub person_id: Option<Id>,
    #[serde(default)]
    pub company_id: Option<Id>,
    /// A person to create in the same transaction.
    #[serde(default)]
    pub new_person: Option<PersonCreate>,
    /// A company to create in the same transaction.
    #[serde(default)]
    pub new_company: Option<CompanyCreate>,
    pub stage: ClientStage,
    /// The default of the list when left out, like `client_status_id`.
    #[serde(default)]
    pub prospect_status_id: Option<Id>,
    #[serde(default)]
    pub client_status_id: Option<Id>,
    #[serde(default)]
    pub lost_reason: Option<String>,
    #[serde(default)]
    pub source_id: Option<String>,
    #[serde(default)]
    pub expected_area_id: Option<String>,
    /// `YYYY-MM-DD`. When left out: today on a prospect, none on a client.
    #[serde(default)]
    pub first_contact_date: Option<String>,
    #[serde(default)]
    pub short_code: Option<String>,
    /// When left out: yes for a company, no for a person.
    #[serde(default)]
    pub is_professional: Option<bool>,
    #[serde(default)]
    pub billing_name: Option<String>,
    #[serde(default)]
    pub billing_address: Option<BillingAddress>,
    #[serde(default)]
    pub billing_siren: Option<String>,
    #[serde(default)]
    pub billing_vat_number: Option<String>,
}

impl fmt::Debug for ClientCreate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ClientCreate")
            .field("stage", &self.stage)
            .finish_non_exhaustive()
    }
}

/// A change to a client or prospect. `None` leaves a field as it is, `Some("")` clears it. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Eq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Client`
pub struct ClientPatch {
    /// Only the current stage is accepted: `prospect_convert` changes it.
    #[serde(default)]
    pub stage: Option<ClientStage>,
    /// A status cannot be cleared.
    #[serde(default)]
    pub prospect_status_id: Option<Id>,
    #[serde(default)]
    pub client_status_id: Option<Id>,
    #[serde(default)]
    pub lost_reason: Option<String>,
    #[serde(default)]
    pub source_id: Option<String>,
    #[serde(default)]
    pub expected_area_id: Option<String>,
    #[serde(default)]
    pub first_contact_date: Option<String>,
    #[serde(default)]
    pub short_code: Option<String>,
    #[serde(default)]
    pub is_professional: Option<bool>,
    #[serde(default)]
    pub billing_name: Option<String>,
    /// The whole address; one without a line, a postal code or a city clears it.
    #[serde(default)]
    pub billing_address: Option<BillingAddress>,
    #[serde(default)]
    pub billing_siren: Option<String>,
    #[serde(default)]
    pub billing_vat_number: Option<String>,
}

impl fmt::Debug for ClientPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ClientPatch").finish_non_exhaustive()
    }
}

impl From<ClientCreate> for ClientPatch {
    /// The patch that turns a blank record of the right contact into this one.
    fn from(input: ClientCreate) -> Self {
        Self {
            stage: Some(input.stage),
            prospect_status_id: input.prospect_status_id,
            client_status_id: input.client_status_id,
            lost_reason: input.lost_reason,
            source_id: input.source_id,
            expected_area_id: input.expected_area_id,
            first_contact_date: input.first_contact_date,
            short_code: input.short_code,
            is_professional: input.is_professional,
            billing_name: input.billing_name,
            billing_address: input.billing_address,
            billing_siren: input.billing_siren,
            billing_vat_number: input.billing_vat_number,
        }
    }
}

/// What `client_archive` did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct ClientArchived {
    /// The client as it is now.
    pub client: Client,
    /// The matters this call archived, oldest first; empty without the cascade.
    pub matter_ids: Vec<Id>,
}

/// What `client_archive` does besides archiving the record.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ClientArchiveOptions {
    /// Also archives the client's matters whose status is `open`, even when the client is archived already.
    pub archive_open_matters: bool,
}

/// What a client list is sorted by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ClientSort {
    /// Persons by last name and companies by name, without case or accents.
    #[default]
    Name,
    /// Prospects before clients, then the position of the status in its list.
    Status,
    /// Last activity; records without any come last in both directions.
    LastActivity,
}

impl From<ClientSort> for repo::ClientSort {
    fn from(sort: ClientSort) -> Self {
        match sort {
            ClientSort::Name => Self::Name,
            ClientSort::Status => Self::Status,
            ClientSort::LastActivity => Self::LastActivity,
        }
    }
}

/// The search, filters, order and page of a client list. `Debug` leaves the query out.
#[derive(Clone, PartialEq, Eq, Deserialize, Type)]
pub struct ClientListFilter {
    /// Both by default.
    #[serde(default)]
    pub stage: Option<ClientStage>,
    /// Words to find in the name; empty is no search.
    #[serde(default)]
    pub query: Option<String>,
    /// The status of the current stage is any of these; none is all.
    #[serde(default)]
    pub status_ids: Vec<Id>,
    /// The semantic of that status is any of these; none is all.
    #[serde(default)]
    pub semantics: Vec<RefSemantic>,
    /// The expected practice area is any of these; none is all.
    #[serde(default)]
    pub expected_area_ids: Vec<Id>,
    /// Live ones by default.
    #[serde(default)]
    pub archived: ArchivedFilter,
    /// By name by default.
    #[serde(default)]
    pub sort: ClientSort,
    /// Ascending by default.
    #[serde(default = "ascending")]
    pub direction: SortDirection,
    /// Rows to skip.
    #[serde(default)]
    pub offset: u32,
    /// The size of the page, 1 to 500; 100 by default.
    #[serde(default = "default_limit")]
    pub limit: u32,
}

impl Default for ClientListFilter {
    fn default() -> Self {
        Self {
            stage: None,
            query: None,
            status_ids: Vec::new(),
            semantics: Vec::new(),
            expected_area_ids: Vec::new(),
            archived: ArchivedFilter::default(),
            sort: ClientSort::default(),
            direction: ascending(),
            offset: 0,
            limit: default_limit(),
        }
    }
}

impl fmt::Debug for ClientListFilter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ClientListFilter")
            .field("stage", &self.stage)
            .field("status_ids", &self.status_ids)
            .field("semantics", &self.semantics)
            .field("expected_area_ids", &self.expected_area_ids)
            .field("archived", &self.archived)
            .field("sort", &self.sort)
            .field("direction", &self.direction)
            .field("offset", &self.offset)
            .field("limit", &self.limit)
            .finish_non_exhaustive()
    }
}

/// One page of a client list. `Debug` shows the ids only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct ClientPage {
    /// The records of the page.
    pub rows: Vec<ClientRow>,
    /// The records that match, all pages.
    pub total: u32,
}

/// One line of a client list. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are those of `Client`
pub struct ClientRow {
    pub id: Id,
    pub stage: ClientStage,
    pub kind: ContactKind,
    /// « Prénom Nom », or the company name.
    pub display_name: String,
    /// « Nom Prénom », or the company name: what the list is sorted by.
    pub list_name: String,
    /// The status of the current stage.
    pub status: RefTag,
    pub expected_area: Option<RefTag>,
    pub source: Option<RefTag>,
    pub first_contact_date: Option<LocalDate>,
    /// The last thing that happened with the client, from `LAST_ACTIVITY_SOURCES`.
    pub last_activity: Option<LocalDate>,
    pub archived_at: Option<UtcInstant>,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(ClientRow, id);

impl ClientRow {
    /// The line of a stored row, whose raw activity is on the local date `last_activity`.
    ///
    /// # Errors
    ///
    /// `Internal` for a stored value the schema forbids.
    pub(super) fn from_row(
        row: repo::ClientListRow,
        last_activity: Option<LocalDate>,
    ) -> Result<Self, CoreError> {
        Ok(Self {
            id: row.id,
            stage: ClientStage::parse(&row.stage)?,
            kind: kind_and_id(row.owner).0,
            display_name: display_name(row.first_name.as_deref(), &row.name),
            list_name: list_name(row.first_name.as_deref(), &row.name),
            status: row.status.try_into()?,
            expected_area: row.expected_area.map(TryInto::try_into).transpose()?,
            source: row.source.map(TryInto::try_into).transpose()?,
            first_contact_date: row.first_contact_date,
            last_activity,
            archived_at: row.archived_at,
            updated_at: row.updated_at,
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn stages_store_their_serde_name() {
        for stage in [ClientStage::Prospect, ClientStage::Client] {
            assert_eq!(json!(stage), stage.as_str());
            assert_eq!(ClientStage::parse(stage.as_str()), Ok(stage));
        }
        assert_eq!(ClientStage::parse("x"), Err(CoreError::Internal));
    }

    #[test]
    fn inputs_default_what_is_left_out() {
        let filter: ClientListFilter = serde_json::from_value(json!({})).unwrap();
        assert_eq!(filter, ClientListFilter::default());
        assert_eq!(filter.limit, 100);

        let nulls = json!({
            "stage": null, "prospect_status_id": null, "source_id": null, "is_professional": null,
            "billing_address": null,
        });
        for patch in [json!({}), nulls] {
            assert_eq!(
                serde_json::from_value::<ClientPatch>(patch).unwrap(),
                ClientPatch::default()
            );
        }
        let create: ClientCreate = serde_json::from_value(json!({ "stage": "client" })).unwrap();
        assert_eq!((create.person_id, create.company_id), (None, None));
        let address: BillingAddress = serde_json::from_value(json!({ "city": "Lyon" })).unwrap();
        assert_eq!(address.country, None);
    }
}
