//! `rich_text_rebase` / `rich_text_to_markdown` (#52): thin adapters over `harvey_core::richtext`. The editor hands
//! BlockNote JSON (the block array) or `null`; Rust validates it, so every rule lives in core (§6.4).

use harvey_core::richtext::{self, Rebase, RichText};
use serde_json::Value;

use crate::error::AppError;

/// A BlockNote document crossing IPC. `serde_json::Value` cannot be exported, and core validates the shape, so
/// TypeScript sees `unknown` (the UI types it as `EditorDocument`, `ui/src/lib/richtext/document.ts`).
#[derive(Debug, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(transparent)]
pub struct RichTextDocument(#[specta(type = specta_typescript::Unknown)] Value);

/// What to do with the local document after a stale save. Same shape as [`Rebase`], documents as JSON.
#[derive(Debug, serde::Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RebaseOutcome {
    Same,
    Rebased {
        document: RichTextDocument,
        appended: u32,
    },
    Reload,
}

fn parse(document: Option<RichTextDocument>) -> Result<RichText, AppError> {
    let Some(RichTextDocument(value)) = document else {
        return Ok(RichText::empty());
    };
    if value.is_null() {
        return Ok(RichText::empty());
    }
    RichText::from_json(&value.to_string()).map_err(|e| AppError::validation("rich_text", e.key()))
}

fn rebase(
    base: Option<RichTextDocument>,
    unconfirmed: Option<RichTextDocument>,
    local: Option<RichTextDocument>,
    latest: Option<RichTextDocument>,
) -> Result<RebaseOutcome, AppError> {
    let unconfirmed = unconfirmed.map(|d| parse(Some(d))).transpose()?;
    let (base, local, latest) = (parse(base)?, parse(local)?, parse(latest)?);
    Ok(
        match richtext::rebase(&base, unconfirmed.as_ref(), &local, &latest) {
            Rebase::Same => RebaseOutcome::Same,
            Rebase::Rebased { document, appended } => RebaseOutcome::Rebased {
                document: RichTextDocument(
                    serde_json::to_value(document.document()).map_err(|_| AppError::Internal)?,
                ),
                appended: u32::try_from(appended).unwrap_or(u32::MAX),
            },
            Rebase::Reload => RebaseOutcome::Reload,
        },
    )
}

/// How a stale local document meets the stored one: `same`, `rebased` (stored = base + appended blocks) or `reload`.
/// `unconfirmed` is the document of a save whose answer never came back; absent means none. A JSON `null` is absent
/// too (IPC cannot tell them apart): send `[]` for an unconfirmed save of the empty document.
#[tauri::command]
#[specta::specta]
pub async fn rich_text_rebase(
    base: Option<RichTextDocument>,
    unconfirmed: Option<RichTextDocument>,
    local: Option<RichTextDocument>,
    latest: Option<RichTextDocument>,
) -> Result<RebaseOutcome, AppError> {
    rebase(base, unconfirmed, local, latest)
}

/// The Markdown (CommonMark + GFM) of a document, for « Copier ma version ».
#[tauri::command]
#[specta::specta]
pub async fn rich_text_to_markdown(document: Option<RichTextDocument>) -> Result<String, AppError> {
    Ok(parse(document)?.to_markdown())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{RebaseOutcome, RichTextDocument, parse, rebase};
    use crate::error::AppError;

    fn doc(texts: &[&str]) -> Option<RichTextDocument> {
        let blocks: Vec<Value> = texts
            .iter()
            .map(|t| json!({ "type": "paragraph", "content": [{ "type": "text", "text": t }] }))
            .collect();
        Some(RichTextDocument(Value::Array(blocks)))
    }

    fn texts(outcome: &RebaseOutcome) -> Vec<String> {
        let RebaseOutcome::Rebased { document, .. } = outcome else {
            panic!("not rebased: {outcome:?}");
        };
        document.0.as_array().unwrap()[..]
            .iter()
            .map(|b| b["content"][0]["text"].as_str().unwrap().to_owned())
            .collect()
    }

    #[test]
    fn same_content_is_same() {
        let outcome = rebase(doc(&["a"]), None, doc(&["a", "b"]), doc(&["a", "b"])).unwrap();
        assert!(matches!(outcome, RebaseOutcome::Same));
    }

    #[test]
    fn an_append_is_rebased_after_the_local_document() {
        let outcome = rebase(
            doc(&["a"]),
            None,
            doc(&["a", "mine"]),
            doc(&["a", "theirs"]),
        )
        .unwrap();
        assert_eq!(texts(&outcome), ["a", "mine", "theirs"]);
        assert!(matches!(
            outcome,
            RebaseOutcome::Rebased { appended: 1, .. }
        ));
    }

    #[test]
    fn nothing_appended_keeps_the_local_document() {
        let outcome = rebase(doc(&["a"]), None, doc(&["a", "mine"]), doc(&["a"])).unwrap();
        assert_eq!(texts(&outcome), ["a", "mine"]);
        assert!(matches!(
            outcome,
            RebaseOutcome::Rebased { appended: 0, .. }
        ));
    }

    #[test]
    fn a_remote_edit_reloads() {
        let outcome = rebase(doc(&["a"]), None, doc(&["mine"]), doc(&["theirs"])).unwrap();
        assert!(matches!(outcome, RebaseOutcome::Reload));
    }

    #[test]
    fn null_is_the_empty_document() {
        assert!(matches!(
            rebase(None, None, None, None).unwrap(),
            RebaseOutcome::Same
        ));
        let null = Some(RichTextDocument(Value::Null));
        assert!(matches!(
            rebase(null, None, None, None).unwrap(),
            RebaseOutcome::Same
        ));
        let outcome = rebase(None, None, None, doc(&["x"])).unwrap();
        assert_eq!(texts(&outcome), ["x"]);
    }

    #[test]
    fn an_invalid_document_is_a_validation_error() {
        let bad = Some(RichTextDocument(json!({ "not": "blocks" })));
        let expected = AppError::validation("rich_text", "rich_text.invalid_json");
        assert_eq!(parse(bad).unwrap_err(), expected);
        let bad = Some(RichTextDocument(json!([{ "type": "nope" }])));
        assert_eq!(
            rebase(doc(&["a"]), None, bad, doc(&["a"])).unwrap_err(),
            AppError::validation("rich_text", "rich_text.unsupported_block")
        );
    }

    #[tokio::test]
    async fn markdown_of_a_document() {
        let md = super::rich_text_to_markdown(doc(&["bonjour"]))
            .await
            .unwrap();
        assert_eq!(md.trim(), "bonjour");
        assert_eq!(super::rich_text_to_markdown(None).await.unwrap(), "");
        let bad = Some(RichTextDocument(json!("x")));
        assert!(super::rich_text_to_markdown(bad).await.is_err());
    }

    #[test]
    fn an_unconfirmed_save_that_landed_is_not_appended_twice() {
        let a = doc(&["A"]);
        let (ab, abc) = (doc(&["A", "B"]), doc(&["A", "B", "C"]));
        let outcome = rebase(a, doc(&["A", "B"]), ab, abc).unwrap();
        assert_eq!(texts(&outcome), ["A", "B", "C"]);
        assert!(matches!(
            outcome,
            RebaseOutcome::Rebased { appended: 1, .. }
        ));
    }

    #[test]
    fn an_invalid_unconfirmed_document_is_refused() {
        let bad = Some(RichTextDocument(json!([{ "type": "nope" }])));
        assert_eq!(
            rebase(doc(&["a"]), bad, doc(&["a"]), doc(&["a"])).unwrap_err(),
            AppError::validation("rich_text", "rich_text.unsupported_block")
        );
    }

    #[test]
    fn the_outcome_serializes_with_a_kind_tag() {
        assert_eq!(
            serde_json::to_value(RebaseOutcome::Same).unwrap(),
            json!({ "kind": "same" })
        );
        assert_eq!(
            serde_json::to_value(RebaseOutcome::Reload).unwrap(),
            json!({ "kind": "reload" })
        );
        let rebased = RebaseOutcome::Rebased {
            document: RichTextDocument(json!([])),
            appended: 2,
        };
        assert_eq!(
            serde_json::to_value(rebased).unwrap(),
            json!({ "kind": "rebased", "document": [], "appended": 2 })
        );
    }
}
