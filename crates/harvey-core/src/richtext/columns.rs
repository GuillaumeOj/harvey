//! The registry of stored rich-text fields, and the mention redaction that reads it (FR-08, #54).

use harvey_db::repos::rich_text as repo;
use serde_json::{Value, json};

use super::{MentionTarget, RichText, RichTextColumns};
use crate::{Change, CoreError, Id, Patch, UtcInstant, WriteTx, update_if_unmodified};

/// A rich-text field: the columns `<stem>_json` and `<stem>_text` of `table`, which has an `id` and the audit columns.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RichTextColumn {
    /// The table, also its `change_log` entity.
    pub table: &'static str,
    /// The field: `"notes"` for `notes_json` / `notes_text`.
    pub stem: &'static str,
}

/// Every rich-text field of the schema. A table that gets one appends it here, or a hard delete leaves the deleted
/// name in its documents: `tests/schema_registries.rs` fails on a column pair that is missing.
pub const RICH_TEXT_COLUMNS: &[RichTextColumn] = &[
    RichTextColumn {
        table: "person",
        stem: "notes",
    },
    RichTextColumn {
        table: "company",
        stem: "notes",
    },
    RichTextColumn {
        table: "matter",
        stem: "summary",
    },
    RichTextColumn {
        table: "matter_party",
        stem: "notes",
    },
    RichTextColumn {
        table: "note",
        stem: "body",
    },
];

/// The mention half of a hard delete: every document that mentions `target` gets the deleted label
/// ([`RichText::redact_mention`]), a new `updated_at` and an `update` row in `change_log`. The documents of `target`
/// itself are left alone, since they go with it.
///
/// # Errors
///
/// `Internal` when a stored document does not parse; a database error.
pub(crate) async fn redact_mentions(
    tx: &mut WriteTx<'_>,
    target: MentionTarget,
) -> Result<(), CoreError> {
    for column in RICH_TEXT_COLUMNS {
        let RichTextColumn { table, stem } = *column;
        for id in repo::rows_containing(tx.conn(), table, stem, target.id).await? {
            if table == target.entity.name() && id == target.id {
                continue;
            }
            let stored = repo::get(tx.conn(), table, stem, id)
                .await?
                .ok_or(CoreError::Internal)?;
            let version = stored.updated_at;
            let before = RichTextColumns {
                json: stored.json,
                text: stored.text,
            };
            let mut document = RichText::from_stored(table, id, before.json.as_deref())?;
            if !document.redact_mention(target) {
                continue;
            }
            let after = document.to_columns();
            let patch = Patch::new().rich_text_columns(stem, after.clone());
            let updated_at = update_if_unmodified(tx, table, id, version, &patch).await?;
            tx.record(
                Change::update(
                    table,
                    id,
                    side(id, stem, &before, version),
                    side(id, stem, &after, updated_at),
                )
                .rich_text(std::slice::from_ref(&column.stem)),
            )
            .await?;
        }
    }
    Ok(())
}

/// A `change_log` side with the columns a redaction writes.
fn side(id: Id, stem: &str, columns: &RichTextColumns, updated_at: UtcInstant) -> Value {
    json!({
        "id": id.to_string(),
        format!("{stem}_json"): columns.json,
        format!("{stem}_text"): columns.text,
        "updated_at": updated_at.to_string(),
    })
}
