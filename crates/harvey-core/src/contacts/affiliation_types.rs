//! The IPC types of affiliations: `api-contract.md` of #56.

use std::fmt;

use harvey_db::repos::person_company::AffiliationDetailRow;
use serde::{Deserialize, Serialize};
use specta::Type;

use super::affiliation::is_active;
use super::shared::display_name;
use crate::reference::RefColor;
use crate::{CoreError, Id, LocalDate, UtcInstant, redacted_debug};

/// A link between a person and a company, the same seen from either side. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are the columns of `person_company` (docs/schema.md)
pub struct Affiliation {
    pub id: Id,
    /// Named « Prénom Nom ».
    pub person: AffiliationParty,
    pub company: AffiliationParty,
    pub role: AffiliationRole,
    pub start_date: Option<LocalDate>,
    /// The last day, included.
    pub end_date: Option<LocalDate>,
    /// No `end_date`, or one that is not before today.
    pub active: bool,
    pub is_primary_contact: bool,
    pub created_at: UtcInstant,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(Affiliation, id);

impl Affiliation {
    /// The affiliation of a stored row, as it is on `today`.
    ///
    /// # Errors
    ///
    /// `Internal` for a colour the schema forbids.
    pub(super) fn from_row(row: AffiliationDetailRow, today: LocalDate) -> Result<Self, CoreError> {
        let AffiliationDetailRow {
            link,
            person,
            company,
            role,
        } = row;
        Ok(Self {
            id: link.id,
            person: AffiliationParty {
                id: person.id,
                display_name: display_name(person.first_name.as_deref(), &person.last_name),
                archived: person.archived_at.is_some(),
            },
            company: AffiliationParty {
                id: company.id,
                display_name: company.name,
                archived: company.archived_at.is_some(),
            },
            role: AffiliationRole {
                id: role.id,
                label: role.label,
                color: RefColor::parse(&role.color).ok_or(CoreError::Internal)?,
                active: role.active,
            },
            start_date: link.start_date,
            end_date: link.end_date,
            active: is_active(link.end_date, today),
            is_primary_contact: link.is_primary_contact,
            created_at: link.created_at,
            updated_at: link.updated_at,
        })
    }
}

/// One side of an affiliation. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)]
pub struct AffiliationParty {
    pub id: Id,
    pub display_name: String,
    pub archived: bool,
}

redacted_debug!(AffiliationParty, id);

/// The role of an affiliation, a value of the `affiliation_role` list. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are those of `RefValue`
pub struct AffiliationRole {
    pub id: Id,
    pub label: String,
    pub color: RefColor,
    /// `false`: deactivated, kept here but not offered in pickers.
    pub active: bool,
}

redacted_debug!(AffiliationRole, id);

/// A new affiliation. `Debug` shows no field.
#[derive(Clone, PartialEq, Eq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Affiliation`
pub struct AffiliationCreate {
    pub person_id: Id,
    pub company_id: Id,
    pub role_id: Id,
    /// `YYYY-MM-DD`.
    #[serde(default)]
    pub start_date: Option<String>,
    /// `YYYY-MM-DD`.
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub is_primary_contact: bool,
}

impl fmt::Debug for AffiliationCreate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AffiliationCreate").finish_non_exhaustive()
    }
}

/// A change to an affiliation, whose person and company never change. `None` leaves a field as it is, `Some("")`
/// clears a date. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Eq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Affiliation`
pub struct AffiliationPatch {
    #[serde(default)]
    pub role_id: Option<Id>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub is_primary_contact: Option<bool>,
}

impl fmt::Debug for AffiliationPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AffiliationPatch").finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn inputs_default_what_is_left_out() {
        let nulls = json!({ "role_id": null, "start_date": null, "end_date": null, "is_primary_contact": null });
        for patch in [json!({}), nulls] {
            assert_eq!(
                serde_json::from_value::<AffiliationPatch>(patch).unwrap(),
                AffiliationPatch::default()
            );
        }
        let id = Id::new();
        let ids = json!({ "person_id": id, "company_id": id, "role_id": id });
        let create: AffiliationCreate = serde_json::from_value(ids).unwrap();
        assert!(create.start_date.is_none() && create.end_date.is_none());
        assert!(!create.is_primary_contact);
    }
}
