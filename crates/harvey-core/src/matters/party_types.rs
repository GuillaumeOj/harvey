//! The IPC types of the parties of a matter: `api-contract.md` of #71.

use std::fmt;

use harvey_db::repos::matter_party::{Owner, PartyDetailRow, PartyNameRow, PartyRoleRow};
use serde::{Deserialize, Serialize};
use specta::Type;

use super::MATTER_PARTY;
use crate::contacts::shared::{display_name, stored_notes};
use crate::reference::RefTag;
use crate::richtext::RichTextDocument;
use crate::{CoreError, Id, UtcInstant, redacted_debug};

/// What a party is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum PartyKind {
    /// A person of the contacts.
    Person,
    /// A company of the contacts.
    Company,
    /// A name alone.
    Free,
}

/// A party of a matter. `Debug` shows the id only.
#[derive(Clone, PartialEq, Serialize, Type)]
#[allow(missing_docs)] // the fields are the columns of `matter_party` (docs/schema.md)
pub struct MatterParty {
    pub id: Id,
    pub matter_id: Id,
    pub kind: PartyKind,
    /// Set exactly when `kind` is `person`.
    pub person_id: Option<Id>,
    /// Set exactly when `kind` is `company`.
    pub company_id: Option<Id>,
    /// « Prénom Nom », the company name, or the free name.
    pub display_name: String,
    /// Whether the person or the company is archived; `false` for a free name.
    pub archived: bool,
    pub role: RefTag,
    pub court: Option<String>,
    pub chamber: Option<String>,
    /// The n° RG, or any other number: free text.
    pub case_number: Option<String>,
    pub other_references: Option<String>,
    /// `None` when empty.
    pub notes: Option<RichTextDocument>,
    /// The order within the matter; there can be gaps.
    pub position: u32,
    pub created_at: UtcInstant,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(MatterParty, id);

impl TryFrom<PartyDetailRow> for MatterParty {
    type Error = CoreError;

    /// `Internal` for a stored value the schema forbids or notes that do not parse.
    fn try_from(row: PartyDetailRow) -> Result<Self, CoreError> {
        let PartyDetailRow { party, name, role } = row;
        let (kind, display_name, archived) = match name {
            PartyNameRow::Person(person) => (
                PartyKind::Person,
                display_name(person.first_name.as_deref(), &person.last_name),
                person.archived_at.is_some(),
            ),
            PartyNameRow::Company(company) => (
                PartyKind::Company,
                company.name,
                company.archived_at.is_some(),
            ),
            PartyNameRow::Free(name) => (PartyKind::Free, name, false),
        };
        let (person_id, company_id) = party.owner.contact().map_or((None, None), Owner::ids);
        Ok(Self {
            id: party.id,
            matter_id: party.matter_id,
            kind,
            person_id,
            company_id,
            display_name,
            archived,
            role: role.try_into()?,
            court: party.court,
            chamber: party.chamber,
            case_number: party.case_number,
            other_references: party.other_references,
            notes: stored_notes(MATTER_PARTY, party.id, party.notes_json.as_deref())?,
            position: u32::try_from(party.position).map_err(|_| CoreError::Internal)?,
            created_at: party.created_at,
            updated_at: party.updated_at,
        })
    }
}

/// A new party. `Debug` shows no field.
#[derive(Clone, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `MatterParty`
pub struct MatterPartyCreate {
    /// Exactly one of `person_id`, `company_id` and `free_name` is given.
    #[serde(default)]
    pub person_id: Option<Id>,
    #[serde(default)]
    pub company_id: Option<Id>,
    /// A blank one is given, and refused.
    #[serde(default)]
    pub free_name: Option<String>,
    pub role_id: Id,
    #[serde(default)]
    pub court: Option<String>,
    #[serde(default)]
    pub chamber: Option<String>,
    #[serde(default)]
    pub case_number: Option<String>,
    #[serde(default)]
    pub other_references: Option<String>,
    #[serde(default)]
    pub notes: Option<RichTextDocument>,
}

impl fmt::Debug for MatterPartyCreate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MatterPartyCreate").finish_non_exhaustive()
    }
}

/// A change to a party. `None` leaves a field as it is, `Some("")` clears a text. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `MatterParty`
pub struct MatterPartyPatch {
    /// At most one of `person_id`, `company_id` and `free_name` is given: it replaces the stored one, whatever its kind.
    #[serde(default)]
    pub person_id: Option<Id>,
    #[serde(default)]
    pub company_id: Option<Id>,
    /// `Some("")` is refused.
    #[serde(default)]
    pub free_name: Option<String>,
    #[serde(default)]
    pub role_id: Option<Id>,
    #[serde(default)]
    pub court: Option<String>,
    #[serde(default)]
    pub chamber: Option<String>,
    #[serde(default)]
    pub case_number: Option<String>,
    #[serde(default)]
    pub other_references: Option<String>,
    /// An empty document clears them.
    #[serde(default)]
    pub notes: Option<RichTextDocument>,
}

impl fmt::Debug for MatterPartyPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MatterPartyPatch").finish_non_exhaustive()
    }
}

impl From<MatterPartyCreate> for MatterPartyPatch {
    /// The patch that turns a blank party into this one.
    fn from(input: MatterPartyCreate) -> Self {
        Self {
            person_id: input.person_id,
            company_id: input.company_id,
            free_name: input.free_name,
            role_id: Some(input.role_id),
            court: input.court,
            chamber: input.chamber,
            case_number: input.case_number,
            other_references: input.other_references,
            notes: input.notes,
        }
    }
}

/// A role of a person or a company in a matter, one per party. `Debug` shows the party's id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct MatterRole {
    /// The party. A matter appears once per role, so this is the key of the line.
    pub party_id: Id,
    /// The matter.
    pub matter_id: Id,
    /// Its reference.
    pub reference: String,
    /// Its title.
    pub title: String,
    /// The role of the person or the company in it.
    pub role: RefTag,
    /// Whether the matter is archived.
    pub archived: bool,
}

redacted_debug!(MatterRole, party_id);

impl TryFrom<PartyRoleRow> for MatterRole {
    type Error = CoreError;

    /// `Internal` for a stored value the schema forbids.
    fn try_from(row: PartyRoleRow) -> Result<Self, CoreError> {
        Ok(Self {
            party_id: row.party_id,
            matter_id: row.matter_id,
            reference: row.reference,
            title: row.title,
            role: row.role.try_into()?,
            archived: row.archived_at.is_some(),
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn inputs_default_what_is_left_out() {
        let nulls = json!({
            "person_id": null, "company_id": null, "free_name": null, "role_id": null, "court": null,
            "chamber": null, "case_number": null, "other_references": null, "notes": null,
        });
        for patch in [json!({}), nulls] {
            let patch: MatterPartyPatch = serde_json::from_value(patch).unwrap();
            assert!(patch == MatterPartyPatch::default());
        }
        let role_id = Id::new();
        let create: MatterPartyCreate =
            serde_json::from_value(json!({ "role_id": role_id })).unwrap();
        let want = MatterPartyPatch {
            role_id: Some(role_id),
            ..MatterPartyPatch::default()
        };
        assert!(MatterPartyPatch::from(create) == want);
    }
}
