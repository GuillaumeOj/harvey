//! The IPC types of persons and contact points: `api-contract.md` of #54.

use std::fmt;

use harvey_db::repos::contact_point::ContactPointRow;
use harvey_db::repos::person as repo;
use serde::{Deserialize, Serialize};
use specta::Type;

use super::affiliation::NamesById;
use super::affiliation_types::Affiliation;
use super::client_types::ClientLink;
use super::shared::{contact_points, stored_notes};
use crate::matters::MatterRole;
use crate::richtext::RichTextDocument;
use crate::settings::SortDirection;
use crate::{CoreError, Id, LocalDate, UtcInstant, redacted_debug};

/// A person's civility.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum Civility {
    /// « Monsieur ».
    Monsieur,
    /// « Madame ».
    Madame,
}

impl Civility {
    /// The stored text, which is also the serde name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Monsieur => "monsieur",
            Self::Madame => "madame",
        }
    }

    fn parse(text: &str) -> Result<Self, CoreError> {
        match text {
            "monsieur" => Ok(Self::Monsieur),
            "madame" => Ok(Self::Madame),
            _ => Err(CoreError::Internal),
        }
    }
}

/// A change of civility: one of [`Civility`], or none.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum CivilityPatch {
    /// « Monsieur ».
    Monsieur,
    /// « Madame ».
    Madame,
    /// Clears it.
    None,
}

impl CivilityPatch {
    /// The civility to store.
    #[must_use]
    pub const fn value(self) -> Option<Civility> {
        match self {
            Self::Monsieur => Some(Civility::Monsieur),
            Self::Madame => Some(Civility::Madame),
            Self::None => None,
        }
    }
}

impl From<Civility> for CivilityPatch {
    fn from(civility: Civility) -> Self {
        match civility {
            Civility::Monsieur => Self::Monsieur,
            Civility::Madame => Self::Madame,
        }
    }
}

/// What a contact point is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ContactPointKind {
    /// An email address.
    Email,
    /// A phone number.
    Phone,
    /// A postal address.
    Address,
    /// Anything else, as free text.
    Other,
}

impl ContactPointKind {
    /// The stored text, which is also the serde name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Email => "email",
            Self::Phone => "phone",
            Self::Address => "address",
            Self::Other => "other",
        }
    }

    fn parse(text: &str) -> Result<Self, CoreError> {
        match text {
            "email" => Ok(Self::Email),
            "phone" => Ok(Self::Phone),
            "address" => Ok(Self::Address),
            "other" => Ok(Self::Other),
            _ => Err(CoreError::Internal),
        }
    }
}

/// A contact point of a person or a company. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are the columns of `contact_point` (docs/schema.md)
pub struct ContactPoint {
    pub id: Id,
    pub kind: ContactPointKind,
    pub label: Option<String>,
    /// The email, the phone or the text; `None` on an address.
    pub value: Option<String>,
    pub address_line1: Option<String>,
    pub address_line2: Option<String>,
    pub postal_code: Option<String>,
    pub city: Option<String>,
    /// ISO 3166-1 alpha-2 on an address, else `None`.
    pub country: Option<String>,
    pub is_primary: bool,
}

redacted_debug!(ContactPoint, id);

impl TryFrom<ContactPointRow> for ContactPoint {
    type Error = CoreError;

    /// `Internal` for a kind the table's `CHECK` forbids.
    fn try_from(row: ContactPointRow) -> Result<Self, CoreError> {
        Ok(Self {
            id: row.id,
            kind: ContactPointKind::parse(&row.kind)?,
            label: row.label,
            value: row.value,
            address_line1: row.address_line1,
            address_line2: row.address_line2,
            postal_code: row.postal_code,
            city: row.city,
            country: row.country,
            is_primary: row.is_primary,
        })
    }
}

/// A wanted contact point, always sent whole: a field left out is empty. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `ContactPoint`
pub struct ContactPointInput {
    /// The stored point to change; `None` adds one.
    #[serde(default)]
    pub id: Option<Id>,
    pub kind: ContactPointKind,
    #[serde(default)]
    pub label: Option<String>,
    /// Ignored on an address.
    #[serde(default)]
    pub value: Option<String>,
    /// Ignored, like the other address fields, on anything but an address.
    #[serde(default)]
    pub address_line1: Option<String>,
    #[serde(default)]
    pub address_line2: Option<String>,
    #[serde(default)]
    pub postal_code: Option<String>,
    #[serde(default)]
    pub city: Option<String>,
    /// `"FR"` on an address when left out or empty.
    #[serde(default)]
    pub country: Option<String>,
    #[serde(default)]
    pub is_primary: bool,
}

redacted_debug!(ContactPointInput, id);

/// A person with their contact points, by position, and their affiliations. `Debug` shows the id only.
#[derive(Clone, PartialEq, Serialize, Type)]
#[allow(missing_docs)] // the fields are the columns of `person` (docs/schema.md)
pub struct Person {
    pub id: Id,
    pub civility: Option<Civility>,
    pub first_name: Option<String>,
    pub last_name: String,
    pub birth_date: Option<LocalDate>,
    pub birth_place: Option<String>,
    pub nationality: Option<String>,
    pub profession: Option<String>,
    /// `None` when empty.
    pub notes: Option<RichTextDocument>,
    pub contact_points: Vec<ContactPoint>,
    /// The active ones first, then the latest `start_date`. Read-only here: the `affiliation_*` commands change them.
    pub affiliations: Vec<Affiliation>,
    /// The client or prospect record of the person, archived or not. Its changes do not move `updated_at`.
    pub client: Option<ClientLink>,
    /// Their roles in matters, one per party: live matters first, then the latest opened. Read-only here: the
    /// `matter_party_*` commands change them, without moving `updated_at`.
    pub matter_roles: Vec<MatterRole>,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(Person, id);

impl Person {
    /// The person of a stored row, its points, its affiliations, its client record and its roles in matters.
    ///
    /// # Errors
    ///
    /// `Internal` for a stored value the schema forbids or notes that do not parse.
    pub(super) fn from_rows(
        row: repo::PersonRow,
        points: Vec<ContactPointRow>,
        affiliations: Vec<Affiliation>,
        client: Option<ClientLink>,
        matter_roles: Vec<MatterRole>,
    ) -> Result<Self, CoreError> {
        Ok(Self {
            id: row.id,
            civility: civility(row.civility.as_deref())?,
            first_name: row.first_name,
            last_name: row.last_name,
            birth_date: row.birth_date,
            birth_place: row.birth_place,
            nationality: row.nationality,
            profession: row.profession,
            notes: stored_notes(super::PERSON, row.id, row.notes_json.as_deref())?,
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

fn civility(stored: Option<&str>) -> Result<Option<Civility>, CoreError> {
    stored.map(Civility::parse).transpose()
}

/// A new person. `Debug` shows no field.
#[derive(Clone, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Person`
pub struct PersonCreate {
    #[serde(default)]
    pub civility: Option<Civility>,
    #[serde(default)]
    pub first_name: Option<String>,
    pub last_name: String,
    /// `YYYY-MM-DD`.
    #[serde(default)]
    pub birth_date: Option<String>,
    #[serde(default)]
    pub birth_place: Option<String>,
    #[serde(default)]
    pub nationality: Option<String>,
    #[serde(default)]
    pub profession: Option<String>,
    #[serde(default)]
    pub notes: Option<RichTextDocument>,
    /// An `id` here is refused: the person has no point yet.
    #[serde(default)]
    pub contact_points: Vec<ContactPointInput>,
}

impl fmt::Debug for PersonCreate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PersonCreate").finish_non_exhaustive()
    }
}

/// A change to a person. `None` leaves a field as it is, `Some("")` clears it. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Person`
pub struct PersonPatch {
    #[serde(default)]
    pub civility: Option<CivilityPatch>,
    #[serde(default)]
    pub first_name: Option<String>,
    /// `Some("")` is refused.
    #[serde(default)]
    pub last_name: Option<String>,
    #[serde(default)]
    pub birth_date: Option<String>,
    #[serde(default)]
    pub birth_place: Option<String>,
    #[serde(default)]
    pub nationality: Option<String>,
    #[serde(default)]
    pub profession: Option<String>,
    /// `[]` clears the notes.
    #[serde(default)]
    pub notes: Option<RichTextDocument>,
    /// The whole wanted list: a stored point that is missing is deleted, the order gives the positions.
    #[serde(default)]
    pub contact_points: Option<Vec<ContactPointInput>>,
}

impl fmt::Debug for PersonPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PersonPatch").finish_non_exhaustive()
    }
}

impl From<PersonCreate> for PersonPatch {
    /// The patch that turns a blank person into this one.
    fn from(input: PersonCreate) -> Self {
        Self {
            civility: input.civility.map(Into::into),
            first_name: input.first_name,
            last_name: Some(input.last_name),
            birth_date: input.birth_date,
            birth_place: input.birth_place,
            nationality: input.nationality,
            profession: input.profession,
            notes: input.notes,
            contact_points: Some(input.contact_points),
        }
    }
}

/// Which records a list keeps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ArchivedFilter {
    /// Live ones only.
    #[default]
    Exclude,
    /// All.
    Include,
    /// Archived ones only.
    Only,
}

/// What a person list is sorted by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum PersonSort {
    /// Last name, then first name, without case or accents.
    #[default]
    Name,
    /// Creation date.
    Created,
    /// Last change.
    Updated,
}

impl From<PersonSort> for repo::PersonSort {
    fn from(sort: PersonSort) -> Self {
        match sort {
            PersonSort::Name => Self::Name,
            PersonSort::Created => Self::Created,
            PersonSort::Updated => Self::Updated,
        }
    }
}

/// The search, filter, order and page of a person list. `Debug` leaves the query out.
#[derive(Clone, PartialEq, Eq, Deserialize, Type)]
pub struct PersonListFilter {
    /// Words to find in the name or an email, or a phone number; empty is no search.
    #[serde(default)]
    pub query: Option<String>,
    /// Live ones by default.
    #[serde(default)]
    pub archived: ArchivedFilter,
    /// By name by default.
    #[serde(default)]
    pub sort: PersonSort,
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

pub(crate) const fn ascending() -> SortDirection {
    SortDirection::Asc
}

pub(crate) const fn default_limit() -> u32 {
    100
}

impl Default for PersonListFilter {
    fn default() -> Self {
        Self {
            query: None,
            archived: ArchivedFilter::default(),
            sort: PersonSort::default(),
            direction: ascending(),
            offset: 0,
            limit: default_limit(),
        }
    }
}

impl fmt::Debug for PersonListFilter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PersonListFilter")
            .field("archived", &self.archived)
            .field("sort", &self.sort)
            .field("direction", &self.direction)
            .field("offset", &self.offset)
            .field("limit", &self.limit)
            .finish_non_exhaustive()
    }
}

/// One page of a person list. `Debug` shows the ids only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct PersonPage {
    /// The persons of the page.
    pub rows: Vec<PersonRow>,
    /// The persons that match, all pages.
    pub total: u32,
}

impl PersonPage {
    /// The page of stored rows, with the names of their companies.
    ///
    /// # Errors
    ///
    /// `Internal` for a stored value the schema forbids.
    pub(super) fn from_rows(
        page: repo::PersonPage,
        mut companies: NamesById,
    ) -> Result<Self, CoreError> {
        Ok(Self {
            rows: page
                .rows
                .into_iter()
                .map(|row| {
                    let companies = companies.remove(&row.id).unwrap_or_default();
                    PersonRow::from_row(row, companies)
                })
                .collect::<Result<_, _>>()?,
            total: u32::try_from(page.total).map_err(|_| CoreError::Internal)?,
        })
    }
}

/// One line of a person list. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are those of `Person`
pub struct PersonRow {
    pub id: Id,
    pub civility: Option<Civility>,
    pub first_name: Option<String>,
    pub last_name: String,
    pub profession: Option<String>,
    /// The primary email, else the first one.
    pub email: Option<String>,
    /// The primary phone, else the first one.
    pub phone: Option<String>,
    /// The distinct names of the companies of their active affiliations, by name.
    pub companies: Vec<String>,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
}

redacted_debug!(PersonRow, id);

impl PersonRow {
    fn from_row(row: repo::PersonListRow, companies: Vec<String>) -> Result<Self, CoreError> {
        Ok(Self {
            id: row.id,
            civility: civility(row.civility.as_deref())?,
            first_name: row.first_name,
            last_name: row.last_name,
            profession: row.profession,
            email: row.email,
            phone: row.phone,
            companies,
            archived_at: row.archived_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn enums_store_their_serde_name() {
        for civility in [Civility::Monsieur, Civility::Madame] {
            assert_eq!(json!(civility), civility.as_str());
            assert_eq!(Civility::parse(civility.as_str()), Ok(civility));
            assert_eq!(CivilityPatch::from(civility).value(), Some(civility));
        }
        for kind in [
            ContactPointKind::Email,
            ContactPointKind::Phone,
            ContactPointKind::Address,
            ContactPointKind::Other,
        ] {
            assert_eq!(json!(kind), kind.as_str());
            assert_eq!(ContactPointKind::parse(kind.as_str()), Ok(kind));
        }
        assert_eq!(Civility::parse("x"), Err(CoreError::Internal));
        assert_eq!(ContactPointKind::parse("x"), Err(CoreError::Internal));
    }

    #[test]
    fn inputs_default_what_is_left_out() {
        let filter: PersonListFilter = serde_json::from_value(json!({})).unwrap();
        assert_eq!(filter, PersonListFilter::default());
        assert_eq!(filter.limit, 100);

        let patch: PersonPatch = serde_json::from_value(json!({})).unwrap();
        assert_eq!(patch, PersonPatch::default());
        let nulls = json!({ "civility": null, "notes": null, "contact_points": null });
        assert_eq!(
            serde_json::from_value::<PersonPatch>(nulls).unwrap(),
            PersonPatch::default()
        );
        let none: PersonPatch = serde_json::from_value(json!({ "civility": "none" })).unwrap();
        assert_eq!(none.civility.unwrap().value(), None);

        let create: PersonCreate = serde_json::from_value(json!({ "last_name": "D" })).unwrap();
        assert!(create.contact_points.is_empty());
        let point: ContactPointInput = serde_json::from_value(json!({ "kind": "email" })).unwrap();
        assert!(point.id.is_none() && !point.is_primary);
    }
}
