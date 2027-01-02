//! `MatterService` on a temporary database (#70): the rules of `api-contract.md`, the reference, `closed_at`, the archive
//! with its hooks and the cascade from the client, the list and the audit rows.

mod common;

use std::sync::{Arc, Mutex};

use common::contacts::{
    Fixture, NO_CLIENT, NO_VALUE, STALE, conflict, invalid, mention_doc, text_doc, with,
};
use common::{T0, second_process};
use harvey_core::contacts::{
    Client, ClientArchiveOptions, ClientStage, ContactKind, ContactService,
};
use harvey_core::matters::{
    ArchiveHooks, HookFuture, MATTER_ARCHIVED_HOOKS, Matter, MatterArchivedHook, MatterCreate,
    MatterListFilter, MatterMentionSource, MatterPatch, MatterService,
};
use harvey_core::numbering::{
    NumberingReset, NumberingScope, NumberingService, NumberingTarget, NumberingUpdate, PRESETS,
};
use harvey_core::reference::{RefList, RefPatch, RefSemantic};
use harvey_core::richtext::{
    DELETED_MENTION_LABEL, MentionEntity, MentionRegistry, MentionResolver, MentionTarget,
    Resolution,
};
use harvey_core::{Actor, CoreError, Id, UtcInstant, WriteTx};
use serde_json::{Value, json};

const NO_MATTER: CoreError = CoreError::NotFound { entity: "matter" };
const TAKEN: CoreError = conflict("matter.reference_taken");
const CASCADE: ClientArchiveOptions = ClientArchiveOptions {
    archive_open_matters: true,
};

fn instant(text: &str) -> UtcInstant {
    text.parse().unwrap()
}

impl Fixture {
    fn matters(&self) -> MatterService {
        MatterService::new(self.ctx.clone())
    }

    async fn status(&self, label: &str) -> Id {
        self.value(RefList::MatterStatus, label).await.id
    }

    async fn area(&self, label: &str) -> Id {
        self.value(RefList::PracticeArea, label).await.id
    }

    /// A new person, as a client with `fields`.
    async fn client(&self, first_name: &str, last_name: &str, fields: Value) -> Client {
        let base = json!({
            "stage": "client", "new_person": { "first_name": first_name, "last_name": last_name },
        });
        let input = serde_json::from_value(with(base, fields)).unwrap();
        self.svc.client_create(input).await.unwrap()
    }

    async fn dupont(&self) -> Client {
        self.client("Jeanne", "Dupont", json!({})).await
    }

    async fn create(&self, client: &Client, fields: Value) -> Result<Matter, CoreError> {
        let base = json!({ "client_id": client.id, "title": "Divorce" });
        let input: MatterCreate = serde_json::from_value(with(base, fields)).unwrap();
        self.matters().create(input).await
    }

    async fn update(&self, matter: &Matter, fields: Value) -> Result<Matter, CoreError> {
        let patch: MatterPatch = serde_json::from_value(fields).unwrap();
        self.matters()
            .update(matter.id, &patch, matter.updated_at)
            .await
    }

    async fn scheme(&self, pattern: &str, reset: NumberingReset, scope: NumberingScope) {
        let input = NumberingUpdate {
            target: NumberingTarget::Matter,
            pattern: pattern.into(),
            reset,
            scope,
        };
        let numbering = NumberingService::new(self.ctx.clone());
        numbering.update(&input).await.unwrap();
    }

    async fn counter(&self) -> u32 {
        let numbering = NumberingService::new(self.ctx.clone());
        let state = numbering.get(NumberingTarget::Matter).await.unwrap();
        state.next_value
    }

    /// The references of the page of `filter`, in its order.
    async fn found(&self, filter: Value) -> Vec<String> {
        let filter: MatterListFilter = serde_json::from_value(filter).unwrap();
        let page = self.matters().list(&filter).await.unwrap();
        page.rows.into_iter().map(|r| r.reference).collect()
    }

    async fn is_archived(&self, matter: &Matter) -> bool {
        let matter = self.matters().get(matter.id, false).await.unwrap();
        matter.archived_at.is_some()
    }
}

// --- creation -----------------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_new_matter_has_the_defaults() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let matter = f.create(&client, json!({ "title": "  Divorce " })).await;
    let matter = matter.unwrap();
    assert_eq!(matter.title, "Divorce");
    assert_eq!(matter.reference, "2026-0001");
    assert_eq!(
        (matter.client.id, matter.client.stage, matter.client.kind),
        (client.id, ClientStage::Client, ContactKind::Person)
    );
    assert_eq!(matter.client.display_name, "Jeanne Dupont");
    assert_eq!(matter.client.archived_at, None);
    assert_eq!(matter.status.label, "Ouvert");
    assert_eq!(matter.status.semantic, Some(RefSemantic::Open));
    assert_eq!(matter.practice_area, None);
    assert_eq!(matter.opened_date, f.ctx.clock().today());
    assert_eq!((matter.closed_at, matter.archived_at), (None, None));
    assert_eq!(matter.summary, None);
    assert!(!matter.mcp_excluded);
    assert_eq!((matter.created_at, matter.updated_at), (T0, T0));
    assert!(f.matters().get(matter.id, false).await.unwrap() == matter);

    let log = f.log().await;
    let last = log.last().unwrap();
    assert_eq!(last.what, "matter create");
    assert_eq!(last.id, matter.id.to_string());
    assert!(last.before.is_none());
    let after = last.after.as_ref().unwrap();
    assert_eq!(after["reference"], "2026-0001");
    assert_eq!(after["search_title"], "divorce\n2026-0001");
    // Every column but `summary_text`, which the app does not log.
    assert_eq!(after.as_object().unwrap().len(), 16);
}

#[tokio::test]
async fn a_new_matter_takes_what_it_is_given() {
    let f = Fixture::seeded().await;
    let prospect = f
        .client("Paul", "Martin", json!({ "stage": "prospect" }))
        .await;
    let (status, area) = (f.status("En appel").await, f.area("Droit pénal").await);
    let matter = f
        .create(
            &prospect,
            json!({
                "status_id": status, "practice_area_id": area, "opened_date": "2020-02-29",
                "reference": " Dossier 12 ", "summary": text_doc("Résumé"),
            }),
        )
        .await
        .unwrap();
    assert_eq!(matter.client.stage, ClientStage::Prospect);
    assert_eq!(matter.status.id, status);
    let tag = matter.practice_area.as_ref().unwrap();
    assert_eq!((tag.id, tag.code.as_deref()), (area, Some("PEN")));
    assert_eq!(matter.opened_date.to_string(), "2020-02-29");
    assert_eq!(matter.reference, "Dossier 12");
    assert!(matter.summary.is_some());
    assert_eq!(f.counter().await, 1, "a reference by hand moves nothing");

    // Blank is left out.
    let blank = json!({ "reference": " ", "opened_date": "", "practice_area_id": "" });
    let matter = f.create(&prospect, blank).await.unwrap();
    assert_eq!(matter.reference, "2026-0001");
    assert_eq!(matter.opened_date, f.ctx.clock().today());
}

#[tokio::test]
async fn the_reference_and_the_opening_follow_the_local_date() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    f.scheme(
        "{YYYY}{MM}-{SEQ:2}",
        NumberingReset::Monthly,
        NumberingScope::Global,
    )
    .await;
    for (now, date, reference) in [
        ("2026-03-29T00:59:59.000Z", "2026-03-29", "202603-01"),
        ("2026-03-29T01:00:00.000Z", "2026-03-29", "202603-02"),
        ("2026-06-30T21:59:59.999Z", "2026-06-30", "202606-01"),
        ("2026-06-30T22:00:00.000Z", "2026-07-01", "202607-01"),
        ("2026-10-25T00:59:59.000Z", "2026-10-25", "202610-01"),
        ("2026-10-25T01:00:00.000Z", "2026-10-25", "202610-02"),
        ("2026-12-31T22:59:59.999Z", "2026-12-31", "202612-01"),
        ("2026-12-31T23:30:00.000Z", "2027-01-01", "202701-01"),
    ] {
        f.clock.set(instant(now));
        let matter = f.create(&client, json!({})).await.unwrap();
        assert_eq!(matter.opened_date.to_string(), date, "{now}");
        assert_eq!(matter.reference, reference, "{now}");
    }
    // The year of a reference is that of the creation, not of the opening.
    let matter = f
        .create(&client, json!({ "opened_date": "2019-05-06" }))
        .await;
    assert_eq!(matter.unwrap().reference, "202701-02");
}

#[tokio::test]
async fn each_preset_gives_its_reference() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let area = f.area("Droit de la famille").await;
    let want = ["2026-0001", "26/002", "FAM-2026-001"];
    assert_eq!(PRESETS.len(), want.len());
    for (preset, reference) in PRESETS.iter().zip(want) {
        f.scheme(preset.pattern, preset.reset, preset.scope).await;
        let matters = f.matters();
        let preview = matters.reference_preview(Some(client.id), Some(area)).await;
        assert_eq!(preview.unwrap().reference.as_deref(), Some(reference));
        let matter = f
            .create(&client, json!({ "practice_area_id": area }))
            .await
            .unwrap();
        assert_eq!(matter.reference, reference);
    }
}

#[tokio::test]
async fn a_missing_code_refuses_the_creation_and_loses_no_number() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let coded = f
        .client("Paul", "Martin", json!({ "short_code": "MAR" }))
        .await;
    let bare = f.add_value(RefList::PracticeArea, "Sans code", None).await;
    let area = f.area("Droit de la famille").await;
    f.scheme(
        "{AREA}-{CLIENT}-{SEQ:2}",
        NumberingReset::Never,
        NumberingScope::Global,
    )
    .await;
    let writes = f.log().await.len();
    let (area_key, client_key) = (
        "numbering.area_code_missing",
        "numbering.client_short_code_missing",
    );
    let no_area = invalid("practice_area_id", area_key);
    let no_code = invalid("client.short_code", client_key);
    for (client, fields, want) in [
        (&coded, json!({}), no_area),
        (&coded, json!({ "practice_area_id": bare }), no_area),
        (&client, json!({ "practice_area_id": area }), no_code),
    ] {
        assert_eq!(f.create(client, fields).await.unwrap_err(), want);
    }
    assert_eq!(f.log().await.len(), writes);
    assert_eq!(f.counter().await, 1);

    // The preview says all of it at once.
    let keys = async |client: Option<Id>, area: Option<Id>| {
        let preview = f.matters().reference_preview(client, area).await.unwrap();
        assert_eq!(preview.reference.is_none(), !preview.errors.is_empty());
        preview
            .errors
            .into_iter()
            .map(|e| e.key)
            .collect::<Vec<_>>()
    };
    assert_eq!(keys(None, None).await, [area_key, client_key]);
    assert_eq!(keys(Some(client.id), Some(area)).await, [client_key]);
    assert!(keys(Some(coded.id), Some(area)).await.is_empty());
    for (client, area, want) in [
        (Some(Id::new()), None, NO_CLIENT),
        (None, Some(Id::new()), NO_VALUE),
        (
            None,
            Some(f.status("Clos").await),
            invalid("practice_area_id", "ref.wrong_list"),
        ),
    ] {
        let preview = f.matters().reference_preview(client, area).await;
        assert_eq!(preview.unwrap_err(), want);
    }
    assert_eq!(f.log().await.len(), writes);

    // A reference by hand needs no code.
    f.create(&client, json!({ "reference": "X" }))
        .await
        .unwrap();
    let matter = f.create(&coded, json!({ "practice_area_id": area })).await;
    assert_eq!(matter.unwrap().reference, "FAM-MAR-01");
}

#[tokio::test]
async fn a_reference_set_by_hand_is_unique_and_skipped() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    f.create(&client, json!({ "reference": "2026-0001" }))
        .await
        .unwrap();
    let preview = f.matters().reference_preview(None, None).await.unwrap();
    assert_eq!(preview.reference.as_deref(), Some("2026-0002"));
    let second = f.create(&client, json!({})).await.unwrap();
    assert_eq!(second.reference, "2026-0002");

    let second = f.update(&second, json!({ "reference": "2026-0003" })).await;
    let second = second.unwrap();
    let third = f.create(&client, json!({})).await.unwrap();
    assert_eq!(third.reference, "2026-0004");

    // Archived matters count; case does too.
    f.matters().archive(second.id).await.unwrap();
    let writes = f.log().await.len();
    let taken = json!({ "reference": " 2026-0003 " });
    assert_eq!(f.create(&client, taken.clone()).await.unwrap_err(), TAKEN);
    assert_eq!(f.update(&third, taken).await.unwrap_err(), TAKEN);
    assert_eq!(f.log().await.len(), writes);
    for reference in ["abc", "ABC"] {
        let input = json!({ "reference": reference });
        f.create(&client, input).await.unwrap();
    }
}

#[tokio::test]
async fn a_new_matter_is_open_whatever_the_default() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let (waiting, closed) = (f.status("En attente").await, f.status("Clos").await);
    f.make_default(waiting).await;
    let matter = f.create(&client, json!({})).await.unwrap();
    assert_eq!(matter.status.id, waiting, "the default when it is open");
    f.make_default(closed).await;
    let matter = f.create(&client, json!({})).await.unwrap();
    assert_eq!(matter.status.label, "Ouvert");
    assert_eq!(matter.closed_at, None);
    // Asked for.
    let matter = f.create(&client, json!({ "status_id": closed })).await;
    assert_eq!(matter.unwrap().closed_at, Some(T0));
}

#[tokio::test]
async fn the_client_must_be_live() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    f.archive_client(client.id).await.unwrap();
    let writes = f.log().await.len();
    // Said before the title.
    let refused = f.create(&client, json!({ "title": "" })).await;
    let want = invalid("client_id", "matter.client_archived");
    assert_eq!(refused.unwrap_err(), want);
    let unknown = f.create(&client, json!({ "client_id": Id::new() })).await;
    assert_eq!(unknown.unwrap_err(), NO_CLIENT);
    assert_eq!(f.log().await.len(), writes);
}

/// Two processes on one file (the app and `harvey-mcp`).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_connections_create_without_a_duplicate_or_a_gap() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await.id;
    let other = second_process(&f.ctx, &f.clock).await;
    let tasks: Vec<_> = [f.ctx.clone(), other]
        .into_iter()
        .map(|ctx| {
            tokio::spawn(async move {
                let matters = MatterService::new(ctx);
                let mut got = Vec::new();
                for _ in 0..25 {
                    let input = json!({ "client_id": client, "title": "T" });
                    let input = serde_json::from_value(input).unwrap();
                    got.push(matters.create(input).await.unwrap().reference);
                }
                got
            })
        })
        .collect();
    let mut all = Vec::new();
    for task in tasks {
        all.extend(task.await.unwrap());
    }
    all.sort();
    let want: Vec<String> = (1..=50).map(|n| format!("2026-{n:04}")).collect();
    assert_eq!(all, want);
}

// --- fields -------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn refused_fields() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let other = f.client("Paul", "Martin", json!({})).await;
    let matter = f.create(&client, json!({})).await.unwrap();
    let (status, area) = (f.status("Ouvert").await, f.area("Droit pénal").await);
    let inactive = f.add_value(RefList::PracticeArea, "Ancien", None).await;
    f.refs().deactivate(inactive, false).await.unwrap();
    let writes = f.log().await.len();
    let long = "é".repeat(201);
    let bad_date = invalid("opened_date", "matter.opened_date_invalid");
    let bad_doc = invalid("summary", "rich_text.invalid_json");
    // In the order of the rules: each patch also breaks the ones after it.
    let cases = [
        (
            json!({ "client_id": other.id }),
            invalid("client_id", "matter.client_immutable"),
        ),
        (
            json!({ "title": " " }),
            invalid("title", "matter.title_required"),
        ),
        (
            json!({ "title": long }),
            invalid("title", "matter.too_long"),
        ),
        (
            json!({ "reference": " " }),
            invalid("reference", "matter.reference_required"),
        ),
        (
            json!({ "reference": long }),
            invalid("reference", "matter.too_long"),
        ),
        (json!({ "opened_date": "" }), bad_date),
        (json!({ "opened_date": "2026-02-30" }), bad_date),
        (json!({ "status_id": Id::new() }), NO_VALUE),
        (json!({ "practice_area_id": "x" }), NO_VALUE),
        (
            json!({ "status_id": area, "practice_area_id": status }),
            invalid("status_id", "ref.wrong_list"),
        ),
        (
            json!({ "practice_area_id": status }),
            invalid("practice_area_id", "ref.wrong_list"),
        ),
        (
            json!({ "practice_area_id": inactive }),
            invalid("practice_area_id", "ref.inactive"),
        ),
        (json!({ "summary": {} }), bad_doc),
    ];
    for (i, (fields, want)) in cases.iter().enumerate() {
        let got = f.update(&matter, fields.clone()).await.unwrap_err();
        assert_eq!(got, *want, "{fields}");
        // With a later failure as well, the first one is said.
        let (later, _) = &cases[cases.len() - 1];
        if i + 1 < cases.len() {
            let both = with(later.clone(), fields.clone());
            let got = f.update(&matter, both).await.unwrap_err();
            assert_eq!(got, *want, "{fields}");
        }
        // A creation has the same rules, but for its client and what it may leave blank.
        let for_updates = [
            json!({ "client_id": other.id }),
            json!({ "reference": " " }),
            json!({ "opened_date": "" }),
        ];
        if !for_updates.contains(fields) {
            let got = f.create(&client, fields.clone()).await.unwrap_err();
            assert_eq!(got, *want, "{fields}");
        }
    }
    assert_eq!(f.log().await.len(), writes);
    assert!(f.matters().get(matter.id, false).await.unwrap() == matter);

    // 200 characters, not bytes.
    let text = "é".repeat(200);
    let fields = json!({ "title": text, "reference": text, "client_id": client.id });
    assert_eq!(f.update(&matter, fields).await.unwrap().title, text);
}

#[tokio::test]
async fn an_update_changes_each_field_and_writes_once() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let mut matter = f.create(&client, json!({})).await.unwrap();
    let area = f.area("Droit pénal").await;
    for (fields, columns) in [
        (
            json!({ "title": " Séparation " }),
            &["search_title", "title"][..],
        ),
        (
            json!({ "reference": " R-9 " }),
            &["reference", "search_title"],
        ),
        (json!({ "opened_date": "2024-01-02" }), &["opened_date"]),
        (json!({ "practice_area_id": area }), &["practice_area_id"]),
        (
            json!({ "status_id": f.status("En appel").await }),
            &["status_id"],
        ),
        (json!({ "summary": text_doc("Résumé") }), &["summary_json"]),
        // Nothing else follows the area.
        (json!({ "practice_area_id": "" }), &["practice_area_id"]),
        (json!({ "summary": [] }), &["summary_json"]),
    ] {
        let writes = f.log().await.len();
        let next = f.update(&matter, fields.clone()).await.unwrap();
        assert!(next.updated_at > matter.updated_at);
        assert_eq!(f.update(&matter, fields.clone()).await.unwrap_err(), STALE);
        // The same patch again writes nothing. A document goes back as it was read: a block sent without an id gets a new
        // one each time.
        let mut again = fields.clone();
        if let (Some(sent), Some(stored)) = (again.get_mut("summary"), &next.summary) {
            *sent = json!(stored);
        }
        assert!(f.update(&next, again).await.unwrap() == next, "{fields}");
        let log = f.log().await;
        assert_eq!(log.len(), writes + 1, "{fields}");
        let last = log.last().unwrap();
        assert_eq!(last.what, "matter update");
        let (before, after) = (last.before.as_ref(), last.after.as_ref().unwrap());
        let mut changed: Vec<&str> = after
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .filter(|key| !matches!(*key, "id" | "updated_at"))
            .collect();
        changed.sort_unstable();
        assert_eq!(changed, columns, "{fields}");
        assert!(before.is_some());
        assert!(f.matters().get(matter.id, false).await.unwrap() == next);
        matter = next;
    }
    assert_eq!(
        (matter.title.as_str(), matter.reference.as_str()),
        ("Séparation", "R-9")
    );
    assert_eq!(matter.opened_date.to_string(), "2024-01-02");
    assert_eq!((&matter.practice_area, &matter.summary), (&None, &None));

    // The app logs that the summary changed, not its text.
    for log in f.log().await {
        let shown = format!("{:?} {:?}", log.before, log.after);
        assert!(!shown.contains("Résumé"), "{shown}");
    }
    let patch = MatterPatch::default();
    let unknown = f.matters().update(Id::new(), &patch, T0).await;
    assert_eq!(unknown.unwrap_err(), NO_MATTER);
    assert_eq!(
        f.matters().get(Id::new(), false).await.unwrap_err(),
        NO_MATTER
    );
}

#[tokio::test]
async fn a_deactivated_value_stays_but_cannot_be_chosen() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let (status, area) = (f.status("En appel").await, f.area("Droit pénal").await);
    let fields = json!({ "status_id": status, "practice_area_id": area });
    let holder = f.create(&client, fields.clone()).await.unwrap();
    let other = f.create(&client, json!({})).await.unwrap();
    for id in [status, area] {
        f.refs().deactivate(id, false).await.unwrap();
    }
    let holder = f
        .update(&holder, with(fields.clone(), json!({ "title": "T" })))
        .await
        .unwrap();
    assert!(!holder.status.active && !holder.practice_area.as_ref().unwrap().active);
    for (fields, field) in [
        (fields.clone(), "status_id"),
        (json!({ "practice_area_id": area }), "practice_area_id"),
    ] {
        let want = invalid(field, "ref.inactive");
        assert_eq!(f.update(&other, fields.clone()).await.unwrap_err(), want);
        assert_eq!(f.create(&client, fields).await.unwrap_err(), want);
    }
}

// --- status -------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn closed_at_follows_the_semantics() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let (open, closed) = (f.status("Ouvert").await, f.status("Clos").await);
    let appeal = f.status("En appel").await;
    let settled = f
        .add_value(RefList::MatterStatus, "Transigé", Some(RefSemantic::Closed))
        .await;
    // Labels say the opposite, and the default is a closed value.
    for (id, label) in [(closed, "Tmp"), (open, "Clos"), (closed, "Ouvert")] {
        let patch = RefPatch {
            label: Some(label.into()),
            ..RefPatch::default()
        };
        f.refs().update(id, &patch).await.unwrap();
    }
    f.make_default(closed).await;

    let start = instant("2026-07-01T08:00:00.000Z");
    let later = instant("2026-07-02T08:00:00.000Z");
    let statuses = [
        (open, false),
        (appeal, false),
        (closed, true),
        (settled, true),
    ];
    for (from, was_closed) in statuses {
        for (to, is_closed) in statuses {
            f.clock.set(start);
            let matter = f.create(&client, json!({ "status_id": from })).await;
            let matter = matter.unwrap();
            assert_eq!(matter.closed_at, was_closed.then_some(start));
            f.clock.set(later);
            let matter = f
                .update(&matter, json!({ "status_id": to, "title": "T" }))
                .await
                .unwrap();
            let want = match (was_closed, is_closed) {
                (_, false) => None,
                (false, true) => Some(later),
                (true, true) => Some(start),
            };
            assert_eq!(matter.closed_at, want, "{was_closed} to {is_closed}");
        }
    }
}

// --- archive ------------------------------------------------------------------------------------------------------

/// A hook that notes its calls in the transaction it is given, as a real one would, and can refuse one.
#[derive(Debug, Default)]
struct Recorder {
    seen: Mutex<Vec<Id>>,
    refused: Mutex<Option<Id>>,
}

impl MatterArchivedHook for Recorder {
    fn on_archived<'a>(&'a self, tx: &'a mut WriteTx<'_>, matter_id: Id) -> HookFuture<'a> {
        Box::pin(async move {
            // The row and its `change_log` row are there already.
            let written: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM matter AS m INNER JOIN change_log AS l ON l.entity_id = m.id \
                 WHERE m.id = ? AND m.archived_at IS NOT NULL AND l.action = 'archive'",
            )
            .bind(matter_id)
            .fetch_one(tx.conn())
            .await?;
            assert!(written > 0);
            self.seen.lock().unwrap().push(matter_id);
            if *self.refused.lock().unwrap() == Some(matter_id) {
                return Err(CoreError::Internal);
            }
            Ok(())
        })
    }
}

impl Recorder {
    /// A recorder and the registry that holds it, kept for the whole run: a registry is `'static`.
    fn registered() -> (&'static Self, ArchiveHooks) {
        let recorder: &'static Self = Box::leak(Box::default());
        (
            recorder,
            Box::leak(Box::new([recorder as &dyn MatterArchivedHook])),
        )
    }

    /// The matters seen since the last call.
    fn take(&self) -> Vec<Id> {
        std::mem::take(&mut self.seen.lock().unwrap())
    }
}

#[tokio::test]
async fn archive_runs_the_hooks_and_restore_does_not() {
    let f = Fixture::seeded().await;
    let (recorder, hooks) = Recorder::registered();
    let matters = MatterService::with_archive_hooks(f.ctx.clone(), hooks);
    let client = f.dupont().await;
    let matter = f.create(&client, json!({})).await.unwrap();
    let skip = f.log().await.len();

    *recorder.refused.lock().unwrap() = Some(matter.id);
    let refused = matters.archive(matter.id).await;
    assert_eq!(refused.unwrap_err(), CoreError::Internal);
    assert!(matters.get(matter.id, false).await.unwrap() == matter);
    assert_eq!(f.log().await.len(), skip, "rolled back");
    *recorder.refused.lock().unwrap() = None;
    recorder.take();

    let archived = matters.archive(matter.id).await.unwrap();
    assert_eq!(archived.archived_at, Some(T0));
    assert!(archived.updated_at > matter.updated_at);
    assert_eq!(recorder.take(), [matter.id]);
    assert!(matters.archive(matter.id).await.unwrap() == archived);
    assert!(recorder.take().is_empty(), "archived already");

    // An archived matter can be edited, and restored while its client is archived.
    let edited = f.update(&archived, json!({ "title": "T" })).await.unwrap();
    assert!(edited.archived_at.is_some());
    f.archive_client(client.id).await.unwrap();
    let restored = matters.restore(matter.id).await.unwrap();
    assert_eq!(restored.archived_at, None);
    assert!(restored.client.archived_at.is_some());
    assert!(matters.restore(matter.id).await.unwrap() == restored);
    assert!(recorder.take().is_empty());
    assert_eq!(
        f.logged(skip).await,
        [
            "matter archive",
            "matter update",
            "client archive",
            "matter restore"
        ]
    );
    for done in [
        matters.archive(Id::new()).await,
        matters.restore(Id::new()).await,
    ] {
        assert_eq!(done.unwrap_err(), NO_MATTER);
    }
    // `quick_matters.rs` tests the one of the pins and the recent matters.
    assert_eq!(MATTER_ARCHIVED_HOOKS.len(), 1, "test the new hook too");
}

#[tokio::test]
async fn a_client_archives_its_open_matters_when_asked() {
    let f = Fixture::seeded().await;
    let (recorder, hooks) = Recorder::registered();
    let contacts = ContactService::with_archive_hooks(f.ctx.clone(), hooks);
    let (client, other) = (
        f.dupont().await,
        f.client("Paul", "Martin", json!({})).await,
    );
    let first = f.create(&client, json!({})).await.unwrap();
    let appeal = json!({ "status_id": f.status("En appel").await });
    let second = f.create(&client, appeal).await.unwrap();
    let clos = json!({ "status_id": f.status("Clos").await });
    let closed = f.create(&client, clos).await.unwrap();
    let gone = f.create(&client, json!({})).await.unwrap();
    let gone = f.matters().archive(gone.id).await.unwrap();
    let foreign = f.create(&other, json!({})).await.unwrap();
    let skip = f.log().await.len();

    // The « (n) » of the dialog.
    let filter = json!({ "client_id": client.id, "semantics": ["open"], "limit": 1 });
    let page = f
        .matters()
        .list(&serde_json::from_value(filter).unwrap())
        .await;
    assert_eq!(page.unwrap().total, 2);

    // A hook that fails on the second matter rolls back the first one and the client.
    *recorder.refused.lock().unwrap() = Some(second.id);
    let refused = contacts.client_archive(client.id, CASCADE).await;
    assert_eq!(refused.unwrap_err(), CoreError::Internal);
    assert_eq!(recorder.take(), [first.id, second.id]);
    assert!(f.svc.client_get(client.id).await.unwrap() == client);
    assert!(!f.is_archived(&first).await);
    assert_eq!(f.log().await.len(), skip);
    *recorder.refused.lock().unwrap() = None;

    let archived = contacts.client_archive(client.id, CASCADE).await.unwrap();
    assert!(archived.client.archived_at.is_some());
    assert_eq!(archived.matter_ids, [first.id, second.id]);
    assert_eq!(recorder.take(), [first.id, second.id]);
    assert!(f.is_archived(&first).await && f.is_archived(&second).await);
    for untouched in [&closed, &gone, &foreign] {
        let now = f.matters().get(untouched.id, false).await.unwrap();
        assert_eq!(now.updated_at, untouched.updated_at);
        assert_eq!(now.archived_at, untouched.archived_at);
    }
    assert_eq!(
        f.logged(skip).await,
        ["client archive", "matter archive", "matter archive"]
    );

    // Again: nothing left to do. Then the matters stay archived when the client is restored.
    let again = contacts.client_archive(client.id, CASCADE).await.unwrap();
    assert_eq!(again.client, archived.client);
    assert!(again.matter_ids.is_empty());
    contacts.client_restore(client.id, &[]).await.unwrap();
    assert!(f.is_archived(&first).await);
    assert!(recorder.take().is_empty());
}

#[tokio::test]
async fn the_cascade_of_an_archived_client_archives_what_is_left() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let matter = f.create(&client, json!({})).await.unwrap();
    let skip = f.log().await.len();
    let plain = ClientArchiveOptions::default();
    assert!(!plain.archive_open_matters);
    let archived = f.svc.client_archive(client.id, plain).await.unwrap();
    assert!(archived.matter_ids.is_empty());
    assert!(!f.is_archived(&matter).await, "not asked");
    assert_eq!(f.logged(skip).await, ["client archive"]);

    // The client itself is not written again.
    let again = f.svc.client_archive(client.id, CASCADE).await.unwrap();
    assert_eq!(again.client, archived.client);
    assert_eq!(again.matter_ids, [matter.id]);
    assert!(f.is_archived(&matter).await);
    assert_eq!(f.logged(skip).await, ["client archive", "matter archive"]);
    let unknown = f.svc.client_archive(Id::new(), CASCADE).await;
    assert_eq!(unknown.unwrap_err(), NO_CLIENT);
}

/// A client archived with its two open matters, and another client's archived matter.
async fn archived_with_matters(f: &Fixture) -> (Client, [Matter; 2], Matter) {
    let client = f.dupont().await;
    let other = f.client("Paul", "Martin", json!({})).await;
    let first = f.create(&client, json!({})).await.unwrap();
    let second = f.create(&client, json!({})).await.unwrap();
    let foreign = f.create(&other, json!({})).await.unwrap();
    let foreign = f.matters().archive(foreign.id).await.unwrap();
    let archived = f.svc.client_archive(client.id, CASCADE).await.unwrap();
    assert_eq!(archived.matter_ids, [first.id, second.id]);
    (archived.client, [first, second], foreign)
}

#[tokio::test]
async fn a_client_restore_takes_the_given_matters() {
    let f = Fixture::seeded().await;
    let (client, [first, second], _) = archived_with_matters(&f).await;
    let skip = f.log().await.len();

    let ids = [first.id, first.id];
    let restored = f.svc.client_restore(client.id, &ids).await.unwrap();
    assert_eq!(restored.archived_at, None);
    assert!(!f.is_archived(&first).await);
    assert!(f.is_archived(&second).await, "not given");
    assert_eq!(f.logged(skip).await, ["client restore", "matter restore"]);

    // A live client and a live matter are not written; the archived matter still is.
    let ids = [first.id, second.id];
    let again = f.svc.client_restore(client.id, &ids).await.unwrap();
    assert_eq!(again, restored);
    assert!(!f.is_archived(&second).await);
    let all = ["client restore", "matter restore", "matter restore"];
    assert_eq!(f.logged(skip).await, all);
    assert_eq!(f.log().await.last().unwrap().id, second.id.to_string());

    assert_eq!(
        f.svc.client_restore(client.id, &ids).await.unwrap(),
        restored
    );
    assert_eq!(f.logged(skip).await, all);
}

#[tokio::test]
async fn a_refused_client_restore_writes_nothing() {
    let f = Fixture::seeded().await;
    let (client, [first, second], foreign) = archived_with_matters(&f).await;
    let skip = f.log().await.len();

    for wrong in [Id::new(), foreign.id] {
        let ids = [first.id, wrong];
        let refused = f.svc.client_restore(client.id, &ids).await;
        assert_eq!(refused.unwrap_err(), NO_MATTER);
    }
    let unknown = f.svc.client_restore(Id::new(), &[first.id]).await;
    assert_eq!(unknown.unwrap_err(), NO_CLIENT);

    // A write that fails on the second matter rolls back the client and the first one.
    let trigger = format!(
        "CREATE TRIGGER refuse BEFORE UPDATE ON matter WHEN old.id = '{}' \
         BEGIN SELECT RAISE(ABORT, 'refused'); END",
        second.id
    );
    f.exec(trigger.leak(), &[]).await;
    let ids = [first.id, second.id];
    assert!(f.svc.client_restore(client.id, &ids).await.is_err());

    assert!(f.svc.client_get(client.id).await.unwrap() == client);
    assert!(f.is_archived(&first).await);
    assert!(f.is_archived(&second).await);
    assert!(f.is_archived(&foreign).await);
    assert_eq!(f.log().await.len(), skip);
}

// --- list ---------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn list_filters_sorts_and_pages() {
    let f = Fixture::seeded().await;
    let zola = f.client("Émile", "Zola", json!({})).await;
    let company = json!({
        "stage": "prospect", "new_company": { "name": "ACME" },
    });
    let company = serde_json::from_value(company).unwrap();
    let acme = f.svc.client_create(company).await.unwrap();
    let (closed, appeal) = (f.status("Clos").await, f.status("En appel").await);
    let (family, penal) = (
        f.area("Droit de la famille").await,
        f.area("Droit pénal").await,
    );
    for (client, fields) in [
        (
            &zola,
            json!({ "reference": "R1", "title": "Séparation de biens", "status_id": closed,
                    "opened_date": "2026-03-01" }),
        ),
        (
            &acme,
            json!({ "reference": "R2", "title": "Divorce Martin", "practice_area_id": family,
                    "opened_date": "2026-01-01" }),
        ),
        (
            &zola,
            json!({ "reference": "R3", "title": "divorce", "practice_area_id": penal,
                    "status_id": appeal, "opened_date": "2026-02-01" }),
        ),
    ] {
        f.create(client, fields).await.unwrap();
    }
    let gone = f.create(&acme, json!({ "reference": "R4" })).await.unwrap();
    f.matters().archive(gone.id).await.unwrap();

    for (filter, want) in [
        (json!({}), &["R1", "R2", "R3"][..]),
        (json!({ "archived": "include" }), &["R1", "R2", "R3", "R4"]),
        (json!({ "archived": "only" }), &["R4"]),
        (json!({ "client_id": zola.id }), &["R1", "R3"]),
        (json!({ "query": " SEPARATION  biens" }), &["R1"]),
        (json!({ "query": "r3 divorce" }), &["R3"]),
        (json!({ "query": "2" }), &["R2"]),
        (json!({ "query": "zola" }), &[]),
        (json!({ "status_ids": [closed, appeal] }), &["R1", "R3"]),
        (json!({ "semantics": ["open"] }), &["R2", "R3"]),
        (
            json!({ "practice_area_ids": [family, penal] }),
            &["R2", "R3"],
        ),
        (
            json!({ "client_id": zola.id, "semantics": ["open"] }),
            &["R3"],
        ),
        (json!({ "sort": "title" }), &["R3", "R2", "R1"]),
        (json!({ "sort": "opened_date" }), &["R2", "R3", "R1"]),
        (json!({ "sort": "client" }), &["R2", "R3", "R1"]),
        (json!({ "sort": "status" }), &["R2", "R3", "R1"]),
        (
            json!({ "sort": "reference", "direction": "desc" }),
            &["R3", "R2", "R1"],
        ),
        (
            json!({ "sort": "client", "direction": "desc" }),
            &["R1", "R3", "R2"],
        ),
        (json!({ "offset": 1, "limit": 1 }), &["R2"]),
    ] {
        assert_eq!(f.found(filter.clone()).await, want, "{filter}");
    }

    let filter = MatterListFilter {
        limit: 2,
        ..MatterListFilter::default()
    };
    let page = f.matters().list(&filter).await.unwrap();
    assert_eq!((page.rows.len(), page.total), (2, 3));
    let (first, second) = (&page.rows[0], &page.rows[1]);
    assert_eq!(first.client.id, zola.id);
    assert_eq!(first.client.kind, ContactKind::Person);
    assert_eq!(first.client.display_name, "Émile Zola");
    assert_eq!(first.client.list_name, "Zola Émile");
    assert_eq!(first.closed_at, Some(T0));
    assert_eq!(second.client.kind, ContactKind::Company);
    assert_eq!(second.client.list_name, "ACME");
    assert_eq!(second.status.semantic, Some(RefSemantic::Open));
    let area = second.practice_area.as_ref().unwrap();
    assert_eq!((area.id, area.code.as_deref()), (family, Some("FAM")));

    for (filter, want) in [
        (
            json!({ "query": "é".repeat(201) }),
            invalid("query", "matter.too_long"),
        ),
        (
            json!({ "limit": 0 }),
            invalid("limit", "matter.limit_invalid"),
        ),
        (
            json!({ "limit": 501 }),
            invalid("limit", "matter.limit_invalid"),
        ),
    ] {
        let filter = serde_json::from_value(filter).unwrap();
        assert_eq!(f.matters().list(&filter).await.unwrap_err(), want);
    }
}

// --- mentions and hard deletes ------------------------------------------------------------------------------------

#[tokio::test]
async fn a_mention_shows_the_reference_and_the_title() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let matter = f.create(&client, json!({})).await.unwrap();
    let target = |id| MentionTarget {
        entity: MentionEntity::Matter,
        id,
    };
    let targets = [target(matter.id), target(Id::new())];
    let mut registry = MentionRegistry::default();
    registry.register(Arc::new(MatterMentionSource));
    let matter = f.update(&matter, json!({ "title": "Bail" })).await.unwrap();
    for archived in [false, true] {
        if archived {
            f.matters().archive(matter.id).await.unwrap();
        }
        let resolved = registry.resolve(&f.ctx, &targets).await.unwrap();
        let label = "2026-0001 · Bail".into();
        let present = Resolution::Present { label, archived };
        assert!(resolved == [present, Resolution::Deleted]);
    }
}

#[tokio::test]
async fn hard_deletes_know_the_matters() {
    let f = Fixture::seeded().await;
    let contacts = ContactService::new(f.ctx.clone());
    let client = f.dupont().await;
    let person = json!({ "last_name": "SECRET" });
    let person = serde_json::from_value(person).unwrap();
    let person = contacts.person_create(person).await.unwrap();
    let summary = mention_doc("person", person.id, "SECRET");
    let matter = f.create(&client, json!({ "summary": summary })).await;
    let matter = matter.unwrap();

    let linked = contacts.client_delete(client.id).await;
    assert_eq!(linked.unwrap_err(), conflict("client.has_linked_data"));

    contacts.person_delete(person.id).await.unwrap();
    let redacted = f.matters().get(matter.id, false).await.unwrap();
    let text = serde_json::to_string(&redacted.summary).unwrap();
    assert!(text.contains(DELETED_MENTION_LABEL) && !text.contains("SECRET"));
    assert!(redacted.updated_at > matter.updated_at, "another version");
}

// --- audit and privacy --------------------------------------------------------------------------------------------

#[tokio::test]
async fn changes_carry_the_source_of_their_actor() {
    let f = Fixture::seeded().await;
    let client = f.dupont().await;
    let skip = f.log().await.len();
    let mcp = MatterService::new(f.ctx.with_actor(Actor::mcp()));
    let input = json!({ "client_id": client.id, "title": "T", "summary": text_doc("Corps") });
    let matter = mcp.create(serde_json::from_value(input).unwrap()).await;
    let matter = matter.unwrap();
    f.matters().archive(matter.id).await.unwrap();
    mcp.restore(matter.id).await.unwrap();
    let sources = f.sources("matter").await;
    assert_eq!(sources, ["create mcp", "archive app", "restore mcp"]);
    // An undo of a change made by Claude needs the whole text.
    let log = f.log().await;
    let created = log[skip].after.as_ref().unwrap();
    assert_eq!(created["summary_text"], "Corps");
}

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let f = Fixture::seeded().await;
    let client = f.client("SECRET", "SECRET", json!({})).await;
    let area = f.add_value(RefList::PracticeArea, "SECRET", None).await;
    let fields = json!({
        "client_id": client.id, "title": "SECRET", "reference": "SECRET", "practice_area_id": area,
        "opened_date": "1987-06-05", "summary": text_doc("SECRET"),
    });
    let create: MatterCreate = serde_json::from_value(fields.clone()).unwrap();
    let patch = MatterPatch::from(create.clone());
    let filter = MatterListFilter {
        query: Some("SECRET".into()),
        ..MatterListFilter::default()
    };
    let mut shown = format!("{create:?} {patch:?} {filter:?}");
    let matter = f.matters().create(create).await.unwrap();
    let page = f.matters().list(&filter).await.unwrap();
    assert_eq!(page.total, 1);
    shown += &format!(
        "{matter:?} {page:?} {:?} {:?} {:?} {:?}",
        matter.client, matter.practice_area, matter.summary, page.rows[0].client
    );
    let mut errors = vec![f.create(&client, fields).await.unwrap_err()];
    for bad in [
        json!({ "title": "SECRET".repeat(50) }),
        json!({ "reference": "SECRET".repeat(50) }),
        json!({ "opened_date": "SECRET" }),
        json!({ "practice_area_id": "SECRET" }),
        json!({ "summary": { "SECRET": 1 } }),
    ] {
        errors.push(f.update(&matter, bad).await.unwrap_err());
    }
    for error in errors {
        shown += &format!(" {error} {error:?}");
    }
    for value in ["SECRET", "1987"] {
        assert!(!shown.contains(value), "{value}: {shown}");
    }
    assert!(shown.contains(&matter.id.to_string()));
}
