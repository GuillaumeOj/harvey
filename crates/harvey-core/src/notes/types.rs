//! The IPC types of notes: `api-contract.md` of #77.

use std::fmt;

use harvey_db::repos::note as repo;
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::contacts::shared::display_name;
use crate::reference::{RefColor, RefTag};
use crate::richtext::RichTextDocument;
use crate::units::Seconds;
use crate::{CoreError, Id, LocalDate, UtcInstant, redacted_debug};

/// The type of a note as the note shows it. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct NoteTypeTag {
    /// The id of the value.
    pub id: Id,
    /// Its label.
    pub label: String,
    /// Always `None` today: note types have no code.
    pub code: Option<String>,
    /// The colour of its badge.
    pub color: RefColor,
    /// Whether it is still offered for other notes.
    pub active: bool,
}

redacted_debug!(NoteTypeTag, id);

/// The client a note names. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct NoteClient {
    /// The id of the client record.
    pub id: Id,
    /// « Prénom Nom », or the company name.
    pub display_name: String,
}

redacted_debug!(NoteClient, id);

/// The matter a note names. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are columns of `matter` (docs/schema.md)
pub struct NoteMatter {
    pub id: Id,
    pub reference: String,
}

redacted_debug!(NoteMatter, id);

/// A note. `Debug` shows the id only.
#[derive(Clone, PartialEq, Serialize, Type)]
#[allow(missing_docs)] // the fields are the columns of `note` (docs/schema.md)
pub struct Note {
    pub id: Id,
    #[serde(rename = "type")]
    pub note_type: NoteTypeTag,
    /// Only the client the note itself names: a note on a matter alone has none.
    pub client: Option<NoteClient>,
    pub matter: Option<NoteMatter>,
    pub occurred_at: UtcInstant,
    /// Never 0.
    pub duration_s: Option<Seconds>,
    /// Empty when the note has none.
    pub title: String,
    /// `None` when empty.
    pub body: Option<RichTextDocument>,
    pub created_at: UtcInstant,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(Note, id);

/// A new note, attached to a client, a matter or both. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Note`
pub struct NoteCreate {
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub matter_id: Option<String>,
    /// The default of the list when left out.
    #[serde(default)]
    pub type_id: Option<Id>,
    /// Now when left out.
    #[serde(default)]
    pub occurred_at: Option<UtcInstant>,
    /// 0 is none.
    #[serde(default)]
    pub duration_s: Option<Seconds>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body: Option<RichTextDocument>,
}

impl fmt::Debug for NoteCreate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NoteCreate").finish_non_exhaustive()
    }
}

/// A change to a note. `None` leaves a field as it is. `Debug` shows no field.
#[derive(Clone, Default, PartialEq, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Note`
pub struct NotePatch {
    /// `Some("")` detaches the client.
    #[serde(default)]
    pub client_id: Option<String>,
    /// `Some("")` detaches the matter.
    #[serde(default)]
    pub matter_id: Option<String>,
    #[serde(default)]
    pub type_id: Option<Id>,
    #[serde(default)]
    pub occurred_at: Option<UtcInstant>,
    /// 0 clears it.
    #[serde(default)]
    pub duration_s: Option<Seconds>,
    /// `Some("")` clears it.
    #[serde(default)]
    pub title: Option<String>,
    /// An empty document clears it.
    #[serde(default)]
    pub body: Option<RichTextDocument>,
}

impl fmt::Debug for NotePatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NotePatch").finish_non_exhaustive()
    }
}

impl From<NoteCreate> for NotePatch {
    /// The patch that turns a blank note into this one.
    fn from(input: NoteCreate) -> Self {
        let NoteCreate {
            client_id,
            matter_id,
            type_id,
            occurred_at,
            duration_s,
            title,
            body,
        } = input;
        Self {
            client_id,
            matter_id,
            type_id,
            occurred_at,
            duration_s,
            title,
            body,
        }
    }
}

/// Where a page stops: the last note it gave.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[allow(missing_docs)] // the fields are those of `Note`
pub struct NoteCursor {
    pub occurred_at: UtcInstant,
    pub id: Id,
}

impl From<NoteCursor> for repo::NoteCursor {
    fn from(cursor: NoteCursor) -> Self {
        Self {
            occurred_at: cursor.occurred_at,
            id: cursor.id,
        }
    }
}

impl From<repo::NoteCursor> for NoteCursor {
    fn from(cursor: repo::NoteCursor) -> Self {
        Self {
            occurred_at: cursor.occurred_at,
            id: cursor.id,
        }
    }
}

/// The filters and the page of a timeline. Keep the same filters from one page to the next.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Type)]
pub struct NoteListFilter {
    /// The notes of one client; all by default.
    #[serde(default)]
    pub client_id: Option<Id>,
    /// Only read with `client_id`. `true`, the default: the notes that name the client and those of its matters.
    /// `false`: the notes that name the client and no matter.
    #[serde(default = "with_matter_notes")]
    pub include_matter_notes: bool,
    /// The notes of one matter.
    #[serde(default)]
    pub matter_id: Option<Id>,
    /// The type is any of these; none is all.
    #[serde(default)]
    pub type_ids: Vec<Id>,
    /// The first local day, `YYYY-MM-DD`.
    #[serde(default)]
    pub from_date: Option<LocalDate>,
    /// The last local day, `YYYY-MM-DD`, included.
    #[serde(default)]
    pub to_date: Option<LocalDate>,
    /// The `next_cursor` of the previous page; the first page when left out.
    #[serde(default)]
    pub cursor: Option<NoteCursor>,
    /// The size of the page, 1 to 500; 50 by default.
    #[serde(default = "default_limit")]
    pub limit: u32,
}

const fn with_matter_notes() -> bool {
    true
}

const fn default_limit() -> u32 {
    50
}

impl Default for NoteListFilter {
    fn default() -> Self {
        Self {
            client_id: None,
            include_matter_notes: with_matter_notes(),
            matter_id: None,
            type_ids: Vec::new(),
            from_date: None,
            to_date: None,
            cursor: None,
            limit: default_limit(),
        }
    }
}

/// One page of a timeline. `Debug` shows the ids only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct NotePage {
    /// The notes of the page, the latest first.
    pub rows: Vec<NoteRow>,
    /// `None` on the last page.
    pub next_cursor: Option<NoteCursor>,
}

impl TryFrom<repo::NotePage> for NotePage {
    type Error = CoreError;

    /// `Internal` for a stored value the schema forbids.
    fn try_from(page: repo::NotePage) -> Result<Self, CoreError> {
        Ok(Self {
            rows: page
                .rows
                .into_iter()
                .map(TryInto::try_into)
                .collect::<Result<_, CoreError>>()?,
            next_cursor: page.next_cursor.map(Into::into),
        })
    }
}

/// One note of a timeline, without its body. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[allow(missing_docs)] // the fields are those of `Note`
pub struct NoteRow {
    pub id: Id,
    #[serde(rename = "type")]
    pub note_type: NoteTypeTag,
    pub client: Option<NoteClient>,
    pub matter: Option<NoteMatter>,
    pub occurred_at: UtcInstant,
    pub duration_s: Option<Seconds>,
    pub title: String,
    /// The first 300 characters of the plain text, line feeds included; empty without a body.
    pub excerpt: String,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

redacted_debug!(NoteRow, id);

impl TryFrom<repo::NoteListRow> for NoteRow {
    type Error = CoreError;

    /// `Internal` for a stored value the schema forbids.
    fn try_from(row: repo::NoteListRow) -> Result<Self, CoreError> {
        let tag = RefTag::try_from(row.note_type)?;
        Ok(Self {
            id: row.id,
            note_type: NoteTypeTag {
                id: tag.id,
                label: tag.label,
                code: row.type_code,
                color: tag.color,
                active: tag.active,
            },
            client: row.client.map(|client| NoteClient {
                id: client.id,
                display_name: display_name(client.first_name.as_deref(), &client.name),
            }),
            matter: row.matter.map(|matter| NoteMatter {
                id: matter.id,
                reference: matter.reference,
            }),
            occurred_at: row.occurred_at,
            duration_s: row.duration_s.map(Seconds),
            title: row.title,
            excerpt: row.excerpt,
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
        let filter: NoteListFilter = serde_json::from_value(json!({})).unwrap();
        assert_eq!(filter, NoteListFilter::default());
        assert!(filter.include_matter_notes);
        assert_eq!(filter.limit, 50);

        let nulls = json!({
            "client_id": null, "matter_id": null, "type_id": null, "occurred_at": null, "duration_s": null,
            "title": null, "body": null,
        });
        for input in [json!({}), nulls] {
            let patch: NotePatch = serde_json::from_value(input.clone()).unwrap();
            assert!(patch == NotePatch::default());
            let create: NoteCreate = serde_json::from_value(input).unwrap();
            assert!(NotePatch::from(create) == patch);
        }
    }
}
