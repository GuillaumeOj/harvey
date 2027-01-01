//! `harvey_db::repos::matter::list`: the joins, every filter and the five sorts.

mod common;

use common::*;
use harvey_db::id::Id;
use harvey_db::repos::client::{self as clients, Owner};
use harvey_db::repos::matter::{
    self as matters, Archived, Direction, MatterPage, MatterQuery, MatterRow, MatterSort,
};
use harvey_db::repos::{company as companies, person as persons};
use sqlx::SqliteConnection;

fn query() -> MatterQuery {
    MatterQuery {
        client_id: None,
        words: Vec::new(),
        status_ids: Vec::new(),
        semantics: Vec::new(),
        practice_area_ids: Vec::new(),
        archived: Archived::Exclude,
        sort: MatterSort::Reference,
        direction: Direction::Asc,
        offset: 0,
        limit: 100,
    }
}

/// The values the matters of [`Set`] use, and two clients: the person `zola` and the company `acme`.
struct Set {
    tmp: tempfile::TempDir,
    c: SqliteConnection,
    open: Id,
    waiting: Id,
    closed: Id,
    family: Id,
    business: Id,
    zola: Id,
    acme: Id,
}

impl Set {
    async fn new() -> Self {
        let (tmp, mut c) = latest().await;
        // Positions are the reverse of the order of creation: a sort by id would not pass for a sort by position.
        let closed = add_value(&mut c, "matter_status", Some("closed"), 2).await;
        let waiting = add_value(&mut c, "matter_status", Some("open"), 1).await;
        let open = add_value(&mut c, "matter_status", Some("open"), 0).await;
        let family = add_value(&mut c, "practice_area", None, 0).await;
        let business = add_value(&mut c, "practice_area", None, 1).await;
        let status = add_value(&mut c, "client_status", Some("active"), 0).await;
        let mut contact = person("Zola", "zola emile");
        contact.first_name = Some("Émile".into());
        persons::insert(&mut c, &contact).await.unwrap();
        let zola = client(Owner::Person(contact.id), status);
        clients::insert(&mut c, &zola).await.unwrap();
        let contact = company("acme");
        companies::insert(&mut c, &contact).await.unwrap();
        let acme = client(Owner::Company(contact.id), status);
        clients::insert(&mut c, &acme).await.unwrap();
        Self {
            tmp,
            c,
            open,
            waiting,
            closed,
            family,
            business,
            zola: zola.id,
            acme: acme.id,
        }
    }

    async fn insert(&mut self, row: MatterRow) -> Id {
        matters::insert(&mut self.c, &row).await.unwrap();
        row.id
    }

    async fn page(&mut self, q: &MatterQuery) -> MatterPage {
        matters::list(&mut self.c, q).await.unwrap()
    }

    /// The references of the page, in its order; `total` must count them.
    async fn found(&mut self, q: &MatterQuery) -> Vec<String> {
        let page = self.page(q).await;
        assert_eq!(page.total, i64::try_from(page.rows.len()).unwrap());
        page.rows.into_iter().map(|r| r.reference).collect()
    }

    /// | ref | client | title       | status  | area     | opened     |
    /// |-----|--------|-------------|---------|----------|------------|
    /// | R1  | zola   | delta       | closed  | none     | 2026-03-01 |
    /// | R2  | acme   | charlie     | open    | family   | 2026-04-01 |
    /// | R3  | zola   | bravo       | waiting | business | 2026-01-01 |
    /// | R4  | acme   | alpha       | open    | family   | 2026-02-01 |
    /// | R5  | zola   | echo, archived, open, family, 2026-05-01 |
    async fn filled() -> Self {
        let mut s = Self::new().await;
        let (open, waiting, closed) = (s.open, s.waiting, s.closed);
        let (family, business) = (s.family, s.business);
        let (zola, acme) = (s.zola, s.acme);
        for (reference, client_id, title, status, area, opened) in [
            ("R1", zola, "delta", closed, None, "2026-03-01"),
            ("R2", acme, "charlie", open, Some(family), "2026-04-01"),
            ("R3", zola, "bravo", waiting, Some(business), "2026-01-01"),
            ("R4", acme, "alpha", open, Some(family), "2026-02-01"),
            ("R5", zola, "echo", open, Some(family), "2026-05-01"),
        ] {
            s.insert(MatterRow {
                title: title.into(),
                search_title: format!("{title}\n{}", reference.to_lowercase()),
                practice_area_id: area,
                opened_date: opened.parse().unwrap(),
                archived_at: (reference == "R5").then(|| at(T0)),
                ..matter(client_id, status, reference)
            })
            .await;
        }
        s
    }
}

#[tokio::test]
async fn a_row_carries_the_client_and_the_values() {
    let mut s = Set::new().await;
    let (closed, family, zola, acme) = (s.closed, s.family, s.zola, s.acme);
    let row = MatterRow {
        title: "Secrettitle".into(),
        practice_area_id: Some(family),
        closed_at: Some(at("2026-03-04T05:06:07.008Z")),
        updated_at: at("2026-04-01T00:00:00.000Z"),
        ..matter(zola, closed, "B-2")
    };
    s.insert(row.clone()).await;
    let open = s.open;
    s.insert(matter(acme, open, "A-1")).await;
    exec(
        s.tmp.path(),
        &format!("UPDATE ref_value SET active = 0, code = 'FAM' WHERE id = '{family}'"),
    )
    .await;

    let rows = s.page(&query()).await.rows;
    let company = &rows[0];
    assert!(matches!(company.client_owner, Owner::Company(_)));
    assert_eq!(
        (
            company.client_id,
            company.client_first_name.as_deref(),
            company.client_name.as_str()
        ),
        (acme, None, "acme")
    );
    assert!(company.practice_area.is_none());
    assert_eq!(company.closed_at, None);

    let found = &rows[1];
    assert_eq!((found.id, found.client_id), (row.id, zola));
    assert_eq!(
        (found.reference.as_str(), found.title.as_str()),
        ("B-2", "Secrettitle")
    );
    assert!(matches!(found.client_owner, Owner::Person(_)));
    assert_eq!(found.client_first_name.as_deref(), Some("Émile"));
    assert_eq!(found.client_name, "Zola");
    assert_eq!(found.status.id, closed);
    assert_eq!(found.status.semantic.as_deref(), Some("closed"));
    let area = found.practice_area.as_ref().unwrap();
    assert_eq!(
        (area.tag.id, area.code.as_deref(), area.tag.active),
        (family, Some("FAM"), false)
    );
    assert_eq!(found.opened_date, row.opened_date);
    assert_eq!(found.closed_at, row.closed_at);
    assert_eq!(found.archived_at, None);
    assert_eq!(found.updated_at, row.updated_at);
    let text = format!("{found:?} {area:?}");
    for value in ["Secrettitle", "B-2", "Zola", "FAM"] {
        assert!(!text.contains(value), "{value} in {text}");
    }
}

#[tokio::test]
async fn an_empty_database_has_an_empty_page() {
    let (_tmp, mut c) = latest().await;
    let page = matters::list(&mut c, &query()).await.unwrap();
    assert!(page.rows.is_empty());
    assert_eq!(page.total, 0);
}

#[tokio::test]
async fn filters_on_client_and_archived() {
    let mut s = Set::filled().await;
    assert_eq!(s.found(&query()).await, ["R1", "R2", "R3", "R4"]);
    let (zola, acme) = (s.zola, s.acme);
    for (client_id, expected) in [
        (zola, &["R1", "R3"][..]),
        (acme, &["R2", "R4"]),
        (Id::new(), &[]),
    ] {
        let q = MatterQuery {
            client_id: Some(client_id),
            ..query()
        };
        assert_eq!(s.found(&q).await, expected);
    }
    for (archived, expected) in [
        (Archived::Include, &["R1", "R2", "R3", "R4", "R5"][..]),
        (Archived::Only, &["R5"]),
    ] {
        let q = MatterQuery {
            archived,
            ..query()
        };
        assert_eq!(s.found(&q).await, expected);
    }
}

#[tokio::test]
async fn filters_on_status_semantic_and_area() {
    let mut s = Set::filled().await;
    let (open, waiting, closed) = (s.open, s.waiting, s.closed);
    let (family, business, acme) = (s.family, s.business, s.acme);
    let by_status = |status_ids: Vec<Id>| MatterQuery {
        status_ids,
        ..query()
    };
    assert_eq!(s.found(&by_status(vec![open])).await, ["R2", "R4"]);
    assert_eq!(
        s.found(&by_status(vec![waiting, closed])).await,
        ["R1", "R3"]
    );

    let by_semantic = |semantics: &[&str]| MatterQuery {
        semantics: semantics.iter().map(|s| (*s).to_owned()).collect(),
        ..query()
    };
    assert_eq!(s.found(&by_semantic(&["closed"])).await, ["R1"]);
    assert_eq!(s.found(&by_semantic(&["open"])).await, ["R2", "R3", "R4"]);
    assert_eq!(s.found(&by_semantic(&["open", "closed"])).await.len(), 4);

    let by_area = |practice_area_ids: Vec<Id>| MatterQuery {
        practice_area_ids,
        ..query()
    };
    assert_eq!(s.found(&by_area(vec![family])).await, ["R2", "R4"]);
    assert_eq!(
        s.found(&by_area(vec![family, business])).await,
        ["R2", "R3", "R4"]
    );

    // Filters of different kinds add up.
    let q = MatterQuery {
        client_id: Some(acme),
        status_ids: vec![open, closed],
        semantics: vec!["open".into()],
        practice_area_ids: vec![family],
        words: vec!["lph".into()],
        ..query()
    };
    assert_eq!(s.found(&q).await, ["R4"]);
}

#[tokio::test]
async fn searches_every_word_in_the_title_and_the_reference() {
    let mut s = Set::new().await;
    let (open, acme) = (s.open, s.acme);
    for (reference, search_title) in [
        ("A-1", "separation dupont\na-1"),
        ("A-2", "bail dupont\na-2"),
        ("B-1", "separation martin\nb-1"),
    ] {
        s.insert(MatterRow {
            search_title: search_title.into(),
            ..matter(acme, open, reference)
        })
        .await;
    }
    let search = |words: &[&str]| MatterQuery {
        words: words.iter().map(|w| (*w).to_owned()).collect(),
        ..query()
    };
    assert_eq!(s.found(&search(&["separation"])).await, ["A-1", "B-1"]);
    assert_eq!(s.found(&search(&["dupont", "sepa"])).await, ["A-1"]);
    assert_eq!(s.found(&search(&["-1"])).await, ["A-1", "B-1"]);
    assert_eq!(s.found(&search(&[""])).await.len(), 3);
    for none in ["%", "_", "'", "zz"] {
        assert!(s.found(&search(&[none])).await.is_empty(), "{none}");
    }
    let secret = search(&["secretword"]);
    assert!(!format!("{secret:?}").contains("secretword"));
}

#[tokio::test]
async fn sorts_both_ways() {
    let mut s = Set::filled().await;
    // `acme` before `zola`, then the title; `open` (0), `waiting` (1), `closed` (2), then the title.
    for (sort, ascending) in [
        (MatterSort::Reference, ["R1", "R2", "R3", "R4"]),
        (MatterSort::Title, ["R4", "R3", "R2", "R1"]),
        (MatterSort::OpenedDate, ["R3", "R4", "R1", "R2"]),
        (MatterSort::Client, ["R4", "R2", "R3", "R1"]),
        (MatterSort::Status, ["R4", "R2", "R3", "R1"]),
    ] {
        for direction in [Direction::Asc, Direction::Desc] {
            let q = MatterQuery {
                sort,
                direction,
                ..query()
            };
            let mut expected = ascending;
            if direction == Direction::Desc {
                expected.reverse();
            }
            assert_eq!(s.found(&q).await, expected, "{sort:?} {direction:?}");
        }
    }
}

#[tokio::test]
async fn the_title_breaks_a_tie_and_references_sort_as_text() {
    let mut s = Set::new().await;
    let (open, acme) = (s.open, s.acme);
    for (reference, title) in [("2026-9999", "a"), ("2026-10000", "b")] {
        s.insert(MatterRow {
            title: title.into(),
            search_title: title.into(),
            ..matter(acme, open, reference)
        })
        .await;
    }
    assert_eq!(s.found(&query()).await, ["2026-10000", "2026-9999"]);
    // The title goes against the order of creation, which the ids follow.
    s.insert(MatterRow {
        search_title: "0".into(),
        ..matter(acme, open, "C")
    })
    .await;
    for sort in [
        MatterSort::OpenedDate,
        MatterSort::Client,
        MatterSort::Status,
    ] {
        let q = MatterQuery { sort, ..query() };
        assert_eq!(
            s.found(&q).await,
            ["C", "2026-9999", "2026-10000"],
            "{sort:?}"
        );
    }
}

#[tokio::test]
async fn a_title_comes_before_the_longer_ones_that_start_with_it() {
    let mut s = Set::new().await;
    let (open, acme) = (s.open, s.acme);
    // With a space for separator, `divorce z` would come after `divorce martin`.
    for (reference, search_title) in [("A", "divorce martin\na"), ("Z", "divorce\nz")] {
        s.insert(MatterRow {
            search_title: search_title.into(),
            ..matter(acme, open, reference)
        })
        .await;
    }
    let q = MatterQuery {
        sort: MatterSort::Title,
        ..query()
    };
    assert_eq!(s.found(&q).await, ["Z", "A"]);
}

#[tokio::test]
async fn two_clients_of_one_name_are_not_mixed() {
    let mut s = Set::new().await;
    let open = s.open;
    let mut homonyms = Vec::new();
    let status = add_value(&mut s.c, "client_status", Some("active"), 1).await;
    for _ in 0..2 {
        let contact = company("martin");
        companies::insert(&mut s.c, &contact).await.unwrap();
        let row = client(Owner::Company(contact.id), status);
        clients::insert(&mut s.c, &row).await.unwrap();
        homonyms.push(row.id);
    }
    homonyms.sort();
    let (first, second) = (homonyms[0], homonyms[1]);
    for (reference, client_id, title) in [
        ("R1", first, "a"),
        ("R2", second, "b"),
        ("R3", first, "c"),
        ("R4", second, "d"),
    ] {
        s.insert(MatterRow {
            search_title: title.into(),
            ..matter(client_id, open, reference)
        })
        .await;
    }
    for (direction, expected) in [
        (Direction::Asc, ["R1", "R3", "R2", "R4"]),
        (Direction::Desc, ["R4", "R2", "R3", "R1"]),
    ] {
        let q = MatterQuery {
            sort: MatterSort::Client,
            direction,
            ..query()
        };
        assert_eq!(s.found(&q).await, expected);
    }
}

#[tokio::test]
async fn pages_are_stable_when_the_sort_values_tie() {
    let mut s = Set::new().await;
    let (open, acme) = (s.open, s.acme);
    let mut ids = Vec::new();
    for i in 0..7 {
        ids.push(
            s.insert(MatterRow {
                search_title: "same".into(),
                ..matter(acme, open, &format!("R{i}"))
            })
            .await,
        );
    }
    ids.sort();
    for sort in [
        MatterSort::Title,
        MatterSort::OpenedDate,
        MatterSort::Client,
        MatterSort::Status,
    ] {
        for direction in [Direction::Asc, Direction::Desc] {
            let mut seen = Vec::new();
            for offset in [0, 3, 6] {
                let q = MatterQuery {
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
}
