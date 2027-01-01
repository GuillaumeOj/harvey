//! The IPC types of companies: `api-contract.md` of #55.

use std::fmt;

use harvey_db::repos::company as repo;
use harvey_db::repos::contact_point::ContactPointRow;
use serde::{Deserialize, Serialize};
use specta::Type;

use super::affiliation::NamesById;
use super::affiliation_types::Affiliation;
use super::client_types::ClientLink;
use super::shared::{contact_points, stored_notes};
use super::types::{ArchivedFilter, ContactPoint, ContactPointInput, ascending, default_limit};
use crate::matters::MatterRole;
use crate::richtext::RichTextDocument;
use crate::settings::SortDirection;
use crate::{CoreError, Id, UtcInstant, redacted_debug};

/// A company with its contact points, by position, and its affiliations. `Debug` shows the id only.
///
/// The registered address is the first point of kind `address` labelled « Siège social ».
#[derive(Clone, PartialEq, Serialize, Type)]
#[allow(missing_docs)] // the fields are the columns of `company` (docs/schema.md)
pub struct Company {
    pub id: Id,
    pub name: String,
    /// Free text: « SARL », « SAS »…
    pub legal_form: Option<String>,
    /// 9 digits.
    pub siren: Option<String>,
    /// 14 digits.
    pub siret: Option<String>,
    /// Upper case, without spaces.
    pub vat_number: Option<String>,
    /// An `https` URL.
    pub website: Option<String>,
    /// `None` when empty.
    pub notes: Option<RichTextDocument>,
    pub contact_points: Vec<ContactPoint>,
    /// The active ones first, then the latest `start_date`. Read-only here: the `affiliation_*` commands change them.
    pub affiliations: Vec<Affiliation>,
    /// The client or prospect record of the company, archived or not. Its changes do not move `updated_at`.
    pub client: Option<ClientLink>,
    /// Its roles in matters, one per party: live matters first, then the latest opened. Read-only here: the
    /// `matter_party_*` commands change them, without moving `updated_at`.
    pub matter_roles: Vec<MatterRole>,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(Company, id);

impl Company {
    /// The company of a stored row, its points, its affiliations, its client record and its roles in matters.
    ///
    /// # Errors
    ///
    /// `Internal` for a stored value the schema forbids or notes that do not parse.
    pub(super) fn from_rows(
        row: repo::CompanyRow,
        points: Vec<ContactPointRow>,
        affiliations: Vec<Affiliation>,
        client: Option<ClientLink>,
        matter_roles: Vec<MatterRole>,
    ) -> Result<Self, CoreError> {
        Ok(Self {
            id: row.id,
            name: row.name,
            legal_form: row.legal_form,
            siren: row.siren,
            siret: row.siret,
            vat_number: row.vat_number,
            website: row.website,
            notes: stored_notes(super::COMPANY, row.id, row.notes_json.as_deref())?,
            contact_points: contact_points(points)?,
            affiliations,
            client,
            matter_roles,
            archived_at: row.archived_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
        })
    }
}

/// A new company. `Debug` shows no field.
#[derive(Clone, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Company`
pub struct CompanyCreate {
    pub name: String,
    #[serde(default)]
    pub legal_form: Option<String>,
    #[serde(default)]
    pub siren: Option<String>,
    #[serde(default)]
    pub siret: Option<String>,
    #[serde(default)]
    pub vat_number: Option<String>,
    #[serde(default)]
    pub website: Option<String>,
    #[serde(default)]
    pub notes: Option<RichTextDocument>,
    /// An `id` here is refused: the company has no point yet.
    #[serde(default)]
    pub contact_points: Vec<ContactPointInput>,
}

impl fmt::Debug for CompanyCreate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CompanyCreate").finish_non_exhaustive()
    }
}

/// A change to a company. `None` leaves a field as it is, `Some("")` clears it. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Company`
pub struct CompanyPatch {
    /// `Some("")` is refused.
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub legal_form: Option<String>,
    #[serde(default)]
    pub siren: Option<String>,
    #[serde(default)]
    pub siret: Option<String>,
    #[serde(default)]
    pub vat_number: Option<String>,
    #[serde(default)]
    pub website: Option<String>,
    /// `[]` clears the notes.
    #[serde(default)]
    pub notes: Option<RichTextDocument>,
    /// The whole wanted list: a stored point that is missing is deleted, the order gives the positions.
    #[serde(default)]
    pub contact_points: Option<Vec<ContactPointInput>>,
}

impl fmt::Debug for CompanyPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CompanyPatch").finish_non_exhaustive()
    }
}

impl From<CompanyCreate> for CompanyPatch {
    /// The patch that turns a blank company into this one.
    fn from(input: CompanyCreate) -> Self {
        Self {
            name: Some(input.name),
            legal_form: input.legal_form,
            siren: input.siren,
            siret: input.siret,
            vat_number: input.vat_number,
            website: input.website,
            notes: input.notes,
            contact_points: Some(input.contact_points),
        }
    }
}

/// What a company list is sorted by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum CompanySort {
    /// Name, without case or accents.
    #[default]
    Name,
    /// Creation date.
    Created,
    /// Last change.
    Updated,
}

impl From<CompanySort> for repo::CompanySort {
    fn from(sort: CompanySort) -> Self {
        match sort {
            CompanySort::Name => Self::Name,
            CompanySort::Created => Self::Created,
            CompanySort::Updated => Self::Updated,
        }
    }
}

/// The search, filter, order and page of a company list. `Debug` leaves the query and the legal forms out.
#[derive(Clone, PartialEq, Eq, Deserialize, Type)]
pub struct CompanyListFilter {
    /// Words to find in the name, an email, the SIREN or the SIRET, or a phone number; empty is no search.
    #[serde(default)]
    pub query: Option<String>,
    /// Companies of any of these legal forms, ASCII case ignored. Blank entries are dropped; none left is all.
    #[serde(default)]
    pub legal_forms: Vec<String>,
    /// Live ones by default.
    #[serde(default)]
    pub archived: ArchivedFilter,
    /// By name by default.
    #[serde(default)]
    pub sort: CompanySort,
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

impl Default for CompanyListFilter {
    fn default() -> Self {
        Self {
            query: None,
            legal_forms: Vec::new(),
            archived: ArchivedFilter::default(),
            sort: CompanySort::default(),
            direction: ascending(),
            offset: 0,
            limit: default_limit(),
        }
    }
}

impl fmt::Debug for CompanyListFilter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CompanyListFilter")
            .field("archived", &self.archived)
            .field("sort", &self.sort)
            .field("direction", &self.direction)
            .field("offset", &self.offset)
            .field("limit", &self.limit)
            .finish_non_exhaustive()
    }
}

/// One page of a company list. `Debug` shows the ids only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct CompanyPage {
    /// The companies of the page.
    pub rows: Vec<CompanyRow>,
    /// The companies that match, all pages.
    pub total: u32,
}

impl CompanyPage {
    /// The page of stored rows, with the names of their persons.
    ///
    /// # Errors
    ///
    /// `Internal` for a total out of range.
    pub(super) fn from_rows(
        page: repo::CompanyPage,
        mut persons: NamesById,
    ) -> Result<Self, CoreError> {
        Ok(Self {
            rows: page
                .rows
                .into_iter()
                .map(|row| {
                    let persons = persons.remove(&row.id).unwrap_or_default();
                    CompanyRow::from_row(row, persons)
                })
                .collect(),
            total: u32::try_from(page.total).map_err(|_| CoreError::Internal)?,
        })
    }
}

/// One line of a company list. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are those of `Company`
pub struct CompanyRow {
    pub id: Id,
    pub name: String,
    pub legal_form: Option<String>,
    pub siren: Option<String>,
    /// Of the registered address, else of the primary one, else of the first one.
    pub city: Option<String>,
    /// The primary email, else the first one.
    pub email: Option<String>,
    /// The primary phone, else the first one.
    pub phone: Option<String>,
    /// The distinct names (« Prénom Nom ») of the persons of its active affiliations, by last name.
    pub persons: Vec<String>,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
}

redacted_debug!(CompanyRow, id);

impl CompanyRow {
    fn from_row(row: repo::CompanyListRow, persons: Vec<String>) -> Self {
        Self {
            id: row.id,
            name: row.name,
            legal_form: row.legal_form,
            siren: row.siren,
            city: row.city,
            email: row.email,
            phone: row.phone,
            persons,
            archived_at: row.archived_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn inputs_default_what_is_left_out() {
        let filter: CompanyListFilter = serde_json::from_value(json!({})).unwrap();
        assert_eq!(filter, CompanyListFilter::default());
        assert_eq!(filter.limit, 100);

        let nulls = json!({ "name": null, "siren": null, "notes": null, "contact_points": null });
        for patch in [json!({}), nulls] {
            assert_eq!(
                serde_json::from_value::<CompanyPatch>(patch).unwrap(),
                CompanyPatch::default()
            );
        }
        let create: CompanyCreate = serde_json::from_value(json!({ "name": "ACME" })).unwrap();
        assert!(create.contact_points.is_empty());
    }
}
