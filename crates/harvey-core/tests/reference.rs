//! `harvey_core::reference` end to end (#39): the seed against its fixture, every rule and error key, the helpers,
//! and the referencing-column template on the test-only `ref_holder` table.

mod common;

use std::collections::BTreeMap;

use common::{Fixture, check_invariant};
use harvey_core::reference::{
    self, MatterSemantic, ProspectSemantic, RefColor, RefCreate, RefList, RefPatch, RefSemantic,
    RefValue, ReferenceService, in_tx,
};
use harvey_core::{CoreError, Id, UtcInstant};
use serde_json::Value;

const FIXTURE: &str = include_str!("fixtures/appendix_a.json");

fn validation(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

fn conflict(key: &'static str) -> CoreError {
    CoreError::Conflict { key }
}

const NOT_FOUND: CoreError = CoreError::NotFound {
    entity: "ref_value",
};

fn create(list: RefList, label: &str) -> RefCreate {
    RefCreate {
        list,
        label: label.to_owned(),
        color: RefColor::Olive,
        semantic: None,
        code: None,
    }
}

fn with_semantic(mut input: RefCreate, semantic: RefSemantic) -> RefCreate {
    input.semantic = Some(semantic);
    input
}

fn with_code(mut input: RefCreate, code: &str) -> RefCreate {
    input.code = Some(code.to_owned());
    input
}

fn patch() -> RefPatch {
    RefPatch::default()
}

// ---------------------------------------------------------------------------------------------------------------
// Seed

#[tokio::test]
async fn first_start_seeds_every_list_as_the_fixture_says() {
    let f = Fixture::seeded().await;
    let fixture: BTreeMap<String, Vec<Value>> = serde_json::from_str(FIXTURE).unwrap();
    assert_eq!(fixture.len(), RefList::ALL.len());
    let mut total = 0;
    for list in RefList::ALL {
        let want = &fixture[list.as_str()];
        let got = f.svc.list(*list).await.unwrap();
        assert_eq!(got.len(), want.len(), "{list}");
        for (value, want) in got.iter().zip(want) {
            let got = serde_json::json!({
                "position": value.position,
                "label": value.label,
                "code": value.code,
                "color": value.color,
                "semantic": value.semantic,
                "is_default": value.is_default,
            });
            assert_eq!(&got, want, "{list}");
            assert!(value.active && !value.in_use, "{list} {}", value.position);
            assert_eq!(value.list, *list);
        }
        total += got.len();
    }
    assert_eq!(total, 119);
    // One `create` per value, from the app.
    assert_eq!(f.log_count().await, 119);
    assert_eq!(
        f.scalar(
            "SELECT count(*) FROM change_log WHERE entity = 'ref_value' AND action = 'create' \
             AND source = 'app' AND before_json IS NULL AND after_json IS NOT NULL"
        )
        .await,
        119
    );
    check_invariant(&f.svc).await;
}

#[tokio::test]
async fn second_start_seeds_nothing() {
    let f = Fixture::seeded().await;
    let before = f.svc.list(RefList::PartyRole).await.unwrap();
    an_hour_later(&f);
    assert_eq!(f.svc.seed_defaults_if_empty().await.unwrap(), []);
    assert_eq!(f.log_count().await, 119);
    assert_eq!(f.scalar("SELECT count(*) FROM ref_value").await, 119);
    assert_eq!(f.svc.list(RefList::PartyRole).await.unwrap(), before);
}

#[tokio::test]
async fn a_list_with_any_row_is_never_seeded() {
    let f = Fixture::empty().await;
    let mine = f
        .svc
        .create(&create(RefList::NoteType, "Mémo"))
        .await
        .unwrap();
    assert_eq!((mine.position, mine.is_default), (0, false));
    let seeded = f.svc.seed_defaults_if_empty().await.unwrap();
    assert_eq!(seeded.len(), 12);
    assert!(!seeded.contains(&RefList::NoteType));
    let notes = f.svc.list(RefList::NoteType).await.unwrap();
    assert_eq!(notes, [mine]);
}

/// Moves the fake clock one hour on.
fn an_hour_later(f: &Fixture) {
    f.clock.set(UtcInstant::from_millisecond_unchecked(
        common::T0.as_millisecond() + 3_600_000,
    ));
}

// ---------------------------------------------------------------------------------------------------------------
// Rules: every key, table-driven. A refused call changes nothing and logs nothing.

/// What a case does, on a value named by `(list, label)`.
enum Call {
    Create(RefCreate),
    Update(RefList, &'static str, RefPatch),
    Reorder(RefList, Reordering),
    Deactivate(RefList, &'static str),
    Delete(RefList, &'static str),
    UpdateUnknown,
    DeactivateUnknown,
    DeleteUnknown,
}

enum Reordering {
    Missing,
    Extra,
    Duplicate,
    Foreign,
}

async fn run(f: &Fixture, call: &Call) -> Result<(), CoreError> {
    match call {
        Call::Create(input) => f.svc.create(input).await.map(drop),
        Call::Update(list, label, p) => f.svc.update(f.id(*list, label).await, p).await.map(drop),
        Call::Reorder(list, how) => {
            let mut ids: Vec<Id> = f
                .svc
                .list(*list)
                .await
                .unwrap()
                .iter()
                .map(|v| v.id)
                .collect();
            match how {
                Reordering::Missing => drop(ids.pop()),
                Reordering::Extra => ids.push(Id::new()),
                Reordering::Duplicate => {
                    let first = ids[0];
                    *ids.last_mut().unwrap() = first;
                }
                Reordering::Foreign => {
                    *ids.last_mut().unwrap() = f.id(RefList::NoteType, "Note").await;
                }
            }
            f.svc.reorder(*list, &ids).await.map(drop)
        }
        Call::Deactivate(list, label) => f
            .svc
            .deactivate(f.id(*list, label).await, false)
            .await
            .map(drop),
        Call::Delete(list, label) => f.svc.delete(f.id(*list, label).await).await,
        Call::UpdateUnknown => f.svc.update(Id::new(), &patch()).await.map(drop),
        Call::DeactivateUnknown => f.svc.deactivate(Id::new(), false).await.map(drop),
        Call::DeleteUnknown => f.svc.delete(Id::new()).await,
    }
}

#[tokio::test]
async fn every_rule_refuses_with_its_key() {
    use RefList::*;
    let f = Fixture::seeded().await;
    // Setup: an inactive value, and a practice area in use.
    let mut extra = f.svc.create(&create(NoteType, "Télécopie")).await.unwrap();
    extra = f.svc.deactivate(extra.id, false).await.unwrap();
    assert!(!extra.active);
    f.hold(Some(f.id(PracticeArea, "Droit civil").await))
        .await
        .unwrap();

    let long = "é".repeat(101);
    let long: &'static str = Box::leak(long.into_boxed_str());
    let label = |l: &str| RefPatch {
        label: Some(l.to_owned()),
        ..patch()
    };
    let code = |c: &str| RefPatch {
        code: Some(c.to_owned()),
        ..patch()
    };
    let default = |d: bool| RefPatch {
        is_default: Some(d),
        ..patch()
    };
    let cases: Vec<(&str, Call, CoreError)> = vec![
        // label
        (
            "create blank label",
            Call::Create(create(NoteType, "  \t ")),
            validation("label", "ref.label_required"),
        ),
        (
            "create 101 chars",
            Call::Create(create(NoteType, long)),
            validation("label", "ref.label_too_long"),
        ),
        (
            "update blank label",
            Call::Update(NoteType, "Note", label(" ")),
            validation("label", "ref.label_required"),
        ),
        (
            "update 101 chars",
            Call::Update(NoteType, "Note", label(long)),
            validation("label", "ref.label_too_long"),
        ),
        (
            "create label taken (case)",
            Call::Create(create(NoteType, " appel ")),
            conflict("ref.label_taken"),
        ),
        (
            "create label taken (accents)",
            Call::Create(create(NoteType, "VISIOCONFÉRENCE")),
            conflict("ref.label_taken"),
        ),
        (
            "update label taken",
            Call::Update(NoteType, "Note", label("courriel")),
            conflict("ref.label_taken"),
        ),
        // semantic
        (
            "status without semantic",
            Call::Create(create(MatterStatus, "Suspendu")),
            validation("semantic", "ref.semantic_required"),
        ),
        (
            "semantic of another list",
            Call::Create(with_semantic(
                create(MatterStatus, "Suspendu"),
                RefSemantic::Paid,
            )),
            validation("semantic", "ref.semantic_invalid"),
        ),
        (
            "semantic on a plain list",
            Call::Create(with_semantic(create(NoteType, "Fax"), RefSemantic::Open)),
            validation("semantic", "ref.semantic_not_allowed"),
        ),
        // code
        (
            "create code on note_type",
            Call::Create(with_code(create(NoteType, "Fax"), "FAX")),
            validation("code", "ref.code_not_editable"),
        ),
        (
            "create code on payment_method",
            Call::Create(with_code(
                create(PaymentMethod, "Virement instantané"),
                "VIRI",
            )),
            validation("code", "ref.code_not_editable"),
        ),
        (
            "update payment code",
            Call::Update(PaymentMethod, "Chèque", code("CHK")),
            validation("code", "ref.code_not_editable"),
        ),
        (
            "clear payment code",
            Call::Update(PaymentMethod, "Chèque", code("")),
            validation("code", "ref.code_not_editable"),
        ),
        (
            "lowercase code",
            Call::Create(with_code(create(PracticeArea, "Droit rural"), "rur")),
            validation("code", "ref.code_invalid"),
        ),
        (
            "11-char code",
            Call::Create(with_code(
                create(PracticeArea, "Droit rural"),
                "ABCDEFGHIJK",
            )),
            validation("code", "ref.code_invalid"),
        ),
        (
            "code with a dash",
            Call::Create(with_code(create(PracticeArea, "Droit rural"), "R-R")),
            validation("code", "ref.code_invalid"),
        ),
        (
            "update code invalid",
            Call::Update(PracticeArea, "Droit civil", code("Civ")),
            validation("code", "ref.code_invalid"),
        ),
        (
            "create code taken",
            Call::Create(with_code(create(PracticeArea, "Droit rural"), "FAM")),
            conflict("ref.code_taken"),
        ),
        (
            "update code taken",
            Call::Update(PracticeArea, "Droit civil", code("PEN")),
            conflict("ref.code_taken"),
        ),
        // default
        (
            "default on inactive",
            Call::Update(NoteType, "Télécopie", default(true)),
            validation("is_default", "ref.default_inactive"),
        ),
        (
            "undefault the default",
            Call::Update(NoteType, "Note", default(false)),
            validation("is_default", "ref.default_required"),
        ),
        // reorder
        (
            "reorder missing id",
            Call::Reorder(ClientStatus, Reordering::Missing),
            validation("ids", "ref.reorder_mismatch"),
        ),
        (
            "reorder extra id",
            Call::Reorder(ClientStatus, Reordering::Extra),
            validation("ids", "ref.reorder_mismatch"),
        ),
        (
            "reorder duplicate id",
            Call::Reorder(ClientStatus, Reordering::Duplicate),
            validation("ids", "ref.reorder_mismatch"),
        ),
        (
            "reorder foreign id",
            Call::Reorder(ClientStatus, Reordering::Foreign),
            validation("ids", "ref.reorder_mismatch"),
        ),
        // deactivate
        (
            "deactivate default",
            Call::Deactivate(MatterStatus, "Ouvert"),
            validation("active", "ref.default_cannot_deactivate"),
        ),
        (
            "deactivate last converted",
            Call::Deactivate(ProspectStatus, "Converti"),
            validation("active", "ref.semantic_last_active"),
        ),
        (
            "deactivate last closed",
            Call::Deactivate(MatterStatus, "Clos"),
            validation("active", "ref.semantic_last_active"),
        ),
        // delete
        (
            "delete Converti",
            Call::Delete(ProspectStatus, "Converti"),
            validation("semantic", "ref.semantic_not_deletable"),
        ),
        // A semantic value that is also the default: the semantic rule is checked first.
        (
            "delete status default",
            Call::Delete(ClientStatus, "Actif"),
            validation("semantic", "ref.semantic_not_deletable"),
        ),
        (
            "delete default",
            Call::Delete(NoteType, "Note"),
            validation("is_default", "ref.default_not_deletable"),
        ),
        (
            "delete in use",
            Call::Delete(PracticeArea, "Droit civil"),
            conflict("ref.in_use"),
        ),
        // unknown ids
        ("update unknown", Call::UpdateUnknown, NOT_FOUND),
        ("deactivate unknown", Call::DeactivateUnknown, NOT_FOUND),
        ("delete unknown", Call::DeleteUnknown, NOT_FOUND),
    ];

    let rows = f.scalar("SELECT count(*) FROM ref_value").await;
    let logs = f.log_count().await;
    for (name, call, want) in &cases {
        assert_eq!(run(&f, call).await, Err(*want), "{name}");
        assert_eq!(f.log_count().await, logs, "{name} logged");
    }
    assert_eq!(f.scalar("SELECT count(*) FROM ref_value").await, rows);
    check_invariant(&f.svc).await;
}

// ---------------------------------------------------------------------------------------------------------------
// Successful calls

#[tokio::test]
async fn create_appends_an_active_non_default_value() {
    let f = Fixture::seeded().await;
    let logs = f.log_count().await;
    let v = f
        .svc
        .create(&with_semantic(
            create(RefList::MatterStatus, "  Suspendu  "),
            RefSemantic::Open,
        ))
        .await
        .unwrap();
    assert_eq!(v.label, "Suspendu");
    assert_eq!(
        (v.position, v.active, v.is_default, v.in_use),
        (8, true, false, false)
    );
    assert_eq!(v.semantic, Some(RefSemantic::Open));
    assert_eq!(v.color, RefColor::Olive);
    assert_eq!(f.log_count().await, logs + 1);
    assert_eq!(
        f.svc.list(RefList::MatterStatus).await.unwrap().last(),
        Some(&v)
    );

    // 100 characters (not bytes) is fine; a practice area takes a code, `""` means none.
    let hundred = "é".repeat(100);
    let area = f
        .svc
        .create(&with_code(create(RefList::PracticeArea, &hundred), "RUR1"))
        .await
        .unwrap();
    assert_eq!((area.code.as_deref(), area.position), (Some("RUR1"), 17));
    let bare = f
        .svc
        .create(&with_code(create(RefList::PracticeArea, "Droit rural"), ""))
        .await
        .unwrap();
    assert_eq!(bare.code, None);
}

#[tokio::test]
async fn update_changes_label_colour_and_code() {
    let f = Fixture::seeded().await;
    let id = f.id(RefList::PracticeArea, "Droit fiscal").await;
    let logs = f.log_count().await;
    an_hour_later(&f);
    let v = f
        .svc
        .update(
            id,
            &RefPatch {
                label: Some(" Droit fiscal et douanier ".into()),
                color: Some(RefColor::Prune),
                code: Some("FISC".into()),
                is_default: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(v.label, "Droit fiscal et douanier");
    assert_eq!(
        (v.color, v.code.as_deref()),
        (RefColor::Prune, Some("FISC"))
    );
    assert_eq!(f.log_count().await, logs + 1);
    // Only the changed columns (and id, updated_at) are logged.
    let after: String =
        f.ctx
            .read(|c| {
                Box::pin(async move {
                    Ok(sqlx::query_scalar(
                        "SELECT after_json FROM change_log ORDER BY id DESC LIMIT 1",
                    )
                    .fetch_one(c)
                    .await?)
                })
            })
            .await
            .unwrap();
    let after: Value = serde_json::from_str(&after).unwrap();
    let mut keys: Vec<&str> = after
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(keys, ["code", "color", "id", "label", "updated_at"]);

    // `""` clears the code; a change of case only is allowed on the value itself.
    let v = f
        .svc
        .update(
            id,
            &RefPatch {
                label: Some("droit fiscal et douanier".into()),
                code: Some(String::new()),
                ..patch()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        (v.label.as_str(), v.code),
        ("droit fiscal et douanier", None)
    );
    assert_eq!(f.log_count().await, logs + 2);
}

#[tokio::test]
async fn no_op_calls_write_nothing() {
    let f = Fixture::seeded().await;
    let note = f.value(RefList::NoteType, "Note").await;
    let appel = f.value(RefList::NoteType, "Appel").await;
    let logs = f.log_count().await;

    let same = RefPatch {
        label: Some("  Note ".into()),
        color: Some(note.color),
        code: None,
        is_default: Some(true),
    };
    assert_eq!(f.svc.update(note.id, &same).await.unwrap(), note);
    assert_eq!(f.svc.update(note.id, &patch()).await.unwrap(), note);
    // `is_default = false` on a value that is not the default: nothing to do.
    let p = RefPatch {
        is_default: Some(false),
        ..patch()
    };
    assert_eq!(f.svc.update(appel.id, &p).await.unwrap(), appel);
    // A practice area keeps its own code.
    let fam = f.value(RefList::PracticeArea, "Droit de la famille").await;
    let p = RefPatch {
        code: Some("FAM".into()),
        ..patch()
    };
    assert_eq!(f.svc.update(fam.id, &p).await.unwrap(), fam);
    // Reactivating an active value, reordering into the same order.
    assert_eq!(f.svc.deactivate(appel.id, true).await.unwrap(), appel);
    let notes = f.svc.list(RefList::NoteType).await.unwrap();
    let ids: Vec<Id> = notes.iter().map(|v| v.id).collect();
    assert_eq!(f.svc.reorder(RefList::NoteType, &ids).await.unwrap(), notes);
    assert_eq!(f.log_count().await, logs);
}

#[tokio::test]
async fn a_new_default_clears_the_previous_one() {
    let f = Fixture::seeded().await;
    let new = f.id(RefList::EventType, "Expertise").await;
    let logs = f.log_count().await;
    let p = RefPatch {
        is_default: Some(true),
        ..patch()
    };
    let v = f.svc.update(new, &p).await.unwrap();
    assert!(v.is_default);
    assert!(!f.value(RefList::EventType, "Rendez-vous").await.is_default);
    assert_eq!(f.log_count().await, logs + 2);
    assert_eq!(
        reference::default_for(&f.ctx, RefList::EventType).await,
        Ok(new)
    );
    check_invariant(&f.svc).await;
}

#[tokio::test]
async fn reorder_writes_contiguous_positions() {
    let f = Fixture::seeded().await;
    let before = f.svc.list(RefList::ClientStatus).await.unwrap();
    let mut ids: Vec<Id> = before.iter().map(|v| v.id).collect();
    ids.reverse();
    let logs = f.log_count().await;
    let after = f.svc.reorder(RefList::ClientStatus, &ids).await.unwrap();
    assert_eq!(after.iter().map(|v| v.id).collect::<Vec<_>>(), ids);
    assert_eq!(
        after.iter().map(|v| v.position).collect::<Vec<_>>(),
        [0, 1, 2]
    );
    // The middle value did not move: two rows written.
    assert_eq!(f.log_count().await, logs + 2);
    assert_eq!(f.svc.list(RefList::ClientStatus).await.unwrap(), after);

    // After a delete leaves a gap, a reorder in the same order closes it.
    let extra = f
        .svc
        .create(&create(RefList::NoteType, "Télécopie"))
        .await
        .unwrap();
    let last = f
        .svc
        .create(&create(RefList::NoteType, "SMS"))
        .await
        .unwrap();
    f.svc.delete(extra.id).await.unwrap();
    let notes = f.svc.list(RefList::NoteType).await.unwrap();
    assert_eq!(notes.last().unwrap().position, 9);
    let ids: Vec<Id> = notes.iter().map(|v| v.id).collect();
    let notes = f.svc.reorder(RefList::NoteType, &ids).await.unwrap();
    assert_eq!(notes.last().map(|v| (v.id, v.position)), Some((last.id, 8)));
}

#[tokio::test]
async fn deactivate_and_reactivate() {
    let f = Fixture::seeded().await;
    // One of several `open` matter statuses can go.
    let attente = f.id(RefList::MatterStatus, "En attente").await;
    let v = f.svc.deactivate(attente, false).await.unwrap();
    assert!(!v.active);
    // `issued` has three values: two may go, not the third.
    let emise = f.id(RefList::InvoiceStatus, "Émise").await;
    let contestee = f.id(RefList::InvoiceStatus, "Contestée").await;
    let irr = f.id(RefList::InvoiceStatus, "Irrécouvrable").await;
    f.svc.deactivate(emise, false).await.unwrap();
    f.svc.deactivate(contestee, false).await.unwrap();
    assert_eq!(
        f.svc.deactivate(irr, false).await,
        Err(validation("active", "ref.semantic_last_active"))
    );
    // Reactivation is always allowed.
    assert!(f.svc.deactivate(emise, true).await.unwrap().active);
    f.svc.deactivate(irr, false).await.unwrap();
    // A plain value that is not the default.
    let appel = f.id(RefList::NoteType, "Appel").await;
    assert!(!f.svc.deactivate(appel, false).await.unwrap().active);
    check_invariant(&f.svc).await;
}

#[tokio::test]
async fn delete_an_unused_extra_value() {
    let f = Fixture::seeded().await;
    let v = f
        .svc
        .create(&create(RefList::NoteType, "Télécopie"))
        .await
        .unwrap();
    let logs = f.log_count().await;
    f.svc.delete(v.id).await.unwrap();
    assert!(
        f.svc
            .list(RefList::NoteType)
            .await
            .unwrap()
            .iter()
            .all(|x| x.id != v.id)
    );
    assert_eq!(f.log_count().await, logs + 1);
    assert_eq!(
        f.scalar("SELECT count(*) FROM change_log WHERE action = 'delete' AND before_json IS NOT NULL AND after_json IS NULL")
            .await,
        1
    );
    assert_eq!(f.svc.delete(v.id).await, Err(NOT_FOUND));
    // A seeded non-status value that is not the default can go too.
    f.svc
        .delete(f.id(RefList::PartyRole, "Témoin").await)
        .await
        .unwrap();
}

#[tokio::test]
async fn in_use_follows_the_registry() {
    let f = Fixture::seeded().await;
    let civ = f.id(RefList::PracticeArea, "Droit civil").await;
    let holder = f.hold(Some(civ)).await.unwrap();
    assert!(f.value(RefList::PracticeArea, "Droit civil").await.in_use);
    assert!(!f.value(RefList::PracticeArea, "Droit pénal").await.in_use);
    // `update` and `deactivate` report it too.
    let v = f.svc.deactivate(civ, false).await.unwrap();
    assert!(v.in_use && !v.active);
    assert_eq!(f.svc.delete(civ).await, Err(conflict("ref.in_use")));
    // Once released, it can be deleted.
    f.rehold(holder, None).await.unwrap();
    assert!(!f.value(RefList::PracticeArea, "Droit civil").await.in_use);
    f.svc.delete(civ).await.unwrap();

    // The production registry is empty: nothing is in use.
    let plain = ReferenceService::new(f.ctx.clone());
    let pen = f.id(RefList::PracticeArea, "Droit pénal").await;
    f.hold(Some(pen)).await.unwrap();
    assert!(
        plain
            .list(RefList::PracticeArea)
            .await
            .unwrap()
            .iter()
            .all(|v| !v.in_use)
    );
}

// ---------------------------------------------------------------------------------------------------------------
// Helpers

#[tokio::test]
async fn helpers_read_inside_and_outside_a_transaction() {
    let f = Fixture::seeded().await;
    let ctx = &f.ctx;
    let clos = f.id(RefList::MatterStatus, "Clos").await;
    let ouvert = f.id(RefList::MatterStatus, "Ouvert").await;

    assert_eq!(
        reference::default_for(ctx, RefList::MatterStatus).await,
        Ok(ouvert)
    );
    assert_eq!(
        reference::values_with_semantic(ctx, RefList::MatterStatus, MatterSemantic::Closed).await,
        Ok(vec![clos])
    );
    assert_eq!(
        reference::values_with_semantic(ctx, RefList::MatterStatus, RefSemantic::Open)
            .await
            .unwrap()
            .len(),
        7
    );
    assert_eq!(
        reference::values_with_semantic(ctx, RefList::MatterStatus, ProspectSemantic::Converted)
            .await,
        Err(validation("semantic", "ref.semantic_invalid"))
    );
    assert_eq!(
        reference::semantic_of(ctx, clos).await,
        Ok(Some(RefSemantic::Closed))
    );
    let note = f.id(RefList::NoteType, "Note").await;
    assert_eq!(reference::semantic_of(ctx, note).await, Ok(None));
    assert_eq!(reference::semantic_of(ctx, Id::new()).await, Err(NOT_FOUND));
    assert_eq!(
        reference::ensure_in_list(ctx, clos, RefList::MatterStatus).await,
        Ok(())
    );
    assert_eq!(
        reference::ensure_in_list(ctx, clos, RefList::ClientStatus).await,
        Err(validation("ref_value", "ref.wrong_list"))
    );
    assert_eq!(
        reference::ensure_in_list(ctx, Id::new(), RefList::ClientStatus).await,
        Err(NOT_FOUND)
    );

    // Inside another service's transaction.
    let got = ctx
        .read(|c| {
            Box::pin(async move {
                let d = in_tx::default_for(c, RefList::ClientStatus).await?;
                in_tx::ensure_in_list(c, d, RefList::ClientStatus).await?;
                in_tx::semantic_of(c, d).await
            })
        })
        .await
        .unwrap();
    assert_eq!(got, Some(RefSemantic::Active));

    // Before seeding, a list has no default.
    let empty = Fixture::empty().await;
    assert_eq!(
        reference::default_for(&empty.ctx, RefList::NoteType).await,
        Err(NOT_FOUND)
    );
}

// ---------------------------------------------------------------------------------------------------------------
// The referencing-column template (docs/schema.md), on `ref_holder.area_id` → `practice_area`.

#[tokio::test]
async fn referencing_column_template() {
    let f = Fixture::seeded().await;
    let wrong = validation("trigger", "ref.wrong_list");
    let area = f.id(RefList::PracticeArea, "Droit pénal").await;
    let note = f.id(RefList::NoteType, "Note").await;

    // Insert: the right list and NULL pass, another list is refused.
    let holder = f.hold(Some(area)).await.unwrap();
    f.hold(None).await.unwrap();
    assert_eq!(f.hold(Some(note)).await, Err(wrong));
    // An id that is no value at all: the trigger sees a NULL list and refuses it first.
    assert_eq!(f.hold(Some(Id::new())).await, Err(wrong));

    // Update of the column: same rule.
    assert_eq!(f.rehold(holder, Some(note)).await, Err(wrong));
    f.rehold(holder, None).await.unwrap();
    f.rehold(holder, Some(area)).await.unwrap();

    // ON DELETE RESTRICT: the referenced value cannot go, even behind the service's back.
    assert_eq!(
        f.raw_delete(area).await,
        Err(validation("foreign_key", "validation.reference_missing"))
    );
    assert!(
        f.svc
            .list(RefList::PracticeArea)
            .await
            .unwrap()
            .iter()
            .any(|v| v.id == area)
    );
}

#[tokio::test]
async fn values_round_trip_through_serde() {
    let f = Fixture::seeded().await;
    let values = f.svc.list(RefList::InvoiceStatus).await.unwrap();
    let json = serde_json::to_string(&values).unwrap();
    let back: Vec<RefValue> = serde_json::from_str(&json).unwrap();
    assert_eq!(back, values);
}

// ---------------------------------------------------------------------------------------------------------------
// Choosing a value (#56), and the real registry on `person_company.role_id`.

#[tokio::test]
async fn a_selectable_value_is_in_the_list_and_active_unless_unchanged() {
    let f = Fixture::seeded().await;
    let role = f.id(RefList::AffiliationRole, "Associé").await;
    let other = f.id(RefList::AffiliationRole, "Gérant").await;
    let note = f.id(RefList::NoteType, "Note").await;
    let check = async |id: Id, stored: Option<Id>| {
        f.ctx
            .read(|c| {
                Box::pin(in_tx::ensure_selectable(
                    c,
                    id,
                    RefList::AffiliationRole,
                    "role_id",
                    stored,
                ))
            })
            .await
    };

    assert_eq!(check(role, None).await, Ok(()));
    assert_eq!(
        check(note, None).await,
        Err(validation("role_id", "ref.wrong_list"))
    );
    // Holding a value of another list does not excuse it.
    assert_eq!(
        check(note, Some(note)).await,
        Err(validation("role_id", "ref.wrong_list"))
    );
    assert_eq!(check(Id::new(), None).await, Err(NOT_FOUND));

    f.svc.deactivate(role, false).await.unwrap();
    let inactive = Err(validation("role_id", "ref.inactive"));
    assert_eq!(check(role, None).await, inactive);
    assert_eq!(check(role, Some(other)).await, inactive);
    assert_eq!(check(role, Some(role)).await, Ok(()));
}

#[tokio::test]
async fn a_role_that_an_affiliation_uses_cannot_be_deleted() {
    let f = Fixture::seeded().await;
    let svc = ReferenceService::new(f.ctx.clone());
    let role = f.id(RefList::AffiliationRole, "Associé").await;
    harvey_db::write(f.ctx.db(), |c| {
        Box::pin(async move {
            for sql in [
                "INSERT INTO person (id, last_name, search_name, created_at, updated_at, created_by, updated_by) \
                 SELECT 'p', 'x', 'x', '', '', id, id FROM user",
                "INSERT INTO company (id, name, search_name, created_at, updated_at, created_by, updated_by) \
                 SELECT 'c', 'x', 'x', '', '', id, id FROM user",
            ] {
                sqlx::query(sql).execute(&mut *c).await?;
            }
            sqlx::query(
                "INSERT INTO person_company (id, person_id, company_id, role_id, is_primary_contact, created_at, \
                 updated_at, created_by, updated_by) SELECT 'l', 'p', 'c', ?, 0, '', '', id, id FROM user",
            )
            .bind(role)
            .execute(c)
            .await?;
            Ok::<_, CoreError>(())
        })
    })
    .await
    .unwrap();

    let in_use = async || {
        svc.list(RefList::AffiliationRole)
            .await
            .unwrap()
            .iter()
            .find(|v| v.id == role)
            .is_some_and(|v| v.in_use)
    };
    assert!(in_use().await);
    assert_eq!(svc.delete(role).await, Err(conflict("ref.in_use")));
}
