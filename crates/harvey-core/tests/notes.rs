//! `NoteService` on a temporary database (#77): the rules of `api-contract.md`, `append_body`, the list and its local
//! days, the delete, the last activity of a client and the audit rows.

mod common;

use common::T0;
use common::contacts::{
    Fixture, Log, NO_CLIENT, NO_VALUE, STALE, conflict, invalid, mention_doc, not_found, text_doc,
    with,
};
use harvey_core::contacts::{Client, ClientListFilter, ClientSort, ContactService};
use harvey_core::matters::{Matter, MatterService};
use harvey_core::notes::{Note, NoteCreate, NoteListFilter, NotePage, NotePatch, NoteService};
use harvey_core::reference::RefList;
use harvey_core::richtext::{DELETED_MENTION_LABEL, MAX_JSON_BYTES, RichText};
use harvey_core::settings::SortDirection;
use harvey_core::units::Seconds;
use harvey_core::{Actor, CoreError, Id, UtcInstant};
use serde_json::{Value, json};
use sqlx::Row;

const NO_NOTE: CoreError = not_found("note");
const NO_MATTER: CoreError = not_found("matter");

fn instant(text: &str) -> UtcInstant {
    text.parse().unwrap()
}

fn markdown(text: &str) -> RichText {
    RichText::from_markdown(text).unwrap()
}

/// The plain text of a note's body.
fn text_of(note: &Note) -> String {
    let body = note.body.as_ref().expect("a body");
    body.to_rich_text().unwrap().text().to_owned()
}

/// The columns an `update` row says changed, without the version.
fn changed(log: &Log) -> Vec<String> {
    let after = log.after.as_ref().unwrap().as_object().unwrap();
    let mut columns: Vec<String> = after
        .keys()
        .filter(|key| !matches!(key.as_str(), "id" | "updated_at"))
        .cloned()
        .collect();
    columns.sort_unstable();
    columns
}

impl Fixture {
    fn notes(&self) -> NoteService {
        NoteService::new(self.ctx.clone())
    }

    fn mcp_notes(&self) -> NoteService {
        NoteService::new(self.ctx.with_actor(Actor::mcp()))
    }

    async fn note_type(&self, label: &str) -> Id {
        self.value(RefList::NoteType, label).await.id
    }

    async fn client(&self, first_name: &str, last_name: &str) -> Client {
        let input = json!({
            "stage": "client", "new_person": { "first_name": first_name, "last_name": last_name },
        });
        let input = serde_json::from_value(input).unwrap();
        self.svc.client_create(input).await.unwrap()
    }

    async fn matter(&self, client: &Client) -> Matter {
        let input = json!({ "client_id": client.id, "title": "Divorce" });
        let input = serde_json::from_value(input).unwrap();
        MatterService::new(self.ctx.clone())
            .create(input)
            .await
            .unwrap()
    }

    async fn archive_matter(&self, matter: &Matter) {
        let matters = MatterService::new(self.ctx.clone());
        matters.archive(matter.id).await.unwrap();
    }

    async fn create(&self, fields: Value) -> Result<Note, CoreError> {
        let input: NoteCreate = serde_json::from_value(fields).unwrap();
        self.notes().create(input).await
    }

    async fn update(&self, note: &Note, fields: Value) -> Result<Note, CoreError> {
        let patch: NotePatch = serde_json::from_value(fields).unwrap();
        self.notes().update(note.id, &patch, note.updated_at).await
    }

    async fn page(&self, filter: Value) -> NotePage {
        let filter: NoteListFilter = serde_json::from_value(filter).unwrap();
        self.notes().list(&filter).await.unwrap()
    }

    /// The titles of the page of `filter`, in its order.
    async fn titles(&self, filter: Value) -> Vec<String> {
        let page = self.page(filter).await;
        page.rows.into_iter().map(|row| row.title).collect()
    }

    /// The last activity of every client, by last activity descending.
    async fn activity(&self) -> Vec<(Id, Option<String>)> {
        let filter = ClientListFilter {
            sort: ClientSort::LastActivity,
            direction: SortDirection::Desc,
            ..ClientListFilter::default()
        };
        let page = self.svc.client_list(&filter).await.unwrap();
        page.rows
            .into_iter()
            .map(|row| (row.id, row.last_activity.map(|date| date.to_string())))
            .collect()
    }
}

// --- creation -----------------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_new_note_has_the_defaults() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let note = f.create(json!({ "client_id": client.id })).await.unwrap();
    let default = f.note_type("Note").await;
    assert_eq!(
        (note.note_type.id, note.note_type.label.as_str()),
        (default, "Note")
    );
    assert_eq!((&note.note_type.code, note.note_type.active), (&None, true));
    let named = note.client.as_ref().unwrap();
    assert_eq!(
        (named.id, named.display_name.as_str()),
        (client.id, "Jeanne Dupont")
    );
    assert_eq!(note.matter, None);
    assert_eq!(note.occurred_at, T0);
    assert_eq!((note.duration_s, note.title.as_str()), (None, ""));
    assert_eq!(note.body, None);
    assert_eq!((note.created_at, note.updated_at), (T0, T0));
    assert!(f.notes().get(note.id).await.unwrap() == note);

    let log = f.log().await;
    let last = log.last().unwrap();
    assert_eq!(last.what, "note create");
    assert_eq!(last.id, note.id.to_string());
    assert!(last.before.is_none());
    // Every column but `body_text`, which the app does not log.
    let after = last.after.as_ref().unwrap();
    assert_eq!(after.as_object().unwrap().len(), 12);
}

#[tokio::test]
async fn a_new_note_takes_what_it_is_given() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let matter = f.matter(&client).await;
    let call = f.note_type("Appel").await;
    let note = f
        .create(json!({
            "client_id": client.id, "matter_id": matter.id, "type_id": call,
            "occurred_at": "2030-01-02T03:04:05.006Z", "duration_s": 900, "title": "  Appel du client ",
            "body": text_doc("Corps"),
        }))
        .await
        .unwrap();
    assert_eq!(note.note_type.id, call);
    assert_eq!(note.client.as_ref().unwrap().id, client.id);
    let named = note.matter.as_ref().unwrap();
    assert_eq!((named.id, &named.reference), (matter.id, &matter.reference));
    assert_eq!(
        note.occurred_at,
        instant("2030-01-02T03:04:05.006Z"),
        "the future is accepted"
    );
    assert_eq!(note.duration_s, Some(Seconds(900)));
    assert_eq!(note.title, "Appel du client");
    assert_eq!(text_of(&note), "Corps");

    // A note on a matter alone names no client; 0 is no duration, an empty document no body.
    let blank = json!({ "client_id": "", "matter_id": matter.id, "duration_s": 0, "title": " ", "body": [] });
    let note = f.create(blank).await.unwrap();
    assert_eq!((&note.client, note.duration_s), (&None, None));
    assert_eq!((note.title.as_str(), &note.body), ("", &None));

    // Its owners keep their versions.
    let matters = MatterService::new(f.ctx.clone());
    assert!(matters.get(matter.id).await.unwrap() == matter);
    assert_eq!(
        f.svc.client_get(client.id).await.unwrap().updated_at,
        client.updated_at
    );
}

// --- rules --------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn refused_fields_write_nothing() {
    let f = Fixture::seeded().await;
    let (client, other) = (
        f.client("Jeanne", "Dupont").await,
        f.client("Paul", "Martin").await,
    );
    let matter = f.matter(&client).await;
    let inactive = f.add_value(RefList::NoteType, "Ancien", None).await;
    f.refs().deactivate(inactive, false).await.unwrap();
    let area = f.value(RefList::PracticeArea, "Droit pénal").await.id;
    let base = json!({ "client_id": client.id, "matter_id": matter.id });
    let note = f.create(base.clone()).await.unwrap();
    let writes = f.log().await.len();
    let unknown = Id::new();
    for (fields, want) in [
        (
            json!({ "client_id": "", "matter_id": " " }),
            invalid("client_id", "note.owner_required"),
        ),
        (json!({ "client_id": unknown }), NO_CLIENT),
        (json!({ "client_id": "x" }), NO_CLIENT),
        (json!({ "matter_id": unknown }), NO_MATTER),
        (json!({ "matter_id": "x" }), NO_MATTER),
        (
            json!({ "client_id": other.id }),
            invalid("matter_id", "note.matter_client_mismatch"),
        ),
        (
            json!({ "duration_s": -1 }),
            invalid("duration_s", "note.duration_negative"),
        ),
        (
            json!({ "title": "é".repeat(201) }),
            invalid("title", "note.too_long"),
        ),
        (json!({ "type_id": unknown }), NO_VALUE),
        (
            json!({ "type_id": area }),
            invalid("type_id", "ref.wrong_list"),
        ),
        (
            json!({ "type_id": inactive }),
            invalid("type_id", "ref.inactive"),
        ),
        (
            json!({ "body": { "a": 1 } }),
            invalid("body", "rich_text.invalid_json"),
        ),
        // The first failure of the table, in its order.
        (
            json!({ "duration_s": -1, "title": "é".repeat(201), "type_id": area, "body": 1 }),
            invalid("duration_s", "note.duration_negative"),
        ),
        (
            json!({ "title": "é".repeat(201), "type_id": area, "body": 1 }),
            invalid("title", "note.too_long"),
        ),
        (
            json!({ "type_id": area, "body": 1 }),
            invalid("type_id", "ref.wrong_list"),
        ),
    ] {
        let created = f.create(with(base.clone(), fields.clone())).await;
        assert_eq!(created.err(), Some(want), "{fields}");
        assert_eq!(
            f.update(&note, fields.clone()).await.err(),
            Some(want),
            "{fields}"
        );
    }
    assert_eq!(
        f.create(json!({})).await.err(),
        Some(invalid("client_id", "note.owner_required"))
    );
    let patch = NotePatch::default();
    let gone = f.notes().update(unknown, &patch, T0).await;
    assert_eq!(gone.err(), Some(NO_NOTE));
    assert_eq!(f.notes().get(unknown).await.err(), Some(NO_NOTE));
    assert_eq!(f.log().await.len(), writes);
    assert!(f.notes().get(note.id).await.unwrap() == note);

    // 200 characters, not bytes.
    let title = "é".repeat(200);
    let note = f.update(&note, json!({ "title": title })).await.unwrap();
    assert_eq!(note.title, title);
}

#[tokio::test]
async fn a_note_moves_between_owners() {
    let f = Fixture::seeded().await;
    let (client, other) = (
        f.client("Jeanne", "Dupont").await,
        f.client("Paul", "Martin").await,
    );
    let (matter, others) = (f.matter(&client).await, f.matter(&other).await);
    let mut note = f.create(json!({ "client_id": client.id })).await.unwrap();
    for (fields, want) in [
        // Another matter needs its client, or none, in the same patch.
        (
            json!({ "matter_id": matter.id }),
            (Some(client.id), Some(matter.id)),
        ),
        (
            json!({ "client_id": other.id, "matter_id": others.id }),
            (Some(other.id), Some(others.id)),
        ),
        (json!({ "client_id": "" }), (None, Some(others.id))),
        (json!({ "matter_id": matter.id }), (None, Some(matter.id))),
        (
            json!({ "client_id": client.id }),
            (Some(client.id), Some(matter.id)),
        ),
        (json!({ "matter_id": "" }), (Some(client.id), None)),
    ] {
        note = f.update(&note, fields.clone()).await.unwrap();
        let owners = (
            note.client.as_ref().map(|c| c.id),
            note.matter.as_ref().map(|m| m.id),
        );
        assert_eq!(owners, want, "{fields}");
    }
    let both = f
        .update(&note, json!({ "matter_id": matter.id }))
        .await
        .unwrap();
    let moved = f.update(&both, json!({ "matter_id": others.id })).await;
    assert_eq!(
        moved.err(),
        Some(invalid("matter_id", "note.matter_client_mismatch"))
    );
}

#[tokio::test]
async fn an_archived_owner_takes_no_new_note_and_keeps_its_own() {
    let f = Fixture::seeded().await;
    let (client, live) = (
        f.client("Jeanne", "Dupont").await,
        f.client("Paul", "Martin").await,
    );
    let (matter, open) = (f.matter(&client).await, f.matter(&client).await);
    let on_client = f.create(json!({ "client_id": client.id })).await.unwrap();
    let on_matter = f.create(json!({ "matter_id": matter.id })).await.unwrap();
    let elsewhere = f.create(json!({ "client_id": live.id })).await.unwrap();
    f.archive_matter(&matter).await;
    f.archive_client(client.id).await.unwrap();

    let client_archived = invalid("client_id", "note.owner_archived");
    let matter_archived = invalid("matter_id", "note.owner_archived");
    for (fields, want) in [
        (json!({ "client_id": client.id }), client_archived),
        (
            json!({ "client_id": "", "matter_id": matter.id }),
            matter_archived,
        ),
        // The client comes first.
        (
            json!({ "client_id": client.id, "matter_id": matter.id }),
            client_archived,
        ),
        (
            json!({ "client_id": client.id, "matter_id": open.id }),
            client_archived,
        ),
    ] {
        assert_eq!(f.create(fields.clone()).await.err(), Some(want), "{fields}");
        assert_eq!(
            f.update(&elsewhere, fields.clone()).await.err(),
            Some(want),
            "{fields}"
        );
    }

    // The notes they have can be edited, and get a live owner of the same client.
    let edited = f.update(&on_client, json!({ "title": "A" })).await.unwrap();
    assert_eq!(edited.title, "A");
    let edited = f
        .update(&edited, json!({ "client_id": client.id, "title": "B" }))
        .await
        .unwrap();
    assert_eq!(edited.title, "B");
    let edited = f.update(&edited, json!({ "matter_id": open.id })).await;
    assert_eq!(edited.unwrap().matter.unwrap().id, open.id);
    f.update(&on_matter, json!({ "title": "C" })).await.unwrap();
    // A live matter of an archived client takes notes that do not name the client.
    f.create(json!({ "matter_id": open.id })).await.unwrap();
}

#[tokio::test]
async fn a_deactivated_type_stays_but_cannot_be_chosen() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let old = f.add_value(RefList::NoteType, "Ancien", None).await;
    let input = json!({ "client_id": client.id, "type_id": old });
    let note = f.create(input).await.unwrap();
    f.refs().deactivate(old, false).await.unwrap();
    let fields = json!({ "title": "A", "type_id": old });
    let note = f.update(&note, fields).await.unwrap();
    assert!(!note.note_type.active);
    let call = f.note_type("Appel").await;
    let note = f.update(&note, json!({ "type_id": call })).await.unwrap();
    let back = f.update(&note, json!({ "type_id": old })).await;
    assert_eq!(back.err(), Some(invalid("type_id", "ref.inactive")));
}

// --- update -------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn an_update_changes_each_field_and_writes_once() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let matter = f.matter(&client).await;
    let call = f.note_type("Appel").await;
    let mut note = f.create(json!({ "client_id": client.id })).await.unwrap();
    for (fields, column) in [
        (json!({ "title": " Appel " }), "title"),
        (json!({ "matter_id": matter.id }), "matter_id"),
        (json!({ "client_id": "" }), "client_id"),
        (json!({ "type_id": call }), "type_id"),
        (
            json!({ "occurred_at": "2026-01-02T03:04:05.000Z" }),
            "occurred_at",
        ),
        (json!({ "duration_s": 60 }), "duration_s"),
        (json!({ "duration_s": 0 }), "duration_s"),
        (json!({ "body": text_doc("Corps") }), "body_json"),
        (json!({ "body": [] }), "body_json"),
        (json!({ "title": "" }), "title"),
    ] {
        let writes = f.log().await.len();
        let next = f.update(&note, fields.clone()).await.unwrap();
        assert!(next.updated_at > note.updated_at);
        assert_eq!(f.update(&note, fields.clone()).await.err(), Some(STALE));
        // The same patch again writes nothing. A document goes back as it was read: a block sent without an id gets a
        // new one each time.
        let mut again = fields.clone();
        if let (Some(sent), Some(stored)) = (again.get_mut("body"), &next.body) {
            *sent = json!(stored);
        }
        assert!(f.update(&next, again).await.unwrap() == next, "{fields}");
        let log = f.log().await;
        assert_eq!(log.len(), writes + 1, "{fields}");
        let last = log.last().unwrap();
        assert_eq!(last.what, "note update");
        assert_eq!(changed(last), [column], "{fields}");
        assert!(f.notes().get(note.id).await.unwrap() == next);
        note = next;
    }
    assert_eq!(note.occurred_at, instant("2026-01-02T03:04:05.000Z"));
    assert_eq!((note.duration_s, note.title.as_str()), (None, ""));
    assert_eq!(note.body, None);
}

// --- append_body --------------------------------------------------------------------------------------------------

#[tokio::test]
async fn append_body_adds_after_what_is_there() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let first = f.create(json!({ "client_id": client.id })).await.unwrap();
    let notes = f.mcp_notes();
    let append =
        async |id, blocks: RichText, version| notes.append_body(id, &blocks, version).await;
    let one = append(first.id, markdown("Un"), first.updated_at).await;
    let one = one.unwrap();
    assert_eq!(text_of(&one), "Un");
    let three = append(one.id, markdown("Deux\n\nTrois"), one.updated_at).await;
    let three = three.unwrap();
    assert!(three.updated_at > one.updated_at);
    let blocks = |note: &Note| {
        let body = note.body.as_ref().unwrap();
        body.0.as_array().unwrap().clone()
    };
    assert_eq!(blocks(&three).len(), 3);
    assert_eq!(
        blocks(&three)[0],
        blocks(&one)[0],
        "the first block is as it was"
    );
    assert!(f.notes().get(first.id).await.unwrap() == three);

    let writes = f.log().await.len();
    for blocks in [markdown("Quatre"), RichText::empty()] {
        let stale = append(one.id, blocks, one.updated_at).await;
        assert_eq!(stale.err(), Some(STALE));
    }
    let gone = append(Id::new(), markdown("Quatre"), T0).await;
    assert_eq!(gone.err(), Some(NO_NOTE));
    let empty = append(three.id, RichText::empty(), three.updated_at).await;
    assert!(empty.unwrap() == three);
    assert_eq!(f.log().await.len(), writes);

    assert_eq!(
        f.sources("note").await,
        ["create app", "update mcp", "update mcp"]
    );
    // An undo of a change made by Claude needs the whole text.
    let log = f.log().await;
    let last = log.last().unwrap();
    assert_eq!(changed(last), ["body_json", "body_text"]);
    assert_eq!(last.before.as_ref().unwrap()["body_text"], "Un");
}

#[tokio::test]
async fn append_body_refuses_a_body_over_the_limit() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let half = "a".repeat(MAX_JSON_BYTES / 2);
    let input = json!({ "client_id": client.id, "body": text_doc(&half) });
    let note = f.create(input).await.unwrap();
    let appended = f
        .notes()
        .append_body(note.id, &markdown(&half), note.updated_at)
        .await;
    assert_eq!(appended.err(), Some(invalid("body", "rich_text.too_large")));
    assert!(f.notes().get(note.id).await.unwrap() == note);
    assert_eq!(f.sources("note").await, ["create app"]);
}

// --- list ---------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn the_list_filters_by_owner_and_type() {
    let f = Fixture::seeded().await;
    let (client, other) = (
        f.client("Jeanne", "Dupont").await,
        f.client("Paul", "Martin").await,
    );
    let (matter, others) = (f.matter(&client).await, f.matter(&other).await);
    let call = f.note_type("Appel").await;
    let long = format!("{}\nfin", "é".repeat(299));
    for (day, title, fields) in [
        (1, "client", json!({ "client_id": client.id })),
        (
            2,
            "both",
            json!({ "client_id": client.id, "matter_id": matter.id, "type_id": call }),
        ),
        (
            3,
            "matter",
            json!({ "matter_id": matter.id, "body": text_doc(&long) }),
        ),
        (
            4,
            "other",
            json!({ "matter_id": others.id, "type_id": call }),
        ),
    ] {
        let base =
            json!({ "title": title, "occurred_at": format!("2026-02-0{day}T10:00:00.000Z") });
        f.create(with(base, fields)).await.unwrap();
    }
    f.archive_matter(&matter).await;
    for (filter, want) in [
        (json!({}), &["other", "matter", "both", "client"][..]),
        (
            json!({ "client_id": client.id }),
            &["matter", "both", "client"],
        ),
        (
            json!({ "client_id": client.id, "include_matter_notes": false }),
            &["client"],
        ),
        (json!({ "matter_id": matter.id }), &["matter", "both"]),
        (
            json!({ "matter_id": matter.id, "include_matter_notes": false }),
            &["matter", "both"],
        ),
        (json!({ "type_ids": [call] }), &["other", "both"]),
        (
            json!({ "client_id": client.id, "type_ids": [call] }),
            &["both"],
        ),
        (
            json!({ "client_id": other.id, "matter_id": matter.id }),
            &[],
        ),
    ] {
        assert_eq!(f.titles(filter.clone()).await, want, "{filter}");
    }

    let page = f.page(json!({ "matter_id": matter.id })).await;
    let (first, second) = (&page.rows[0], &page.rows[1]);
    assert_eq!(first.client, None);
    assert_eq!(first.matter.as_ref().unwrap().reference, matter.reference);
    assert_eq!(first.excerpt.chars().count(), 300);
    assert!(long.starts_with(&first.excerpt));
    let named = second.client.as_ref().unwrap();
    assert_eq!(named.display_name, "Jeanne Dupont");
    assert_eq!((second.note_type.id, second.excerpt.as_str()), (call, ""));
}

#[tokio::test]
async fn the_dates_of_the_list_are_local_days() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    for at in [
        // Around 29 March, a day of 23 hours: 22:00 UTC is the end of it, one hour earlier than the day before.
        "2026-03-28T22:59:59.999Z",
        "2026-03-28T23:00:00.000Z",
        "2026-03-29T21:59:59.999Z",
        "2026-03-29T22:00:00.000Z",
        // Around 25 October, a day of 25 hours.
        "2026-10-24T21:59:59.999Z",
        "2026-10-24T22:00:00.000Z",
        "2026-10-25T22:59:59.999Z",
        "2026-10-25T23:00:00.000Z",
    ] {
        let input = json!({ "client_id": client.id, "title": at, "occurred_at": at });
        f.create(input).await.unwrap();
    }
    let spring = ["2026-03-29T21:59:59.999Z", "2026-03-28T23:00:00.000Z"];
    let autumn = ["2026-10-25T22:59:59.999Z", "2026-10-24T22:00:00.000Z"];
    for (from, to, want) in [
        (json!("2026-03-29"), json!("2026-03-29"), &spring[..]),
        (json!("2026-10-25"), json!("2026-10-25"), &autumn),
        (
            json!("2026-10-26"),
            json!(null),
            &["2026-10-25T23:00:00.000Z"],
        ),
        (
            json!("2026-10-26"),
            json!("9999-12-31"),
            &["2026-10-25T23:00:00.000Z"],
        ),
        (
            json!(null),
            json!("2026-03-28"),
            &["2026-03-28T22:59:59.999Z"],
        ),
        // A range that ends before it starts.
        (json!("2026-10-25"), json!("2026-10-24"), &[]),
        (json!("2026-10-25"), json!("2026-03-29"), &[]),
    ] {
        let filter = json!({ "client_id": client.id, "from_date": from, "to_date": to });
        assert_eq!(f.titles(filter.clone()).await, want, "{filter}");
    }
}

#[tokio::test]
async fn pages_follow_the_cursor() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let input = json!({ "client_id": client.id, "occurred_at": "2026-02-01T10:00:00.000Z" });
    let mut ids = Vec::new();
    for _ in 0..5 {
        ids.push(f.create(input.clone()).await.unwrap().id);
    }
    ids.sort_unstable_by_key(|id| std::cmp::Reverse(id.to_string()));
    let first = f.page(json!({ "client_id": client.id, "limit": 2 })).await;
    // A later note, added between two pages, changes nothing to the next one.
    let later = json!({ "client_id": client.id, "occurred_at": "2026-02-02T10:00:00.000Z" });
    f.create(later).await.unwrap();
    let mut seen: Vec<Id> = first.rows.iter().map(|row| row.id).collect();
    let mut cursor = first.next_cursor;
    while let Some(at) = cursor {
        // As the page sends it back.
        let filter = json!({ "client_id": client.id, "limit": 2, "cursor": at });
        let page = f.page(filter).await;
        seen.extend(page.rows.iter().map(|row| row.id));
        cursor = page.next_cursor;
    }
    assert_eq!(seen, ids);

    for limit in [0, 501] {
        let filter = NoteListFilter {
            limit,
            ..NoteListFilter::default()
        };
        assert_eq!(
            f.notes().list(&filter).await.err(),
            Some(invalid("limit", "note.limit_invalid"))
        );
    }
    assert_eq!(f.page(json!({ "limit": 500 })).await.rows.len(), 6);
}

// --- delete -------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_delete_leaves_no_value_of_the_note() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let input = json!({ "client_id": client.id, "title": "SECRET", "body": text_doc("SECRET") });
    let mcp = f.mcp_notes();
    let note = mcp.create(serde_json::from_value(input).unwrap()).await;
    let note = note.unwrap();
    f.update(&note, json!({ "title": "SECRET 2" }))
        .await
        .unwrap();
    let kept = f
        .create(json!({ "client_id": client.id, "title": "Autre" }))
        .await
        .unwrap();

    f.notes().delete(note.id).await.unwrap();
    assert_eq!(f.notes().get(note.id).await.err(), Some(NO_NOTE));
    assert_eq!(f.notes().delete(note.id).await, Err(NO_NOTE));
    let log = f.log().await;
    let (id, kept_id) = (note.id.to_string(), kept.id.to_string());
    let own: Vec<&Log> = log.iter().filter(|l| l.id == id).collect();
    assert_eq!(own.len(), 3);
    assert!(own.iter().all(|l| l.before.is_none() && l.after.is_none()));
    assert_eq!(own[2].what, "note delete");
    let other = log.iter().find(|l| l.id == kept_id).unwrap();
    assert_eq!(other.after.as_ref().unwrap()["title"], "Autre");
    assert_eq!(
        f.sources("note").await,
        ["create mcp", "update app", "create app", "delete app"]
    );
    assert!(!f.dump().await.contains("SECRET"));
    assert!(f.notes().get(kept.id).await.unwrap() == kept);
}

#[tokio::test]
async fn only_the_app_deletes() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let note = f.create(json!({ "client_id": client.id })).await.unwrap();
    let writes = f.log().await.len();
    for actor in [Actor::mcp(), Actor::widget()] {
        let notes = NoteService::new(f.ctx.with_actor(actor));
        // An unknown id says no more.
        for id in [note.id, Id::new()] {
            let denied = CoreError::PermissionDenied { resource: "note" };
            assert_eq!(notes.delete(id).await, Err(denied));
        }
    }
    assert_eq!(f.log().await.len(), writes);
    assert!(f.notes().get(note.id).await.unwrap() == note);
}

// --- what other records see ---------------------------------------------------------------------------------------

#[tokio::test]
async fn hard_deletes_know_the_notes() {
    let f = Fixture::seeded().await;
    let contacts = ContactService::new(f.ctx.clone());
    let client = f.client("Jeanne", "Dupont").await;
    let person = serde_json::from_value(json!({ "last_name": "SECRET" })).unwrap();
    let person = contacts.person_create(person).await.unwrap();
    let own = f.add_value(RefList::NoteType, "Mémo", None).await;
    let body = mention_doc("person", person.id, "SECRET");
    let input = json!({ "client_id": client.id, "type_id": own, "body": body });
    let note = f.create(input).await.unwrap();

    let linked = contacts.client_delete(client.id).await;
    assert_eq!(linked, Err(conflict("client.has_linked_data")));
    assert_eq!(
        f.refs().delete(own).await.err(),
        Some(conflict("ref.in_use"))
    );

    contacts.person_delete(person.id).await.unwrap();
    let redacted = f.notes().get(note.id).await.unwrap();
    let text = text_of(&redacted);
    assert!(text.contains(DELETED_MENTION_LABEL) && !text.contains("SECRET"));
    assert!(redacted.updated_at > note.updated_at, "another version");

    f.notes().delete(note.id).await.unwrap();
    contacts.client_delete(client.id).await.unwrap();
    f.refs().delete(own).await.unwrap();
}

#[tokio::test]
async fn the_last_activity_is_the_latest_note_of_the_client_and_its_matters() {
    let f = Fixture::seeded().await;
    let (client, other, quiet) = (
        f.client("Jeanne", "Dupont").await,
        f.client("Paul", "Martin").await,
        f.client("Ana", "Lopez").await,
    );
    let (matter, second) = (f.matter(&client).await, f.matter(&client).await);
    let at = |day: &str| format!("2026-{day}T10:00:00.000Z");
    f.create(json!({ "client_id": client.id, "occurred_at": at("01-10") }))
        .await
        .unwrap();
    f.create(json!({ "client_id": other.id, "occurred_at": at("02-01") }))
        .await
        .unwrap();
    let shown = async |mine: &str, others: &str| {
        let mut want = vec![
            (client.id, Some(mine.to_owned())),
            (other.id, Some(others.to_owned())),
        ];
        want.sort_by(|a, b| b.1.cmp(&a.1));
        want.push((quiet.id, None));
        assert_eq!(f.activity().await, want);
    };
    shown("2026-01-10", "2026-02-01").await;

    // A note of a matter alone counts, archived matters included, on its local date: 00:30 on 4 July in Paris.
    let input = json!({ "matter_id": matter.id, "occurred_at": "2026-07-03T22:30:00.000Z" });
    let late = f.create(input).await.unwrap();
    f.create(json!({ "matter_id": second.id, "occurred_at": at("03-01") }))
        .await
        .unwrap();
    f.archive_matter(&matter).await;
    shown("2026-07-04", "2026-02-01").await;

    // It follows a move, then a deletion.
    let moved = f
        .update(&late, json!({ "client_id": other.id, "matter_id": "" }))
        .await
        .unwrap();
    shown("2026-03-01", "2026-07-04").await;
    f.notes().delete(moved.id).await.unwrap();
    shown("2026-03-01", "2026-02-01").await;
}

#[tokio::test]
async fn the_last_activity_reads_the_indexes() {
    let f = Fixture::seeded().await;
    let sources = harvey_core::contacts::LAST_ACTIVITY_SOURCES;
    for (source, index) in [
        (sources[0], "ix_note_client_id_occurred_at_id"),
        (sources[1], "ix_note_matter_id_occurred_at_id"),
    ] {
        let sql = format!("EXPLAIN QUERY PLAN SELECT ({source}) FROM client AS cl");
        let plan: Vec<String> = f
            .ctx
            .read(|c| {
                let sql = sql.clone();
                Box::pin(async move {
                    let rows = sqlx::query(sqlx::AssertSqlSafe(sql)).fetch_all(c).await?;
                    Ok(rows.iter().map(|row| row.get("detail")).collect())
                })
            })
            .await
            .unwrap();
        assert!(plan.iter().any(|line| line.contains(index)), "{plan:?}");
        let scans = |line: &&String| line.contains("SCAN n") || line.contains("SCAN m");
        assert_eq!(plan.iter().find(scans), None, "{plan:?}");
    }
}

// --- audit and privacy --------------------------------------------------------------------------------------------

#[tokio::test]
async fn changes_carry_their_source_and_the_app_logs_no_body() {
    let f = Fixture::seeded().await;
    let client = f.client("Jeanne", "Dupont").await;
    let skip = f.log().await.len();
    let input = json!({ "client_id": client.id, "body": text_doc("CORPS") });
    for actor in [Actor::app(), Actor::widget(), Actor::mcp()] {
        let notes = NoteService::new(f.ctx.with_actor(actor));
        let input = serde_json::from_value(input.clone()).unwrap();
        let note = notes.create(input).await.unwrap();
        let patch: NotePatch =
            serde_json::from_value(json!({ "body": text_doc("CORPS 2") })).unwrap();
        let note = notes
            .update(note.id, &patch, note.updated_at)
            .await
            .unwrap();
        let blocks = markdown("CORPS 3");
        notes
            .append_body(note.id, &blocks, note.updated_at)
            .await
            .unwrap();
    }
    assert_eq!(
        f.sources("note").await,
        [
            "create app",
            "update app",
            "update app",
            "create widget",
            "update widget",
            "update widget",
            "create mcp",
            "update mcp",
            "update mcp"
        ]
    );
    for (i, log) in f.log().await[skip..].iter().enumerate() {
        let after = log.after.as_ref().unwrap();
        let shown = format!("{:?} {after}", log.before);
        // Claude's are whole, for an undo.
        assert_eq!(shown.contains("CORPS"), i >= 6, "{i}: {shown}");
        if i < 6 {
            assert_eq!(after["body_json"], json!({ "changed": true }));
        }
    }
}

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let f = Fixture::seeded().await;
    let client = f.client("SECRET", "SECRET").await;
    let input = json!({ "client_id": client.id, "title": "D", "reference": "SECRET" });
    let input = serde_json::from_value(input).unwrap();
    let matters = MatterService::new(f.ctx.clone());
    let matter = matters.create(input).await.unwrap();
    let own = f.add_value(RefList::NoteType, "SECRET", None).await;
    let fields = json!({
        "client_id": client.id, "matter_id": matter.id, "type_id": own, "duration_s": 98765, "title": "SECRET",
        "body": text_doc("SECRET"),
    });
    let create: NoteCreate = serde_json::from_value(fields).unwrap();
    let patch = NotePatch::from(create.clone());
    let filter = NoteListFilter {
        client_id: Some(client.id),
        ..NoteListFilter::default()
    };
    let mut shown = format!("{create:?} {patch:?} {filter:?}");
    let note = f.notes().create(create).await.unwrap();
    let page = f.notes().list(&filter).await.unwrap();
    let row = &page.rows[0];
    assert_eq!(row.excerpt, "SECRET");
    shown += &format!(
        "{note:?} {:?} {:?} {:?} {:?} {page:?} {row:?} {:?}",
        note.client, note.matter, note.note_type, note.body, row.matter
    );
    let mut errors = vec![
        f.create(json!({ "client_id": "SECRET" }))
            .await
            .unwrap_err(),
        f.create(json!({ "title": "SECRET" })).await.unwrap_err(),
    ];
    for bad in [
        json!({ "title": "SECRET".repeat(50) }),
        json!({ "client_id": "SECRET" }),
        json!({ "matter_id": "SECRET" }),
        json!({ "duration_s": -98765 }),
        json!({ "body": { "SECRET": 1 } }),
    ] {
        errors.push(f.update(&note, bad).await.unwrap_err());
    }
    for error in errors {
        shown += &format!(" {error} {error:?}");
    }
    for value in ["SECRET", "98765"] {
        assert!(!shown.contains(value), "{value}: {shown}");
    }
    assert!(shown.contains(&note.id.to_string()));
}
