//! `MatterService::duplicate` on a temporary database (#75): the rules of `api-contract.md`, what is copied and what is
//! not, the exclusion from Claude, the hooks, the rollback and the audit rows.

mod common;

use std::sync::Mutex;

use common::T0;
use common::contacts::{
    Fixture, NO_CLIENT, NO_VALUE, invalid, mention_doc, not_found, text_doc, with,
};
use harvey_core::contacts::{Client, ContactService};
use harvey_core::matters::{
    DuplicateOptions, DuplicatedHooks, HookFuture, MATTER_DUPLICATED_HOOKS, Matter,
    MatterDuplicate, MatterDuplicatedHook, MatterListFilter, MatterParty, MatterService,
};
use harvey_core::numbering::{
    NumberingReset, NumberingScope, NumberingService, NumberingTarget, NumberingUpdate,
};
use harvey_core::reference::{RefList, RefSemantic};
use harvey_core::{Actor, CoreError, Id, UtcInstant, WriteTx};
use harvey_db::repos::matter_party::{self as party_repo, MatterPartyRow};
use jiff::SignedDuration;
use serde_json::{Value, json};

const NO_MATTER: CoreError = not_found("matter");

/// The seeded lists, the services over the real linked-data registry, and a client.
struct World {
    f: Fixture,
    contacts: ContactService,
    matters: MatterService,
    client: Client,
}

impl World {
    async fn new() -> Self {
        let f = Fixture::seeded().await;
        let contacts = ContactService::new(f.ctx.clone());
        let client = contacts
            .client_create(new_client("Dupont", json!({})))
            .await
            .unwrap();
        Self {
            matters: MatterService::new(f.ctx.clone()),
            f,
            contacts,
            client,
        }
    }

    async fn client(&self, last_name: &str, fields: Value) -> Client {
        let input = new_client(last_name, fields);
        self.contacts.client_create(input).await.unwrap()
    }

    async fn matter(&self, fields: Value) -> Matter {
        let base = json!({ "client_id": self.client.id, "title": "Divorce" });
        let input = serde_json::from_value(with(base, fields)).unwrap();
        self.matters.create(input).await.unwrap()
    }

    async fn role(&self, label: &str) -> Id {
        self.f.value(RefList::PartyRole, label).await.id
    }

    async fn area(&self, label: &str) -> Id {
        self.f.value(RefList::PracticeArea, label).await.id
    }

    async fn add(&self, matter: Id, fields: Value) -> MatterParty {
        let input = serde_json::from_value(fields).unwrap();
        self.matters.party_add(matter, input).await.unwrap()
    }

    /// The input of a duplicate of `source` for its client, with its parties, changed by `fields`.
    fn input(&self, source: &Matter, fields: Value) -> MatterDuplicate {
        let base = json!({
            "title": "Copie", "client_id": source.client.id, "copy_parties": true,
        });
        serde_json::from_value(with(base, fields)).unwrap()
    }

    async fn duplicate(&self, source: &Matter, fields: Value) -> Result<Matter, CoreError> {
        let input = self.input(source, fields);
        self.matters.duplicate(source.id, input).await
    }

    /// The stored parties of `matter`, by position.
    async fn rows(&self, matter: Id) -> Vec<MatterPartyRow> {
        let details = self
            .f
            .ctx
            .read(|c| Box::pin(async move { Ok(party_repo::details_of_matter(c, matter).await?) }))
            .await
            .unwrap();
        details.into_iter().map(|d| d.party).collect()
    }

    async fn counter(&self) -> u32 {
        let numbering = NumberingService::new(self.f.ctx.clone());
        let state = numbering.get(NumberingTarget::Matter).await.unwrap();
        state.next_value
    }

    async fn total(&self) -> u32 {
        let filter = MatterListFilter {
            archived: serde_json::from_value(json!("include")).unwrap(),
            ..MatterListFilter::default()
        };
        self.matters.list(&filter).await.unwrap().total
    }
}

fn new_client(last_name: &str, fields: Value) -> harvey_core::contacts::ClientCreate {
    let base = json!({ "stage": "client", "new_person": { "last_name": last_name } });
    serde_json::from_value(with(base, fields)).unwrap()
}

// --- parties ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn the_parties_are_copied_column_by_column() {
    let w = World::new().await;
    let source = w.matter(json!({})).await;
    let person = json!({ "first_name": "Jeanne", "last_name": "Durand" });
    let person = w
        .contacts
        .person_create(serde_json::from_value(person).unwrap())
        .await
        .unwrap();
    let company = w
        .contacts
        .company_create(serde_json::from_value(json!({ "name": "Acme" })).unwrap())
        .await
        .unwrap();
    let (first, second) = (w.role("Partie adverse").await, w.role("Témoin").await);
    let full = json!({
        "person_id": person.id, "role_id": first, "court": "TJ de Lyon", "chamber": "2e",
        "case_number": "24/01", "other_references": "RG", "notes": mention_doc("person", person.id, "J"),
    });
    w.add(source.id, full).await;
    let removed = w
        .add(source.id, json!({ "free_name": "Parti", "role_id": first }))
        .await;
    w.add(
        source.id,
        json!({ "company_id": company.id, "role_id": second }),
    )
    .await;
    w.add(
        source.id,
        json!({ "free_name": "Inconnu", "role_id": second, "notes": text_doc("N") }),
    )
    .await;
    w.matters.party_remove(removed.id).await.unwrap();
    w.f.refs().deactivate(second, false).await.unwrap();
    w.contacts.person_archive(person.id).await.unwrap();

    let before = w.rows(source.id).await;
    let listed = w.matters.party_list(source.id).await.unwrap();
    let later: UtcInstant = T0.checked_add(SignedDuration::from_hours(1)).unwrap();
    w.f.clock.set(later);
    let skip = w.f.log().await.len();
    let new = w.duplicate(&source, json!({})).await.unwrap();

    let copies = w.rows(new.id).await;
    assert_eq!(
        copies.iter().map(|p| p.position).collect::<Vec<_>>(),
        [0, 2, 3]
    );
    assert_eq!(copies.len(), before.len());
    for (copy, stored) in copies.iter().zip(&before) {
        assert!(copy.id != stored.id);
        assert_eq!((copy.created_at, copy.updated_at), (later, later));
        let want = MatterPartyRow {
            id: copy.id,
            matter_id: new.id,
            created_at: copy.created_at,
            updated_at: copy.updated_at,
            created_by: copy.created_by,
            updated_by: copy.updated_by,
            ..stored.clone()
        };
        assert!(*copy == want);
    }
    assert!(copies[0].notes_text.is_some());
    assert!(w.rows(source.id).await == before);
    assert!(w.matters.party_list(source.id).await.unwrap() == listed);
    assert!(w.matters.get(source.id, false).await.unwrap() == source);
    assert_eq!(
        w.f.logged(skip).await,
        [
            "matter create",
            "matter_party create",
            "matter_party create",
            "matter_party create",
        ]
    );
    let log = w.f.log().await;
    assert_eq!(log[skip].id, new.id.to_string());
    let after = log[skip + 1].after.as_ref().unwrap();
    assert_eq!(after["matter_id"], new.id.to_string());
    assert_eq!(after["person_id"], person.id.to_string());
}

#[tokio::test]
async fn the_parties_are_left_when_not_asked() {
    let w = World::new().await;
    let source = w.matter(json!({})).await;
    let role = w.role("Témoin").await;
    w.add(source.id, json!({ "free_name": "X", "role_id": role }))
        .await;
    let skip = w.f.log().await.len();
    let new = w
        .duplicate(&source, json!({ "copy_parties": false }))
        .await
        .unwrap();
    assert!(w.rows(new.id).await.is_empty());
    assert_eq!(w.f.logged(skip).await, ["matter create"]);
}

// --- the new matter -----------------------------------------------------------------------------------------------

#[tokio::test]
async fn the_copy_of_a_pinned_matter_is_not_pinned() {
    let w = World::new().await;
    let source = w.matter(json!({})).await;
    let source = w.matters.pin(source.id).await.unwrap();
    let skip = w.f.log().await.len();
    let new = w.duplicate(&source, json!({})).await.unwrap();
    assert!(!new.pinned);
    assert!(w.matters.get(source.id, false).await.unwrap() == source);
    assert_eq!(w.f.logged(skip).await, ["matter create"]);
}

#[tokio::test]
async fn the_new_matter_takes_nothing_else_from_the_source() {
    let w = World::new().await;
    let closed = w.f.value(RefList::MatterStatus, "Clos").await.id;
    let area = w.area("Droit de la famille").await;
    let source = w
        .matter(json!({
            "status_id": closed, "opened_date": "2020-02-29", "reference": "Ancien",
            "summary": text_doc("Résumé"), "practice_area_id": area,
        }))
        .await;
    let source = w.matters.archive(source.id).await.unwrap();
    let skip = w.f.log().await.len();

    let new = w
        .duplicate(&source, json!({ "title": "  Copie  " }))
        .await
        .unwrap();
    assert!(new.id != source.id);
    assert_eq!(new.title, "Copie");
    assert_eq!(new.client.id, w.client.id);
    assert_eq!(new.reference, "2026-0001");
    assert_eq!(new.status.semantic, Some(RefSemantic::Open));
    assert_eq!(new.opened_date, w.f.ctx.clock().today());
    assert_eq!((new.closed_at, new.archived_at), (None, None));
    assert_eq!(new.summary, None);
    assert_eq!(new.practice_area, None, "none, not that of the source");
    assert!(!new.mcp_excluded);
    assert!(w.matters.get(new.id, false).await.unwrap() == new);
    assert!(w.matters.get(source.id, false).await.unwrap() == source);
    assert_eq!(w.f.logged(skip).await, ["matter create"]);

    let blank = w
        .duplicate(&source, json!({ "practice_area_id": " " }))
        .await
        .unwrap();
    assert_eq!(blank.practice_area, None);
    let with_area = w
        .duplicate(&source, json!({ "practice_area_id": area }))
        .await
        .unwrap();
    assert_eq!(with_area.practice_area.unwrap().id, area);
}

#[tokio::test]
async fn the_reference_is_new_and_skips_a_taken_one() {
    let w = World::new().await;
    let source = w.matter(json!({})).await;
    assert_eq!(source.reference, "2026-0001");
    w.matter(json!({ "reference": "2026-0002" })).await;
    let new = w.duplicate(&source, json!({})).await.unwrap();
    assert_eq!(new.reference, "2026-0003");
}

#[tokio::test]
async fn the_codes_are_those_of_the_new_area_and_client() {
    let w = World::new().await;
    let source = w.matter(json!({ "reference": "X" })).await;
    let coded = w.client("Martin", json!({ "short_code": "MAR" })).await;
    let bare =
        w.f.add_value(RefList::PracticeArea, "Sans code", None)
            .await;
    let area = w.area("Droit de la famille").await;
    NumberingService::new(w.f.ctx.clone())
        .update(&NumberingUpdate {
            target: NumberingTarget::Matter,
            pattern: "{AREA}-{CLIENT}-{SEQ:2}".into(),
            reset: NumberingReset::Never,
            scope: NumberingScope::Global,
        })
        .await
        .unwrap();
    let writes = w.f.log().await.len();
    let no_area = invalid("practice_area_id", "numbering.area_code_missing");
    let no_code = invalid("client.short_code", "numbering.client_short_code_missing");
    for (fields, want) in [
        (json!({ "client_id": coded.id }), no_area),
        (
            json!({ "client_id": coded.id, "practice_area_id": bare }),
            no_area,
        ),
        (json!({ "practice_area_id": area }), no_code),
    ] {
        assert_eq!(w.duplicate(&source, fields).await.unwrap_err(), want);
    }
    assert_eq!(w.f.log().await.len(), writes);
    assert_eq!(w.counter().await, 1);

    let fields = json!({ "client_id": coded.id, "practice_area_id": area });
    let new = w.duplicate(&source, fields).await.unwrap();
    assert_eq!(new.reference, "FAM-MAR-01");
    assert_eq!(new.client.id, coded.id);
}

#[tokio::test]
async fn the_exclusion_follows_the_source_and_its_client() {
    let w = World::new().await;
    let other = w.client("Martin", json!({})).await;
    for (matter_flag, client_flag, other_client, want) in [
        (false, false, false, false),
        (false, false, true, false),
        (true, false, false, true),
        (true, false, true, true),
        (false, true, false, false),
        (false, true, true, true),
    ] {
        let source = w.matter(json!({})).await;
        let flag = |on: bool| if on { "1" } else { "0" };
        w.f.exec(
            "UPDATE matter SET mcp_excluded = CAST(? AS INTEGER) WHERE id = ?",
            &[flag(matter_flag), &source.id.to_string()],
        )
        .await;
        w.f.exec(
            "UPDATE client SET mcp_excluded = CAST(? AS INTEGER) WHERE id = ?",
            &[flag(client_flag), &w.client.id.to_string()],
        )
        .await;
        let client_id = if other_client { other.id } else { w.client.id };
        let skip = w.f.log().await.len();
        let new = w
            .duplicate(&source, json!({ "client_id": client_id }))
            .await
            .unwrap();
        let case = (matter_flag, client_flag, other_client);
        assert_eq!(new.mcp_excluded, want, "{case:?}");
        assert_eq!(w.f.logged(skip).await, ["matter create"], "{case:?}");
        let log = w.f.log().await;
        assert_eq!(log[skip].after.as_ref().unwrap()["mcp_excluded"], want);
    }
}

#[tokio::test]
async fn refusals_write_nothing() {
    let w = World::new().await;
    let source = w.matter(json!({})).await;
    let archived = w.client("Archivé", json!({})).await;
    w.f.archive_client(archived.id).await.unwrap();
    let inactive = w.area("Droit pénal").await;
    w.f.refs().deactivate(inactive, false).await.unwrap();
    let status = w.f.value(RefList::MatterStatus, "Clos").await.id;
    let writes = w.f.log().await.len();
    let counter = w.counter().await;

    let input = w.input(&source, json!({ "client_id": archived.id }));
    let unknown = w.matters.duplicate(Id::new(), input).await;
    assert_eq!(unknown.unwrap_err(), NO_MATTER, "the source comes first");
    for (fields, want) in [
        (json!({ "client_id": Id::new(), "title": "" }), NO_CLIENT),
        (
            json!({ "client_id": archived.id, "title": "" }),
            invalid("client_id", "matter.client_archived"),
        ),
        (
            json!({ "title": " " }),
            invalid("title", "matter.title_required"),
        ),
        (
            json!({ "title": "a".repeat(201) }),
            invalid("title", "matter.too_long"),
        ),
        (json!({ "practice_area_id": Id::new() }), NO_VALUE),
        (
            json!({ "practice_area_id": status }),
            invalid("practice_area_id", "ref.wrong_list"),
        ),
        (
            json!({ "practice_area_id": inactive }),
            invalid("practice_area_id", "ref.inactive"),
        ),
    ] {
        assert_eq!(w.duplicate(&source, fields).await.unwrap_err(), want);
    }
    assert_eq!(w.f.log().await.len(), writes);
    assert_eq!(w.counter().await, counter);
    assert_eq!(w.total().await, 1);
}

#[tokio::test]
async fn a_party_that_fails_leaves_nothing() {
    let w = World::new().await;
    let source = w.matter(json!({})).await;
    let role = w.role("Témoin").await;
    for name in ["Un", "Deux"] {
        w.add(source.id, json!({ "free_name": name, "role_id": role }))
            .await;
    }
    w.f.exec(
        "CREATE TRIGGER refuse_second BEFORE INSERT ON matter_party WHEN NEW.position = 1 \
         BEGIN SELECT RAISE(ABORT, 'refused'); END",
        &[],
    )
    .await;
    let writes = w.f.log().await.len();
    let dump = w.f.dump().await;
    let counter = w.counter().await;

    assert!(w.duplicate(&source, json!({})).await.is_err());
    assert_eq!(w.total().await, 1);
    assert_eq!(w.f.log().await.len(), writes);
    assert_eq!(w.f.dump().await, dump);
    assert_eq!(w.counter().await, counter);
}

// --- hooks --------------------------------------------------------------------------------------------------------

#[derive(Debug, Default)]
struct Recorder {
    seen: Mutex<Vec<(Id, Id, DuplicateOptions, i64)>>,
    refuse: Mutex<bool>,
}

impl MatterDuplicatedHook for Recorder {
    fn on_duplicated<'a>(
        &'a self,
        tx: &'a mut WriteTx<'_>,
        source_id: Id,
        new_id: Id,
        options: DuplicateOptions,
    ) -> HookFuture<'a> {
        Box::pin(async move {
            let parties: i64 =
                sqlx::query_scalar("SELECT count(*) FROM matter_party WHERE matter_id = ?")
                    .bind(new_id)
                    .fetch_one(tx.conn())
                    .await?;
            self.seen
                .lock()
                .unwrap()
                .push((source_id, new_id, options, parties));
            if *self.refuse.lock().unwrap() {
                return Err(CoreError::Internal);
            }
            Ok(())
        })
    }
}

#[tokio::test]
async fn the_hooks_run_after_the_parties_and_can_refuse_all() {
    let w = World::new().await;
    // A registry is `'static`: both are kept for the whole run.
    let recorder: &'static Recorder = Box::leak(Box::default());
    let hooks: DuplicatedHooks = Box::leak(Box::new([recorder as &dyn MatterDuplicatedHook]));
    let matters = MatterService::with_duplicated_hooks(w.f.ctx.clone(), hooks);
    let source = w.matter(json!({})).await;
    let role = w.role("Témoin").await;
    w.add(source.id, json!({ "free_name": "X", "role_id": role }))
        .await;

    for (copy_parties, copy_fee_agreement, parties) in [(true, false, 1), (false, true, 0)] {
        let fields = json!({
            "copy_parties": copy_parties, "copy_fee_agreement": copy_fee_agreement,
        });
        let new = matters
            .duplicate(source.id, w.input(&source, fields))
            .await
            .unwrap();
        let options = DuplicateOptions {
            copy_parties,
            copy_fee_agreement,
        };
        assert_eq!(
            std::mem::take(&mut *recorder.seen.lock().unwrap()),
            [(source.id, new.id, options, parties)]
        );
    }

    *recorder.refuse.lock().unwrap() = true;
    let writes = w.f.log().await.len();
    let (total, counter) = (w.total().await, w.counter().await);
    let refused = matters
        .duplicate(source.id, w.input(&source, json!({})))
        .await;
    assert_eq!(refused.unwrap_err(), CoreError::Internal);
    assert_eq!(w.f.log().await.len(), writes);
    assert_eq!((w.total().await, w.counter().await), (total, counter));
    assert!(MATTER_DUPLICATED_HOOKS.is_empty(), "test the new hook too");
}

// --- audit and privacy --------------------------------------------------------------------------------------------

#[tokio::test]
async fn the_changes_carry_the_source_of_their_actor() {
    let w = World::new().await;
    let source = w.matter(json!({})).await;
    let role = w.role("Témoin").await;
    w.add(source.id, json!({ "free_name": "X", "role_id": role }))
        .await;
    let mcp = MatterService::new(w.f.ctx.with_actor(Actor::mcp()));
    mcp.duplicate(source.id, w.input(&source, json!({})))
        .await
        .unwrap();
    assert_eq!(w.f.sources("matter").await, ["create app", "create mcp"]);
    assert_eq!(
        w.f.sources("matter_party").await,
        ["create app", "create mcp"]
    );
}

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let w = World::new().await;
    let source = w.matter(json!({})).await;
    let input = w.input(&source, json!({ "title": "SECRET" }));
    let mut shown = format!("{input:?}");
    assert!(shown.contains(&w.client.id.to_string()));
    let long = json!({ "title": "SECRET".repeat(50) });
    for fields in [long, json!({ "practice_area_id": "SECRET" })] {
        let error = w.duplicate(&source, fields).await.unwrap_err();
        shown += &format!(" {error} {error:?}");
    }
    assert!(!shown.contains("SECRET"), "{shown}");
}
