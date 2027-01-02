//! `harvey_db::repos::note::list` (#77): its filters, what a row carries, and its keyset pages.

mod common;

use common::*;
use harvey_db::id::{Id, SEEDED_USER_ID};
use harvey_db::repos::client::Owner;
use harvey_db::repos::note::{self as notes, NoteCursor, NoteListRow, NoteQuery, NoteRow};
use harvey_db::repos::{company as companies, matter as matters, person as persons};
use sqlx::SqliteConnection;

struct Values {
    call: Id,
    meeting: Id,
    /// A person, with the matter `matter`.
    client: Id,
    matter: Id,
    /// A company, with the matter `other_matter`.
    other_client: Id,
    other_matter: Id,
}

async fn matter_of(c: &mut SqliteConnection, client: Id, reference: &str) -> Id {
    let status = add_value(c, "matter_status", Some("open"), 0).await;
    let row = matter(client, status, reference);
    matters::insert(c, &row).await.unwrap();
    row.id
}

async fn values(c: &mut SqliteConnection) -> Values {
    let mut contact = person("Dupont", "dupont");
    contact.first_name = Some("Jeanne".into());
    persons::insert(c, &contact).await.unwrap();
    let firm = company("Acme");
    companies::insert(c, &firm).await.unwrap();
    let client = add_client(c, Owner::Person(contact.id)).await;
    let other_client = add_client(c, Owner::Company(firm.id)).await;
    Values {
        call: add_value(c, "note_type", None, 0).await,
        meeting: add_value(c, "note_type", None, 1).await,
        client,
        matter: matter_of(c, client, "REF-1").await,
        other_client,
        other_matter: matter_of(c, other_client, "REF-2").await,
    }
}

/// A note of type `call` that occurred at `when`.
fn note(v: &Values, client_id: Option<Id>, matter_id: Option<Id>, when: &str) -> NoteRow {
    NoteRow {
        id: Id::new(),
        client_id,
        matter_id,
        type_id: v.call,
        occurred_at: at(when),
        duration_s: None,
        title: String::new(),
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
        body_text: None,
        body_json: None,
    }
}

async fn add(c: &mut SqliteConnection, row: NoteRow) -> Id {
    notes::insert(c, &row).await.unwrap();
    row.id
}

fn everything() -> NoteQuery {
    NoteQuery {
        client_id: None,
        include_matter_notes: true,
        matter_id: None,
        type_ids: Vec::new(),
        from: None,
        before: None,
        cursor: None,
        limit: 500,
    }
}

async fn ids(c: &mut SqliteConnection, query: NoteQuery) -> Vec<Id> {
    let page = notes::list(c, &query).await.unwrap();
    assert_eq!(page.next_cursor, None);
    page.rows.iter().map(|row| row.id).collect()
}

const DAY_1: &str = "2026-03-01T10:00:00.000Z";
const DAY_2: &str = "2026-03-02T10:00:00.000Z";
const DAY_3: &str = "2026-03-03T10:00:00.000Z";
const DAY_4: &str = "2026-03-04T10:00:00.000Z";

#[tokio::test]
async fn the_notes_of_a_client_with_or_without_those_of_its_matters() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let direct = add(&mut c, note(&v, Some(v.client), None, DAY_1)).await;
    let on_matter = add(&mut c, note(&v, None, Some(v.matter), DAY_2)).await;
    let both = add(&mut c, note(&v, Some(v.client), Some(v.matter), DAY_3)).await;
    let other = add(&mut c, note(&v, None, Some(v.other_matter), DAY_4)).await;

    let of_client = NoteQuery {
        client_id: Some(v.client),
        ..everything()
    };
    // A note with both owners is listed once.
    assert_eq!(
        ids(&mut c, of_client.clone()).await,
        [both, on_matter, direct]
    );
    // Without the matters, every note that has one is left out, the one that names the client too.
    let alone = NoteQuery {
        include_matter_notes: false,
        ..of_client.clone()
    };
    assert_eq!(ids(&mut c, alone).await, [direct]);

    let of_matter = NoteQuery {
        matter_id: Some(v.matter),
        ..everything()
    };
    assert_eq!(ids(&mut c, of_matter.clone()).await, [both, on_matter]);
    // Filters add up, and `include_matter_notes` is only read with a client.
    let only_client = NoteQuery {
        include_matter_notes: false,
        ..of_matter.clone()
    };
    assert_eq!(ids(&mut c, only_client).await, [both, on_matter]);
    let mismatched = NoteQuery {
        client_id: Some(v.other_client),
        ..of_matter
    };
    assert!(ids(&mut c, mismatched).await.is_empty());
    assert_eq!(
        ids(&mut c, everything()).await,
        [other, both, on_matter, direct]
    );
}

#[tokio::test]
async fn filters_by_type_and_by_range_of_instants() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let first = add(&mut c, note(&v, Some(v.client), None, DAY_1)).await;
    let meeting = NoteRow {
        type_id: v.meeting,
        ..note(&v, Some(v.client), None, DAY_2)
    };
    let second = add(&mut c, meeting).await;
    let third = add(&mut c, note(&v, None, Some(v.matter), DAY_3)).await;

    let of_types = |type_ids: Vec<Id>, client_id: Option<Id>| NoteQuery {
        type_ids,
        client_id,
        ..everything()
    };
    for client in [None, Some(v.client)] {
        assert_eq!(
            ids(&mut c, of_types(vec![v.meeting], client)).await,
            [second]
        );
        assert_eq!(
            ids(&mut c, of_types(vec![v.meeting, v.call], client)).await,
            [third, second, first]
        );
    }

    let range = |from: Option<&str>, before: Option<&str>| NoteQuery {
        from: from.map(at),
        before: before.map(at),
        ..everything()
    };
    // `from` is included, `before` is not.
    assert_eq!(ids(&mut c, range(Some(DAY_2), Some(DAY_3))).await, [second]);
    assert_eq!(ids(&mut c, range(Some(DAY_2), None)).await, [third, second]);
    assert_eq!(ids(&mut c, range(None, Some(DAY_2))).await, [first]);
    assert!(
        ids(&mut c, range(Some(DAY_3), Some(DAY_1)))
            .await
            .is_empty()
    );
}

#[tokio::test]
async fn a_row_carries_its_type_what_it_names_and_an_excerpt() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let body = format!("é\n{}", "è".repeat(400));
    let full = NoteRow {
        title: "Titre".into(),
        duration_s: Some(900),
        body_text: Some(body.clone()),
        body_json: Some("[]".into()),
        ..note(&v, Some(v.client), Some(v.matter), DAY_2)
    };
    add(&mut c, full.clone()).await;
    let bare = add(&mut c, note(&v, Some(v.other_client), None, DAY_1)).await;
    let alone = add(
        &mut c,
        note(&v, None, Some(v.matter), "2026-01-01T00:00:00.000Z"),
    )
    .await;

    let page = notes::list(&mut c, &everything()).await.unwrap();
    let [first, second, third] = &page.rows[..] else {
        panic!("{:?}", page.rows)
    };
    assert_eq!(first.id, full.id);
    assert_eq!(first.note_type.id, v.call);
    assert_eq!(first.note_type.color, "pin");
    assert_eq!(first.type_code, None);
    assert_eq!(
        (first.title.as_str(), first.duration_s),
        ("Titre", Some(900))
    );
    assert_eq!(first.excerpt, body.chars().take(300).collect::<String>());
    assert_eq!(first.occurred_at, full.occurred_at);
    assert_eq!(first.updated_at, full.updated_at);
    let client = first.client.as_ref().unwrap();
    assert_eq!(
        (
            client.id,
            client.first_name.as_deref(),
            client.name.as_str()
        ),
        (v.client, Some("Jeanne"), "Dupont")
    );
    assert!(matches!(client.owner, Owner::Person(_)));
    let matter = first.matter.as_ref().unwrap();
    assert_eq!((matter.id, matter.reference.as_str()), (v.matter, "REF-1"));

    assert_eq!((second.id, second.excerpt.as_str()), (bare, ""));
    assert!(second.matter.is_none());
    let client = second.client.as_ref().unwrap();
    assert_eq!(
        (client.first_name.as_deref(), client.name.as_str()),
        (None, "Acme")
    );
    assert!(matches!(client.owner, Owner::Company(_)));
    assert_eq!(third.id, alone);
    assert!(third.client.is_none());

    let listed: Option<NoteListRow> = notes::get_listed(&mut c, full.id).await.unwrap();
    assert!(listed.as_ref() == Some(first));
    assert!(
        notes::get_listed(&mut c, Id::new())
            .await
            .unwrap()
            .is_none()
    );
}

/// Every page of `query`, from the first.
async fn pages(c: &mut SqliteConnection, query: &NoteQuery) -> Vec<Vec<Id>> {
    let mut query = query.clone();
    let mut pages = Vec::new();
    loop {
        let page = notes::list(c, &query).await.unwrap();
        pages.push(page.rows.iter().map(|row| row.id).collect());
        match page.next_cursor {
            Some(cursor) => query.cursor = Some(cursor),
            None => return pages,
        }
    }
}

#[tokio::test]
async fn pages_over_equal_instants_neither_repeat_nor_skip() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let mut expected = Vec::new();
    for i in 0..6 {
        let (client, matter) = if i % 2 == 0 {
            (Some(v.client), None)
        } else {
            (None, Some(v.matter))
        };
        expected.push(add(&mut c, note(&v, client, matter, DAY_2)).await);
    }
    expected.sort_by(|a, b| b.cmp(a));

    for client_id in [None, Some(v.client)] {
        for limit in [1, 2, 4, 6] {
            let query = NoteQuery {
                client_id,
                limit,
                ..everything()
            };
            let pages = pages(&mut c, &query).await;
            // A full last page gives no cursor: no empty page follows.
            assert_eq!(pages.len(), 6_usize.div_ceil(limit as usize), "{limit}");
            assert_eq!(pages.concat(), expected, "{limit}");
        }
    }
}

#[tokio::test]
async fn a_note_added_between_two_pages_neither_repeats_nor_hides_another() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let first = add(&mut c, note(&v, Some(v.client), None, DAY_1)).await;
    let second = add(&mut c, note(&v, Some(v.client), None, DAY_2)).await;
    let third = add(&mut c, note(&v, Some(v.client), None, DAY_3)).await;
    let query = NoteQuery {
        client_id: Some(v.client),
        limit: 2,
        ..everything()
    };
    let page = notes::list(&mut c, &query).await.unwrap();
    assert_eq!(
        page.rows.iter().map(|r| r.id).collect::<Vec<_>>(),
        [third, second]
    );
    assert_eq!(
        page.next_cursor,
        Some(NoteCursor {
            occurred_at: at(DAY_2),
            id: second
        })
    );

    add(&mut c, note(&v, Some(v.client), None, DAY_4)).await;
    let next = NoteQuery {
        cursor: page.next_cursor,
        ..query
    };
    assert_eq!(ids(&mut c, next).await, [first]);
}
