//! Mentions: extraction, the registry with fake sources, the redaction hook, `Debug` redaction.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use harvey_db::DataDir;
use serde_json::{Value, json};

use super::{
    DELETED_MENTION_LABEL, MAX_RESOLVE_TARGETS, MentionFuture, MentionLabel, MentionRegistry,
    MentionResolver, MentionSource, MentionTarget, Resolution, mentions,
};
use crate::migrate::testing::migrated_to;
use crate::richtext::{Block, InlineContent, MentionEntity, RichText};
use crate::{Actor, CoreError, Ctx, FakeClock, Id, UtcInstant};

async fn ctx() -> (tempfile::TempDir, Ctx) {
    let tmp = tempfile::tempdir().unwrap();
    let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
    let db = Arc::new(migrated_to(dir, 0, &[]).await.unwrap());
    let clock = Arc::new(FakeClock::new(UtcInstant::from_millisecond_unchecked(0)));
    (tmp, Ctx::new(db, clock, Actor::app()))
}

fn target(entity: MentionEntity) -> MentionTarget {
    MentionTarget {
        entity,
        id: Id::new(),
    }
}

fn mention(t: MentionTarget, label: &str) -> Value {
    json!({ "type": "mention", "props": { "entity": t.entity.name(), "id": t.id.to_string(), "label": label } })
}

fn text(t: &str) -> Value {
    json!({ "type": "text", "text": t, "styles": {} })
}

fn doc(blocks: &Value) -> RichText {
    RichText::from_json(&blocks.to_string()).unwrap()
}

/// A source that answers from a map, counts its lookups and can fail.
struct Fake {
    entity: MentionEntity,
    labels: HashMap<Id, MentionLabel>,
    calls: Mutex<Vec<Vec<Id>>>,
    fail: bool,
}

impl Fake {
    fn new(entity: MentionEntity, found: &[(Id, &str, bool)]) -> Arc<Self> {
        Arc::new(Self {
            entity,
            labels: found
                .iter()
                .map(|(id, label, archived)| {
                    (
                        *id,
                        MentionLabel {
                            label: (*label).to_owned(),
                            archived: *archived,
                        },
                    )
                })
                .collect(),
            calls: Mutex::default(),
            fail: false,
        })
    }

    fn failing(entity: MentionEntity) -> Arc<Self> {
        Arc::new(Self {
            fail: true,
            ..Arc::into_inner(Self::new(entity, &[])).unwrap()
        })
    }
}

impl MentionSource for Fake {
    fn entity(&self) -> MentionEntity {
        self.entity
    }

    fn lookup<'a>(
        &'a self,
        _: &'a Ctx,
        ids: &'a [Id],
    ) -> MentionFuture<'a, Result<HashMap<Id, MentionLabel>, CoreError>> {
        self.calls.lock().unwrap().push(ids.to_vec());
        Box::pin(async move {
            if self.fail {
                return Err(CoreError::Validation {
                    field: "x",
                    key: "x.failed",
                });
            }
            Ok(ids
                .iter()
                .filter_map(|id| self.labels.get(id).map(|l| (*id, l.clone())))
                .collect())
        })
    }
}

#[test]
fn extracts_nested_blocks_tables_and_dedups_in_first_seen_order() {
    let (a, b, c, d) = (
        target(MentionEntity::Person),
        target(MentionEntity::Company),
        target(MentionEntity::Matter),
        target(MentionEntity::Person),
    );
    let rt = doc(&json!([
        { "type": "paragraph", "content": [text("x"), mention(a, "A"), mention(b, "B")],
          "children": [
            { "type": "toggleListItem", "content": [mention(c, "C")],
              "children": [{ "type": "quote", "content": [mention(a, "A again")] }] }
          ] },
        { "type": "table", "content": { "type": "tableContent", "rows": [
            { "cells": [
                { "type": "tableCell", "content": [mention(d, "D")], "props": {} },
                { "type": "tableCell", "content": [mention(b, "B")], "props": {} } ] } ] } },
        { "type": "divider" }
    ]));
    assert_eq!(rt.mentions(), vec![a, b, c, d]);
    assert_eq!(mentions(rt.document()), vec![a, b, c, d]);
    assert!(RichText::empty().mentions().is_empty());
}

#[test]
fn a_hand_built_mention_with_a_non_v7_id_is_skipped() {
    use crate::richtext::{BlockKind, MentionProps, TextBlockProps};
    let good = target(MentionEntity::Person);
    let mut rt = doc(&json!([{ "type": "paragraph", "content": [mention(good, "A")] }]));
    let mention_of = |id: &str| InlineContent::Mention {
        props: MentionProps {
            entity: MentionEntity::Person,
            id: id.to_owned(),
            label: "B".to_owned(),
        },
    };
    let block = |content| Block {
        id: "b".to_owned(),
        kind: BlockKind::Paragraph {
            props: TextBlockProps::default(),
            content,
        },
        children: Vec::new(),
    };
    let mut document = rt.document().clone();
    document.0.push(block(vec![
        mention_of("0b7e5c1a-0000-4000-8000-000000000001"),
        mention_of("not-an-id"),
    ]));
    assert_eq!(mentions(&document), vec![good]);
    // Redaction never touches them either.
    assert!(!rt.redact_mention(target(MentionEntity::Person)));
}

#[test]
fn the_same_id_under_two_entities_is_two_targets() {
    let id = Id::new();
    let rt = doc(&json!([{ "type": "paragraph", "content": [
        mention(MentionTarget { entity: MentionEntity::Person, id }, "P"),
        mention(MentionTarget { entity: MentionEntity::Company, id }, "C"),
    ] }]));
    assert_eq!(rt.mentions().len(), 2);
}

#[tokio::test]
async fn resolves_present_archived_deleted_and_unknown_in_order() {
    let (_tmp, ctx) = ctx().await;
    let (live, old, gone) = (Id::new(), Id::new(), Id::new());
    let mut registry = MentionRegistry::default();
    registry.register(Fake::new(
        MentionEntity::Person,
        &[(live, "Ada Lovelace", false), (old, "Alan Turing", true)],
    ));
    assert!(registry.has(MentionEntity::Person));
    assert!(!registry.has(MentionEntity::Matter));

    let p = |id| MentionTarget {
        entity: MentionEntity::Person,
        id,
    };
    let company = target(MentionEntity::Company);
    let got = registry
        .resolve(&ctx, &[p(old), company, p(gone), p(live), p(old)])
        .await
        .unwrap();
    let present = |label: &str, archived| Resolution::Present {
        label: label.to_owned(),
        archived,
    };
    assert_eq!(
        got,
        vec![
            present("Alan Turing", true),
            Resolution::Unknown,
            Resolution::Deleted,
            present("Ada Lovelace", false),
            present("Alan Turing", true),
        ]
    );
    assert!(registry.resolve(&ctx, &[]).await.unwrap().is_empty());
}

#[tokio::test]
async fn one_lookup_per_entity_type_with_distinct_ids() {
    let (_tmp, ctx) = ctx().await;
    let people = Fake::new(MentionEntity::Person, &[]);
    let companies = Fake::new(MentionEntity::Company, &[]);
    let mut registry = MentionRegistry::default();
    registry.register(people.clone());
    registry.register(companies.clone());

    let (p1, p2, c1) = (
        target(MentionEntity::Person),
        target(MentionEntity::Person),
        target(MentionEntity::Company),
    );
    registry.resolve(&ctx, &[p1, c1, p2, p1, c1]).await.unwrap();
    assert_eq!(*people.calls.lock().unwrap(), vec![vec![p1.id, p2.id]]);
    assert_eq!(*companies.calls.lock().unwrap(), vec![vec![c1.id]]);
}

#[tokio::test]
async fn a_source_error_fails_the_call() {
    let (_tmp, ctx) = ctx().await;
    let mut registry = MentionRegistry::default();
    registry.register(Fake::failing(MentionEntity::Person));
    let err = registry
        .resolve(&ctx, &[target(MentionEntity::Person)])
        .await
        .unwrap_err();
    assert!(matches!(
        err,
        CoreError::Validation {
            key: "x.failed",
            ..
        }
    ));
}

#[tokio::test]
async fn too_many_targets_are_refused_before_any_lookup() {
    let (_tmp, ctx) = ctx().await;
    let source = Fake::new(MentionEntity::Person, &[]);
    let mut registry = MentionRegistry::default();
    registry.register(source.clone());
    let t = target(MentionEntity::Person);

    assert!(
        registry
            .resolve(&ctx, &vec![t; MAX_RESOLVE_TARGETS])
            .await
            .is_ok()
    );
    let err = registry
        .resolve(&ctx, &vec![t; MAX_RESOLVE_TARGETS + 1])
        .await
        .unwrap_err();
    assert!(matches!(
        err,
        CoreError::Validation {
            field: "targets",
            key: "mention.too_many_targets"
        }
    ));
    assert_eq!(source.calls.lock().unwrap().len(), 1);
}

#[test]
#[should_panic(expected = "already registered")]
fn a_second_source_for_one_entity_panics() {
    let mut registry = MentionRegistry::default();
    registry.register(Fake::new(MentionEntity::Matter, &[]));
    registry.register(Fake::new(MentionEntity::Matter, &[]));
}

#[test]
fn redaction_replaces_labels_rederives_text_and_keeps_other_mentions() {
    let (gone, kept) = (target(MentionEntity::Person), target(MentionEntity::Person));
    let mut rt = doc(&json!([
        { "type": "paragraph", "content": [text("Voir "), mention(gone, "Ada"), text(" et "), mention(kept, "Alan")],
          "children": [{ "type": "quote", "content": [mention(gone, "Ada")] }] },
        { "type": "table", "content": { "type": "tableContent", "rows": [
            { "cells": [{ "type": "tableCell", "content": [mention(gone, "Ada")], "props": {} }] } ] } }
    ]));
    assert!(rt.text().contains("@Ada"));

    assert!(rt.redact_mention(gone));
    assert!(!rt.text().contains("Ada"));
    assert!(rt.text().contains(&format!("@{DELETED_MENTION_LABEL}")));
    assert!(rt.text().contains("@Alan"));
    assert!(!rt.to_json().contains("Ada"));
    assert_eq!(rt.mentions(), vec![gone, kept]);

    // Nothing left to change, and a target absent from the document.
    assert!(!rt.redact_mention(gone));
    assert!(!rt.redact_mention(target(MentionEntity::Person)));
    // Same id, other entity type: untouched.
    let other = MentionTarget {
        entity: MentionEntity::Company,
        id: kept.id,
    };
    assert!(!rt.redact_mention(other));
    assert!(rt.text().contains("@Alan"));
}

#[test]
fn debug_prints_no_label_and_no_id() {
    let t = target(MentionEntity::Person);
    let label = MentionLabel {
        label: "Secret Name".into(),
        archived: true,
    };
    let res = Resolution::Present {
        label: "Secret Name".into(),
        archived: false,
    };
    let rendered = format!(
        "{label:?} {res:?} {:?} {:?}",
        Resolution::Deleted,
        Resolution::Unknown
    );
    assert!(!rendered.contains("Secret"), "{rendered}");
    assert_eq!(
        format!(
            "{res:?} {:?} {:?}",
            Resolution::Deleted,
            Resolution::Unknown
        ),
        "Resolution::Present Resolution::Deleted Resolution::Unknown"
    );
    assert!(!format!("{:?}", MentionRegistry::default()).contains("Secret"));
    assert_eq!(format!("{t:?}"), "MentionTarget { entity: Person, .. }");
}

#[test]
fn serde_shapes_match_the_contract() {
    assert_eq!(
        serde_json::to_value(Resolution::Present {
            label: "L".into(),
            archived: true
        })
        .unwrap(),
        json!({ "status": "present", "label": "L", "archived": true })
    );
    assert_eq!(
        serde_json::to_value(Resolution::Deleted).unwrap(),
        json!({ "status": "deleted" })
    );
    assert_eq!(
        serde_json::to_value(Resolution::Unknown).unwrap(),
        json!({ "status": "unknown" })
    );
    let t = target(MentionEntity::Matter);
    let back: MentionTarget = serde_json::from_value(serde_json::to_value(t).unwrap()).unwrap();
    assert_eq!(back, t);
    assert!(
        serde_json::from_value::<MentionTarget>(
            json!({ "entity": "invoice", "id": t.id.to_string() })
        )
        .is_err()
    );
}
