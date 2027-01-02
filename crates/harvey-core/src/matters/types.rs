//! The IPC types of matters: `api-contract.md` of #70.

use std::fmt;

use harvey_db::repos::matter as repo;
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::contacts::shared::{display_name, list_name};
use crate::contacts::{
    ArchivedFilter, ClientStage, ContactKind, ascending, default_limit, kind_and_id,
};
use crate::fields::clean;
use crate::reference::{RefColor, RefSemantic, RefTag};
use crate::richtext::RichTextDocument;
use crate::settings::SortDirection;
use crate::{CoreError, Id, LocalDate, UtcInstant, redacted_debug};

/// A practice area as a matter shows it: a [`RefTag`] without a semantic, with its code. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct AreaTag {
    /// The id of the value.
    pub id: Id,
    /// Its label.
    pub label: String,
    /// What `{AREA}` stands for in a reference.
    pub code: Option<String>,
    /// The colour of its badge.
    pub color: RefColor,
    /// Whether it is still offered for other records.
    pub active: bool,
}

redacted_debug!(AreaTag, id);

impl TryFrom<repo::AreaTagRow> for AreaTag {
    type Error = CoreError;

    /// `Internal` for a text the schema forbids.
    fn try_from(row: repo::AreaTagRow) -> Result<Self, CoreError> {
        let tag = RefTag::try_from(row.tag)?;
        Ok(Self {
            id: tag.id,
            label: tag.label,
            code: row.code,
            color: tag.color,
            active: tag.active,
        })
    }
}

/// The client of a [`Matter`]. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct MatterClient {
    /// The id of the client record.
    pub id: Id,
    /// Its stage: a prospect can have matters.
    pub stage: ClientStage,
    /// A person or a company.
    pub kind: ContactKind,
    /// « Prénom Nom », or the company name.
    pub display_name: String,
    /// When the client record was archived.
    pub archived_at: Option<UtcInstant>,
}

redacted_debug!(MatterClient, id);

/// A matter. `Debug` shows the id only.
#[derive(Clone, PartialEq, Serialize, Type)]
#[allow(missing_docs)] // the fields are the columns of `matter` (docs/schema.md)
pub struct Matter {
    pub id: Id,
    pub reference: String,
    pub title: String,
    pub client: MatterClient,
    pub status: RefTag,
    pub practice_area: Option<AreaTag>,
    pub opened_date: LocalDate,
    /// Set exactly when the semantic of the status is `closed`.
    pub closed_at: Option<UtcInstant>,
    /// `None` when empty.
    pub summary: Option<RichTextDocument>,
    /// Read only until #114.
    pub mcp_excluded: bool,
    /// Pinned (#74). Always false for an archived matter.
    pub pinned: bool,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(Matter, id);

/// A new matter. `Debug` shows the client's id only.
#[derive(Clone, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Matter`
pub struct MatterCreate {
    pub client_id: Id,
    pub title: String,
    #[serde(default)]
    pub practice_area_id: Option<String>,
    /// When left out: the default of the list if it is `open`, else the first active `open` value.
    #[serde(default)]
    pub status_id: Option<Id>,
    /// `YYYY-MM-DD`. Today when left out or blank.
    #[serde(default)]
    pub opened_date: Option<String>,
    /// Generated when left out or blank.
    #[serde(default)]
    pub reference: Option<String>,
    #[serde(default)]
    pub summary: Option<RichTextDocument>,
}

impl fmt::Debug for MatterCreate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MatterCreate")
            .field("client_id", &self.client_id)
            .finish_non_exhaustive()
    }
}

/// A new matter made from another one (#75). `Debug` shows the client's id only.
#[derive(Clone, PartialEq, Deserialize, Type)]
pub struct MatterDuplicate {
    /// The title of the new matter.
    pub title: String,
    /// Its client: that of the source or another.
    pub client_id: Id,
    /// Left out or blank is none, never that of the source.
    #[serde(default)]
    pub practice_area_id: Option<String>,
    /// Whether the parties of the source are copied.
    pub copy_parties: bool,
    /// Whether its fee agreement is. Nothing reads it before #91.
    #[serde(default)]
    pub copy_fee_agreement: bool,
}

impl fmt::Debug for MatterDuplicate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MatterDuplicate")
            .field("client_id", &self.client_id)
            .finish_non_exhaustive()
    }
}

/// A change to a matter. `None` leaves a field as it is. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Matter`
pub struct MatterPatch {
    /// Only the current client is accepted.
    #[serde(default)]
    pub client_id: Option<Id>,
    #[serde(default)]
    pub title: Option<String>,
    /// `Some("")` clears it.
    #[serde(default)]
    pub practice_area_id: Option<String>,
    #[serde(default)]
    pub status_id: Option<Id>,
    /// `YYYY-MM-DD`.
    #[serde(default)]
    pub opened_date: Option<String>,
    #[serde(default)]
    pub reference: Option<String>,
    /// An empty document clears it.
    #[serde(default)]
    pub summary: Option<RichTextDocument>,
}

impl fmt::Debug for MatterPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MatterPatch").finish_non_exhaustive()
    }
}

impl From<MatterCreate> for MatterPatch {
    /// The patch that turns a blank matter of the right client into this one. A blank date or reference is one left out.
    fn from(input: MatterCreate) -> Self {
        let given = |text: Option<String>| text.as_deref().and_then(clean);
        Self {
            client_id: Some(input.client_id),
            title: Some(input.title),
            practice_area_id: input.practice_area_id,
            status_id: input.status_id,
            opened_date: given(input.opened_date),
            reference: given(input.reference),
            summary: input.summary,
        }
    }
}

/// What a matter list is sorted by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MatterSort {
    /// As text: `2026-10000` comes before `2026-9999`.
    #[default]
    Reference,
    /// Without case or accents.
    Title,
    /// The date the matter was opened.
    OpenedDate,
    /// Persons by last name and companies by name, without case or accents.
    Client,
    /// The position of the status in its list.
    Status,
}

impl From<MatterSort> for repo::MatterSort {
    fn from(sort: MatterSort) -> Self {
        match sort {
            MatterSort::Reference => Self::Reference,
            MatterSort::Title => Self::Title,
            MatterSort::OpenedDate => Self::OpenedDate,
            MatterSort::Client => Self::Client,
            MatterSort::Status => Self::Status,
        }
    }
}

/// The search, filters, order and page of a matter list. `Debug` leaves the query out.
#[derive(Clone, PartialEq, Eq, Deserialize, Type)]
pub struct MatterListFilter {
    /// The matters of one client; all by default.
    #[serde(default)]
    pub client_id: Option<Id>,
    /// Words to find in the title or the reference; empty is no search.
    #[serde(default)]
    pub query: Option<String>,
    /// The status is any of these; none is all.
    #[serde(default)]
    pub status_ids: Vec<Id>,
    /// The semantic of the status is any of these; none is all.
    #[serde(default)]
    pub semantics: Vec<RefSemantic>,
    /// The practice area is any of these; none is all.
    #[serde(default)]
    pub practice_area_ids: Vec<Id>,
    /// Live ones by default. About the matter, not its client.
    #[serde(default)]
    pub archived: ArchivedFilter,
    /// By reference by default.
    #[serde(default)]
    pub sort: MatterSort,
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

impl Default for MatterListFilter {
    fn default() -> Self {
        Self {
            client_id: None,
            query: None,
            status_ids: Vec::new(),
            semantics: Vec::new(),
            practice_area_ids: Vec::new(),
            archived: ArchivedFilter::default(),
            sort: MatterSort::default(),
            direction: ascending(),
            offset: 0,
            limit: default_limit(),
        }
    }
}

impl fmt::Debug for MatterListFilter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MatterListFilter")
            .field("client_id", &self.client_id)
            .field("status_ids", &self.status_ids)
            .field("semantics", &self.semantics)
            .field("practice_area_ids", &self.practice_area_ids)
            .field("archived", &self.archived)
            .field("sort", &self.sort)
            .field("direction", &self.direction)
            .field("offset", &self.offset)
            .field("limit", &self.limit)
            .finish_non_exhaustive()
    }
}

/// One page of a matter list. `Debug` shows the ids only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct MatterPage {
    /// The matters of the page.
    pub rows: Vec<MatterRow>,
    /// The matters that match, all pages.
    pub total: u32,
}

/// The client of a [`MatterRow`]. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct MatterListClient {
    /// The id of the client record.
    pub id: Id,
    /// A person or a company.
    pub kind: ContactKind,
    /// « Prénom Nom », or the company name.
    pub display_name: String,
    /// « Nom Prénom », or the company name: what the sort by client follows.
    pub list_name: String,
}

redacted_debug!(MatterListClient, id);

/// One line of a matter list. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are those of `Matter`
pub struct MatterRow {
    pub id: Id,
    pub reference: String,
    pub title: String,
    pub client: MatterListClient,
    pub status: RefTag,
    pub practice_area: Option<AreaTag>,
    pub opened_date: LocalDate,
    pub closed_at: Option<UtcInstant>,
    pub archived_at: Option<UtcInstant>,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(MatterRow, id);

impl TryFrom<repo::MatterListRow> for MatterRow {
    type Error = CoreError;

    /// `Internal` for a stored value the schema forbids.
    fn try_from(row: repo::MatterListRow) -> Result<Self, CoreError> {
        let first_name = row.client_first_name.as_deref();
        Ok(Self {
            id: row.id,
            client: MatterListClient {
                id: row.client_id,
                kind: kind_and_id(row.client_owner).0,
                display_name: display_name(first_name, &row.client_name),
                list_name: list_name(first_name, &row.client_name),
            },
            reference: row.reference,
            title: row.title,
            status: row.status.try_into()?,
            practice_area: row.practice_area.map(TryInto::try_into).transpose()?,
            opened_date: row.opened_date,
            closed_at: row.closed_at,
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
    fn inputs_default_what_is_left_out() {
        let filter: MatterListFilter = serde_json::from_value(json!({})).unwrap();
        assert_eq!(filter, MatterListFilter::default());
        assert_eq!(filter.limit, 100);

        let nulls = json!({
            "client_id": null, "title": null, "practice_area_id": null, "status_id": null, "opened_date": null,
            "reference": null, "summary": null,
        });
        for patch in [json!({}), nulls] {
            let patch: MatterPatch = serde_json::from_value(patch).unwrap();
            assert!(patch == MatterPatch::default());
        }
        let id = Id::new();
        let create = json!({ "client_id": id, "title": "T", "reference": " ", "opened_date": "" });
        let create: MatterCreate = serde_json::from_value(create).unwrap();
        let want = MatterPatch {
            client_id: Some(id),
            title: Some("T".into()),
            ..MatterPatch::default()
        };
        assert!(MatterPatch::from(create) == want, "blank is left out");
    }
}
