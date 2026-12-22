//! [`RichTextDocument`]: a document as it crosses IPC, not validated yet.

use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{RichText, RichTextError};
use crate::CoreError;

/// A BlockNote document crossing IPC: the block array, or `null` for an empty one. `serde_json::Value` cannot be
/// exported and [`RichText`] validates the shape, so TypeScript sees `unknown` (the UI types it as `EditorDocument`,
/// `ui/src/lib/richtext/document.ts`). `Debug` prints nothing of it.
#[derive(Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(transparent)]
pub struct RichTextDocument(#[specta(type = specta_typescript::Unknown)] pub Value);

impl fmt::Debug for RichTextDocument {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RichTextDocument").finish_non_exhaustive()
    }
}

impl RichTextDocument {
    /// The validated document; `null` is the empty one.
    ///
    /// # Errors
    /// As [`RichText::from_json`].
    pub fn to_rich_text(&self) -> Result<RichText, RichTextError> {
        if self.0.is_null() {
            return Ok(RichText::empty());
        }
        RichText::from_json(&self.0.to_string())
    }
}

impl TryFrom<&RichText> for RichTextDocument {
    type Error = CoreError;

    /// `Internal` if the document does not serialize, which a parsed one always does.
    fn try_from(value: &RichText) -> Result<Self, CoreError> {
        serde_json::to_value(value.document())
            .map(Self)
            .map_err(|_| CoreError::Internal)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn debug_shows_no_content() {
        let doc = RichTextDocument(json!([{ "type": "paragraph", "content": "Jeanne Dupont" }]));
        assert_eq!(format!("{doc:?}"), "RichTextDocument { .. }");
    }

    #[test]
    fn round_trips_and_null_is_empty() {
        assert!(
            RichTextDocument(Value::Null)
                .to_rich_text()
                .unwrap()
                .is_empty()
        );
        let rich = RichText::from_markdown("bonjour").unwrap();
        let doc = RichTextDocument::try_from(&rich).unwrap();
        assert_eq!(doc.to_rich_text().unwrap(), rich);
        assert_eq!(
            RichTextDocument(json!({})).to_rich_text(),
            Err(RichTextError::INVALID_JSON)
        );
    }
}
