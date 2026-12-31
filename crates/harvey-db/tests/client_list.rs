//! `harvey_db::repos::client::list`: the joins, every filter, the three sorts and the last activity.

mod common;

use common::*;
use harvey_db::id::Id;
use harvey_db::repos::client::{
    self as clients, Archived, ClientPage, ClientQuery, ClientRow, ClientSort, Direction, Owner,
};
use harvey_db::repos::{company as companies, person as persons};
use sqlx::SqliteConnection;

/// Two sources as later tables give them: one of instants, one of local dates.
const SOURCES: &[&str] = &[
    "SELECT max(a.at) FROM activity_instant AS a WHERE a.client_id = cl.id",
    "SELECT max(a.day) FROM activity_date AS a WHERE a.client_id = cl.id",
];

fn query() -> ClientQuery {
    ClientQuery {
        stage: None,
        words: Vec::new(),
        status_ids: Vec::new(),
        semantics: Vec::new(),
        expected_area_ids: Vec::new(),
        archived: Archived::Exclude,
        sort: ClientSort::Name,
        direction: Direction::Asc,
        offset: 0,
        limit: 100,
        activity_sources: &[],
    }
}

/// The values the records of [`Set`] use, by name.
struct Set {
    tmp: tempfile::TempDir,
    c: SqliteConnection,
    new: Id,
    lost: Id,
    active: Id,
    former: Id,
    family: Id,
    business: Id,
    source: Id,
}

impl Set {
    async fn new() -> Self {
        let (tmp, mut c) = latest().await;
        // Positions are the reverse of the order of creation: a sort by id would not pass for a sort by position.
        let lost = add_value(&mut c, "prospect_status", Some("lost"), 1).await;
        let new = add_value(&mut c, "prospect_status", Some("open"), 0).await;
        let former = add_value(&mut c, "client_status", Some("former"), 1).await;
        let active = add_value(&mut c, "client_status", Some("active"), 0).await;
        let family = add_value(&mut c, "practice_area", None, 0).await;
        let business = add_value(&mut c, "practice_area", None, 1).await;
        let source = add_value(&mut c, "prospect_source", None, 0).await;
        Self {
            tmp,
            c,
            new,
            lost,
            active,
            former,
            family,
            business,
            source,
        }
    }

    /// A record of a new person whose last name and search name are `name`.
    async fn person(&mut self, name: &str, row: impl FnOnce(Owner) -> ClientRow) -> Id {
        let contact = person(name, name);
        persons::insert(&mut self.c, &contact).await.unwrap();
        self.insert(row(Owner::Person(contact.id))).await
    }

    async fn company(&mut self, name: &str, row: impl FnOnce(Owner) -> ClientRow) -> Id {
        let contact = company(name);
        companies::insert(&mut self.c, &contact).await.unwrap();
        self.insert(row(Owner::Company(contact.id))).await
    }

    async fn insert(&mut self, row: ClientRow) -> Id {
        clients::insert(&mut self.c, &row).await.unwrap();
        row.id
    }

    async fn page(&mut self, q: &ClientQuery) -> ClientPage {
        clients::list(&mut self.c, q).await.unwrap()
    }

    /// The names of the page, in its order; `total` must count them.
    async fn found(&mut self, q: &ClientQuery) -> Vec<String> {
        let page = self.page(q).await;
        assert_eq!(page.total, i64::try_from(page.rows.len()).unwrap());
        page.rows.into_iter().map(|r| r.name).collect()
    }

    /// `alpha` (prospect, new, family), `bravo` (company prospect, lost, business), `charlie` (client, active,
    /// family), `delta` (company client, former, no area), `echo` (archived client, active).
    async fn filled() -> Self {
        let mut s = Self::new().await;
        let (new, lost, active, former) = (s.new, s.lost, s.active, s.former);
        let (family, business) = (s.family, s.business);
        s.company("delta", |o| client(o, former)).await;
        s.person("charlie", |o| ClientRow {
            expected_area_id: Some(family),
            ..client(o, active)
        })
        .await;
        s.company("bravo", |o| ClientRow {
            expected_area_id: Some(business),
            ..prospect(o, lost)
        })
        .await;
        s.person("alpha", |o| ClientRow {
            expected_area_id: Some(family),
            ..prospect(o, new)
        })
        .await;
        s.person("echo", |o| ClientRow {
            archived_at: Some(at(T0)),
            ..client(o, active)
        })
        .await;
        s
    }
}

#[tokio::test]
async fn a_row_carries_the_contact_and_the_values() {
    let mut s = Set::new().await;
    let (new, family, source) = (s.new, s.family, s.source);
    let mut contact = person("Martin", "martin claude");
    contact.first_name = Some("Claude".into());
    persons::insert(&mut s.c, &contact).await.unwrap();
    let row = ClientRow {
        source_id: Some(source),
        expected_area_id: Some(family),
        first_contact_date: Some("2026-02-03".parse().unwrap()),
        updated_at: at("2026-04-01T00:00:00.000Z"),
        ..prospect(Owner::Person(contact.id), new)
    };
    s.insert(row.clone()).await;
    let active = s.active;
    s.company("Acme", |o| client(o, active)).await;
    exec(
        s.tmp.path(),
        &format!("UPDATE ref_value SET active = 0 WHERE id = '{family}'"),
    )
    .await;

    let rows = s.page(&query()).await.rows;
    let acme = &rows[0];
    assert!(matches!(acme.owner, Owner::Company(_)));
    assert_eq!(
        (acme.first_name.as_deref(), acme.name.as_str()),
        (None, "Acme")
    );
    assert_eq!((acme.stage.as_str(), acme.status.id), ("client", active));
    assert!(acme.expected_area.is_none() && acme.source.is_none());

    let martin = &rows[1];
    assert_eq!(martin.id, row.id);
    assert_eq!(martin.owner, row.owner);
    assert_eq!(martin.first_name.as_deref(), Some("Claude"));
    assert_eq!(martin.name, "Martin");
    assert_eq!(martin.status.id, new);
    assert_eq!(martin.status.label, new.to_string());
    assert_eq!(martin.status.color, "pin");
    assert_eq!(martin.status.semantic.as_deref(), Some("open"));
    assert!(martin.status.active);
    let area = martin.expected_area.as_ref().unwrap();
    assert_eq!(
        (area.id, area.semantic.as_deref(), area.active),
        (family, None, false)
    );
    assert_eq!(martin.source.as_ref().map(|v| v.id), Some(source));
    assert_eq!(martin.first_contact_date, row.first_contact_date);
    assert_eq!(martin.last_activity, None);
    assert_eq!(martin.archived_at, None);
    assert_eq!(martin.updated_at, row.updated_at);
    let text = format!("{martin:?} {:?}", martin.status);
    assert!(!text.contains("Martin") && !text.contains("Claude") && !text.contains("pin"));
}

#[tokio::test]
async fn an_empty_database_has_an_empty_page() {
    let (_tmp, mut c) = latest().await;
    let page = clients::list(&mut c, &query()).await.unwrap();
    assert!(page.rows.is_empty());
    assert_eq!(page.total, 0);
}

#[tokio::test]
async fn filters_on_stage_and_archived() {
    let mut s = Set::filled().await;
    assert_eq!(
        s.found(&query()).await,
        ["alpha", "bravo", "charlie", "delta"]
    );
    for (stage, expected) in [
        ("prospect", ["alpha", "bravo"]),
        ("client", ["charlie", "delta"]),
    ] {
        let q = ClientQuery {
            stage: Some(stage.into()),
            ..query()
        };
        assert_eq!(s.found(&q).await, expected);
    }
    for (archived, expected) in [
        (
            Archived::Include,
            &["alpha", "bravo", "charlie", "delta", "echo"][..],
        ),
        (Archived::Only, &["echo"]),
    ] {
        let q = ClientQuery {
            archived,
            ..query()
        };
        assert_eq!(s.found(&q).await, expected);
    }
}

#[tokio::test]
async fn filters_on_status_semantic_and_area() {
    let mut s = Set::filled().await;
    let (new, lost, active, former) = (s.new, s.lost, s.active, s.former);
    let (family, business) = (s.family, s.business);
    let by_status = |status_ids: Vec<Id>| ClientQuery {
        status_ids,
        ..query()
    };
    assert_eq!(s.found(&by_status(vec![new])).await, ["alpha"]);
    assert_eq!(
        s.found(&by_status(vec![lost, former])).await,
        ["bravo", "delta"]
    );
    assert_eq!(s.found(&by_status(vec![active])).await, ["charlie"]);

    let by_semantic = |semantics: &[&str]| ClientQuery {
        semantics: semantics.iter().map(|s| (*s).to_owned()).collect(),
        ..query()
    };
    assert_eq!(s.found(&by_semantic(&["open"])).await, ["alpha"]);
    assert_eq!(
        s.found(&by_semantic(&["lost", "active"])).await,
        ["bravo", "charlie"]
    );

    let by_area = |expected_area_ids: Vec<Id>| ClientQuery {
        expected_area_ids,
        ..query()
    };
    assert_eq!(s.found(&by_area(vec![family])).await, ["alpha", "charlie"]);
    assert_eq!(
        s.found(&by_area(vec![family, business])).await,
        ["alpha", "bravo", "charlie"]
    );

    // Filters of different kinds add up.
    let q = ClientQuery {
        stage: Some("client".into()),
        status_ids: vec![active, new],
        semantics: vec!["active".into(), "open".into()],
        expected_area_ids: vec![family],
        words: vec!["li".into()],
        ..query()
    };
    assert_eq!(s.found(&q).await, ["charlie"]);
}

#[tokio::test]
async fn a_converted_record_is_filtered_on_its_client_status() {
    let mut s = Set::new().await;
    let (new, active) = (s.new, s.active);
    s.person("alpha", |o| ClientRow {
        prospect_status_id: Some(new),
        ..client(o, active)
    })
    .await;
    let q = ClientQuery {
        status_ids: vec![new],
        ..query()
    };
    assert!(s.found(&q).await.is_empty());
}

#[tokio::test]
async fn searches_every_word_in_the_name_of_either_contact() {
    let mut s = Set::new().await;
    let active = s.active;
    s.person("dupont elodie", |o| client(o, active)).await;
    s.company("elodie conseil", |o| client(o, active)).await;
    s.person("durand marc", |o| client(o, active)).await;
    let search = |words: &[&str]| ClientQuery {
        words: words.iter().map(|w| (*w).to_owned()).collect(),
        ..query()
    };
    assert_eq!(
        s.found(&search(&["elodie"])).await,
        ["dupont elodie", "elodie conseil"]
    );
    assert_eq!(
        s.found(&search(&["elodie", "dup"])).await,
        ["dupont elodie"]
    );
    assert_eq!(s.found(&search(&[""])).await.len(), 3);
    for none in ["%", "_", "'", "zz"] {
        assert!(s.found(&search(&[none])).await.is_empty(), "{none}");
    }
}

/// The names in ascending order, and their reverse in descending order.
async fn assert_sorted(s: &mut Set, q: ClientQuery, ascending: &[&str], descending: &[&str]) {
    for (direction, expected) in [(Direction::Asc, ascending), (Direction::Desc, descending)] {
        let q = ClientQuery {
            direction,
            ..q.clone()
        };
        assert_eq!(s.found(&q).await, expected, "{:?} {direction:?}", q.sort);
    }
}

#[tokio::test]
async fn sorts_by_name_across_persons_and_companies() {
    let mut s = Set::filled().await;
    assert_sorted(
        &mut s,
        query(),
        &["alpha", "bravo", "charlie", "delta"],
        &["delta", "charlie", "bravo", "alpha"],
    )
    .await;
}

#[tokio::test]
async fn sorts_by_stage_then_position_of_the_status_then_name() {
    let mut s = Set::filled().await;
    let new = s.new;
    // A tie with `alpha`, and a second value at the same position: its own group.
    s.person("aaron", |o| prospect(o, new)).await;
    let twin = add_value(&mut s.c, "prospect_status", Some("open"), 0).await;
    s.person("abel", |o| prospect(o, twin)).await;
    let q = ClientQuery {
        sort: ClientSort::Status,
        ..query()
    };
    assert_sorted(
        &mut s,
        q,
        &["aaron", "alpha", "abel", "bravo", "charlie", "delta"],
        &["delta", "charlie", "bravo", "abel", "alpha", "aaron"],
    )
    .await;
}

/// The tables behind [`SOURCES`], and the activity of each `(client, instant, date)`.
async fn add_activity(s: &mut Set, rows: &[(Id, Option<&str>, Option<&str>)]) {
    exec(
        s.tmp.path(),
        "CREATE TABLE activity_instant (client_id TEXT, at TEXT); \
         CREATE TABLE activity_date (client_id TEXT, day TEXT);",
    )
    .await;
    for &(id, instant, day) in rows {
        for (table, value) in [("activity_instant", instant), ("activity_date", day)] {
            if let Some(value) = value {
                exec(
                    s.tmp.path(),
                    &format!("INSERT INTO {table} VALUES ('{id}', '{value}')"),
                )
                .await;
            }
        }
    }
}

#[tokio::test]
async fn the_last_activity_is_the_greatest_value_and_rows_without_come_last() {
    let mut s = Set::new().await;
    let active = s.active;
    let mut ids = Vec::new();
    for name in ["both", "date", "instant", "none", "nothing", "tie"] {
        ids.push(s.person(name, |o| client(o, active)).await);
    }
    add_activity(
        &mut s,
        &[
            // The instant of the day after beats the date; an older instant of the same source does not count.
            (ids[0], Some("2026-03-05T08:00:00.000Z"), Some("2026-03-04")),
            (ids[0], Some("2026-01-01T00:00:00.000Z"), None),
            (ids[1], None, Some("2026-05-01")),
            (ids[2], Some("2026-02-01T10:00:00.000Z"), None),
            (ids[5], None, Some("2026-05-01")),
        ],
    )
    .await;
    let q = ClientQuery {
        sort: ClientSort::LastActivity,
        activity_sources: SOURCES,
        ..query()
    };
    assert_sorted(
        &mut s,
        q.clone(),
        &["instant", "both", "date", "tie", "none", "nothing"],
        &["tie", "date", "both", "instant", "nothing", "none"],
    )
    .await;
    let found: Vec<_> = s
        .page(&q)
        .await
        .rows
        .into_iter()
        .map(|r| r.last_activity)
        .collect();
    let found: Vec<Option<&str>> = found.iter().map(Option::as_deref).collect();
    assert_eq!(
        found,
        [
            Some("2026-02-01T10:00:00.000Z"),
            Some("2026-03-05T08:00:00.000Z"),
            Some("2026-05-01"),
            Some("2026-05-01"),
            None,
            None
        ]
    );
    // One source alone, which `max` would read as an aggregate.
    let one = ClientQuery {
        activity_sources: &SOURCES[1..],
        ..q
    };
    let page = s.page(&one).await;
    assert_eq!(page.total, 6);
    assert_eq!(page.rows[0].last_activity.as_deref(), Some("2026-03-04"));
    assert_eq!(page.rows[3].last_activity, None);
}

#[tokio::test]
async fn pages_are_stable_when_the_sort_values_tie() {
    let mut s = Set::new().await;
    let new = s.new;
    let mut ids = Vec::new();
    for _ in 0..7 {
        ids.push(s.person("same", |o| prospect(o, new)).await);
    }
    ids.sort();
    for sort in [
        ClientSort::Name,
        ClientSort::Status,
        ClientSort::LastActivity,
    ] {
        for direction in [Direction::Asc, Direction::Desc] {
            let mut seen = Vec::new();
            for offset in [0, 3, 6] {
                let q = ClientQuery {
                    sort,
                    direction,
                    offset,
                    limit: 3,
                    ..query()
                };
                let page = s.page(&q).await;
                assert_eq!(page.total, 7);
                seen.extend(page.rows.iter().map(|r| r.id));
            }
            if direction == Direction::Desc {
                seen.reverse();
            }
            assert_eq!(seen, ids, "{sort:?} {direction:?}");
        }
    }
    let secret = ClientQuery {
        words: vec!["secretword".into()],
        ..query()
    };
    assert!(!format!("{secret:?}").contains("secretword"));
}

#[tokio::test]
async fn prospects_are_counted_per_status_by_position() {
    let mut s = Set::new().await;
    let later = add_value(&mut s.c, "prospect_status", Some("open"), 3).await;
    let earlier = add_value(&mut s.c, "prospect_status", Some("open"), 2).await;
    add_value(&mut s.c, "prospect_status", Some("open"), 4).await;
    let (new, lost, active) = (s.new, s.lost, s.active);
    for (name, status) in [("a", later), ("b", earlier), ("c", later), ("d", new)] {
        s.person(name, |o| prospect(o, status)).await;
    }
    s.person("lost", |o| ClientRow {
        lost_reason: Some("x".into()),
        ..prospect(o, lost)
    })
    .await;
    s.person("archived", |o| ClientRow {
        archived_at: Some(at(T0)),
        ..prospect(o, new)
    })
    .await;
    // A client keeps the status it was converted with.
    s.person("client", |o| ClientRow {
        prospect_status_id: Some(new),
        converted_at: Some(at(T0)),
        ..client(o, active)
    })
    .await;

    let mut counts = async |semantic| {
        let rows = clients::prospect_counts(&mut s.c, semantic).await.unwrap();
        rows.into_iter()
            .map(|(status, count)| (status.id, count))
            .collect::<Vec<_>>()
    };
    assert_eq!(counts("open").await, [(new, 1), (earlier, 1), (later, 2)]);
    assert_eq!(counts("lost").await, [(lost, 1)]);
    assert_eq!(counts("converted").await, []);
}
