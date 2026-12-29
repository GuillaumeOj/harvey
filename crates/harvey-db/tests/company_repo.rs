//! `harvey_db::repos::company`: round trip, list and search, on the latest schema.

mod common;

use common::*;
use harvey_db::DbError;
use harvey_db::id::{Id, SEEDED_USER_ID};
use harvey_db::repos::company::{
    self as companies, Archived, CompanyPage, CompanyQuery, CompanyRow, CompanySort, Direction,
    REGISTERED_ADDRESS_LABEL,
};
use harvey_db::repos::contact_point::{self as points, ContactPointRow, Owner};
use harvey_db::time::UtcInstant;
use sqlx::SqliteConnection;

const T0: &str = "2026-01-01T00:00:00.000Z";

fn at(text: &str) -> UtcInstant {
    text.parse().unwrap()
}

fn company(name: &str) -> CompanyRow {
    CompanyRow {
        id: Id::new(),
        name: name.into(),
        legal_form: None,
        siren: None,
        siret: None,
        vat_number: None,
        website: None,
        notes_json: None,
        notes_text: None,
        search_name: name.into(),
        archived_at: None,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

async fn add(c: &mut SqliteConnection, row: CompanyRow) -> Id {
    companies::insert(c, &row).await.unwrap();
    row.id
}

fn point(owner: Id, kind: &str, value: &str) -> ContactPointRow {
    let address = kind == "address";
    ContactPointRow {
        id: Id::new(),
        owner: Owner::Company(owner),
        kind: kind.into(),
        label: None,
        value: (!address).then(|| value.into()),
        value_key: matches!(kind, "email" | "phone").then(|| value.into()),
        address_line1: None,
        address_line2: None,
        postal_code: None,
        city: address.then(|| value.into()),
        country: address.then(|| "FR".into()),
        is_primary: false,
        position: 0,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

async fn add_point(c: &mut SqliteConnection, row: ContactPointRow) {
    points::insert(c, &row).await.unwrap();
}

fn query(words: &[&str]) -> CompanyQuery {
    CompanyQuery {
        words: words.iter().map(|w| (*w).to_owned()).collect(),
        phone_digits: Vec::new(),
        number: None,
        legal_forms: Vec::new(),
        archived: Archived::Exclude,
        sort: CompanySort::Name,
        direction: Direction::Asc,
        offset: 0,
        limit: 100,
    }
}

async fn page(c: &mut SqliteConnection, q: &CompanyQuery) -> CompanyPage {
    companies::list(c, q).await.unwrap()
}

/// The names of the page, in its order; `total` must count them.
async fn found(c: &mut SqliteConnection, q: &CompanyQuery) -> Vec<String> {
    let page = page(c, q).await;
    assert_eq!(page.total, i64::try_from(page.rows.len()).unwrap());
    page.rows.into_iter().map(|r| r.name).collect()
}

fn full(name: &str) -> CompanyRow {
    CompanyRow {
        legal_form: Some("SAS".into()),
        siren: Some("732829320".into()),
        siret: Some("73282932000074".into()),
        vat_number: Some("FR44732829320".into()),
        website: Some("https://secretsite.fr".into()),
        notes_json: Some("[\"Secretnote\"]".into()),
        notes_text: Some("Secretnote".into()),
        ..company(name)
    }
}

#[tokio::test]
async fn round_trips_through_get_update_names_and_delete() {
    let (_tmp, mut c) = latest().await;
    let mut row = full("Société Générale");
    companies::insert(&mut c, &row).await.unwrap();
    assert!(companies::get(&mut c, row.id).await.unwrap() == Some(row.clone()));

    let created_at = row.created_at;
    row.name = "Autre".into();
    row.search_name = "autre".into();
    row.legal_form = None;
    row.siren = None;
    row.siret = None;
    row.vat_number = None;
    row.website = None;
    row.notes_json = None;
    row.notes_text = None;
    row.archived_at = Some(at("2026-02-01T00:00:00.000Z"));
    row.updated_at = at("2026-02-01T00:00:00.000Z");
    row.created_at = row.updated_at; // never written
    companies::update(&mut c, &row).await.unwrap();
    row.created_at = created_at;
    assert!(companies::get(&mut c, row.id).await.unwrap() == Some(row.clone()));

    assert!(companies::names(&mut c, &[]).await.unwrap().is_empty());
    let other = add(&mut c, company("b")).await;
    let mut names = companies::names(&mut c, &[row.id, other, Id::new()])
        .await
        .unwrap();
    names.sort_by(|a, b| a.name.cmp(&b.name));
    let names: Vec<_> = names
        .iter()
        .map(|n| (n.id, n.name.as_str(), n.archived_at))
        .collect();
    assert_eq!(
        names,
        [(row.id, "Autre", row.archived_at), (other, "b", None)]
    );

    assert!(companies::delete(&mut c, row.id).await.unwrap());
    assert!(!companies::delete(&mut c, row.id).await.unwrap());
    assert!(companies::get(&mut c, row.id).await.unwrap().is_none());
    assert_eq!(
        companies::update(&mut c, &row).await,
        Err(DbError::RowNotFound)
    );
    add_point(&mut c, point(other, "other", "x")).await;
    assert!(
        companies::delete(&mut c, other)
            .await
            .unwrap_err()
            .is_foreign_key()
    );
}

#[tokio::test]
async fn paging_is_stable_when_the_sort_values_tie() {
    let (_tmp, mut c) = latest().await;
    let mut ids = Vec::new();
    for _ in 0..7 {
        ids.push(add(&mut c, company("same")).await);
    }
    ids.sort();
    for sort in [
        CompanySort::Name,
        CompanySort::Created,
        CompanySort::Updated,
    ] {
        for direction in [Direction::Asc, Direction::Desc] {
            let mut seen = Vec::new();
            for offset in [0, 3, 6] {
                let q = CompanyQuery {
                    sort,
                    direction,
                    offset,
                    limit: 3,
                    ..query(&[])
                };
                let p = page(&mut c, &q).await;
                assert_eq!(p.total, 7);
                seen.extend(p.rows.iter().map(|r| r.id));
            }
            if direction == Direction::Desc {
                seen.reverse();
            }
            assert_eq!(seen, ids, "{sort:?} {direction:?}");
        }
    }
}

#[tokio::test]
async fn sorts_by_the_chosen_column_and_filters_archived() {
    let (_tmp, mut c) = latest().await;
    for (name, created, updated, archived) in
        [("b", 1, 3, false), ("c", 2, 1, false), ("a", 3, 2, true)]
    {
        let day = |d: u32| at(&format!("2026-01-0{d}T00:00:00.000Z"));
        let row = CompanyRow {
            created_at: day(created),
            updated_at: day(updated),
            archived_at: archived.then(|| day(4)),
            ..company(name)
        };
        add(&mut c, row).await;
    }
    for (sort, expected) in [
        (CompanySort::Name, ["a", "b", "c"]),
        (CompanySort::Created, ["b", "c", "a"]),
        (CompanySort::Updated, ["c", "a", "b"]),
    ] {
        let all = |direction| CompanyQuery {
            sort,
            direction,
            archived: Archived::Include,
            ..query(&[])
        };
        assert_eq!(found(&mut c, &all(Direction::Asc)).await, expected);
        let mut reversed = found(&mut c, &all(Direction::Desc)).await;
        reversed.reverse();
        assert_eq!(reversed, expected);
    }
    assert_eq!(found(&mut c, &query(&[])).await, ["b", "c"]);
    let only = CompanyQuery {
        archived: Archived::Only,
        ..query(&[])
    };
    assert_eq!(found(&mut c, &only).await, ["a"]);
}

#[tokio::test]
async fn filters_on_any_of_the_legal_forms() {
    let (_tmp, mut c) = latest().await;
    for (name, form) in [
        ("a", Some("SAS")),
        ("b", Some("Sarl")),
        ("c", Some("SA")),
        ("d", None),
    ] {
        let row = CompanyRow {
            legal_form: form.map(Into::into),
            ..company(name)
        };
        add(&mut c, row).await;
    }
    let forms = |forms: &[&str], words: &[&str]| CompanyQuery {
        legal_forms: forms.iter().map(|f| (*f).to_owned()).collect(),
        ..query(words)
    };
    let cases: [(&[&str], &[&str]); 5] = [
        (&[], &["a", "b", "c", "d"]),
        (&["sas"], &["a"]),
        (&["SARL", "sa"], &["b", "c"]),
        (&["S%"], &[]),
        (&["') OR 1=1 --"], &[]),
    ];
    for (wanted, expected) in cases {
        assert_eq!(
            found(&mut c, &forms(wanted, &[])).await,
            expected,
            "{wanted:?}"
        );
    }
    // With a search, both apply.
    assert_eq!(found(&mut c, &forms(&["sas", "sa"], &["c"])).await, ["c"]);
}

#[tokio::test]
async fn search_matches_names_emails_identifiers_and_phones() {
    let (_tmp, mut c) = latest().await;
    let acme = add(
        &mut c,
        CompanyRow {
            search_name: "acme conseil 12".into(),
            siren: Some("732829320".into()),
            siret: Some("73282932000074".into()),
            ..company("acme")
        },
    )
    .await;
    add(&mut c, company("beta")).await;
    add_point(&mut c, point(acme, "email", "contact@cabinet42.fr")).await;
    add_point(&mut c, point(acme, "phone", "0612345678")).await;
    add_point(&mut c, point(acme, "other", "matrix")).await;

    let words: [(&[&str], bool); 10] = [
        (&["acme", "conseil"], true),
        (&["cabinet42"], true),
        (&["acme", "cabinet"], true),
        // Three digits or more are looked for in the SIREN and the SIRET.
        (&["829"], true),
        (&["00007"], true),
        (&["acme", "732"], true),
        // Two are not, nor is a word that is not all digits.
        (&["93"], false),
        (&["a829"], false),
        (&["acme", "beta"], false),
        (&["matrix"], false),
    ];
    for (words, matches) in words {
        let want: &[&str] = if matches { &["acme"] } else { &[] };
        assert_eq!(found(&mut c, &query(words)).await, want, "{words:?}");
    }
    // Two digits are still found in a name.
    assert_eq!(found(&mut c, &query(&["12"])).await, ["acme"]);

    let number = |words: &[&str], number: &str| CompanyQuery {
        number: Some(number.into()),
        ..query(words)
    };
    for q in [
        number(&["732", "829", "320"], "732829320"),
        number(&["999"], "32000074"),
    ] {
        assert_eq!(found(&mut c, &q).await, ["acme"]);
    }
    assert!(found(&mut c, &number(&["999"], "999")).await.is_empty());

    let phone = |digits: &[&str]| CompanyQuery {
        phone_digits: digits.iter().map(|d| (*d).to_owned()).collect(),
        ..query(&["999"])
    };
    assert_eq!(found(&mut c, &phone(&["99", "345678"])).await, ["acme"]);
    assert!(found(&mut c, &phone(&["99"])).await.is_empty());

    let empty = CompanyQuery {
        phone_digits: vec![String::new()],
        number: Some(String::new()),
        ..query(&[""])
    };
    assert_eq!(found(&mut c, &empty).await, ["acme", "beta"]);
}

#[tokio::test]
async fn search_takes_wildcards_and_quotes_as_text() {
    let (_tmp, mut c) = latest().await;
    for name in ["100% sur", "a_b", "back\\slash", "l'oie", "plain"] {
        add(&mut c, company(name)).await;
    }
    for (word, expected) in [
        ("%", "100% sur"),
        ("_", "a_b"),
        ("\\", "back\\slash"),
        ("'", "l'oie"),
    ] {
        assert_eq!(found(&mut c, &query(&[word])).await, [expected], "{word}");
    }
    let injection = CompanyQuery {
        phone_digits: vec!["' OR 1=1 --".into()],
        number: Some("' OR 1=1 --".into()),
        ..query(&["' OR 1=1 --"])
    };
    assert!(found(&mut c, &injection).await.is_empty());
}

#[tokio::test]
async fn the_city_is_that_of_the_registered_else_primary_else_first_address() {
    let (_tmp, mut c) = latest().await;
    let registered = Some(REGISTERED_ADDRESS_LABEL);
    // (label, primary, position, city)
    type Address = (Option<&'static str>, bool, i64, &'static str);
    let cases: [(&str, &[Address], Option<&str>); 5] = [
        ("none", &[], None),
        (
            "first",
            &[
                (None, false, 1, "Second"),
                (Some("Dépôt"), false, 0, "First"),
            ],
            Some("First"),
        ),
        (
            "primary",
            &[(None, false, 0, "First"), (None, true, 1, "Primary")],
            Some("Primary"),
        ),
        (
            "registered",
            &[
                (None, true, 0, "Primary"),
                (registered, false, 1, "Registered"),
            ],
            Some("Registered"),
        ),
        // The first registered one by position counts, primary or not.
        (
            "two",
            &[
                (registered, true, 1, "Later"),
                (registered, false, 0, "Earlier"),
            ],
            Some("Earlier"),
        ),
    ];
    for (name, addresses, _) in cases {
        let id = add(&mut c, company(name)).await;
        for &(label, is_primary, position, city) in addresses {
            let row = ContactPointRow {
                label: label.map(Into::into),
                is_primary,
                position,
                ..point(id, "address", city)
            };
            add_point(&mut c, row).await;
        }
    }
    let rows = page(&mut c, &query(&[])).await.rows;
    for (name, _, city) in cases {
        let row = rows.iter().find(|r| r.name == name).unwrap();
        assert_eq!(row.city.as_deref(), city, "{name}");
    }
}

#[tokio::test]
async fn a_list_row_has_the_columns_and_the_primary_else_first_email_and_phone() {
    let (_tmp, mut c) = latest().await;
    let row = full("a");
    let id = add(&mut c, row.clone()).await;
    add(&mut c, company("b")).await;
    for (kind, value, position, is_primary) in [
        ("email", "second@x.fr", 1, false),
        ("email", "first@x.fr", 0, false),
        ("phone", "01", 0, false),
        ("phone", "02", 1, true),
    ] {
        let point = ContactPointRow {
            position,
            is_primary,
            ..point(id, kind, value)
        };
        add_point(&mut c, point).await;
    }
    let rows = page(&mut c, &query(&[])).await.rows;
    let a = &rows[0];
    assert_eq!((a.id, a.name.as_str()), (row.id, "a"));
    assert_eq!((&a.legal_form, &a.siren), (&row.legal_form, &row.siren));
    assert_eq!(
        (a.archived_at, a.created_at, a.updated_at),
        (None, row.created_at, row.updated_at)
    );
    assert_eq!(a.email.as_deref(), Some("first@x.fr"));
    assert_eq!(a.phone.as_deref(), Some("02"));
    assert_eq!((&rows[1].email, &rows[1].phone), (&None, &None));
}

#[tokio::test]
async fn debug_shows_no_field_value() {
    let (_tmp, mut c) = latest().await;
    let row = CompanyRow {
        legal_form: Some("Secretform".into()),
        ..full("Secretname")
    };
    companies::insert(&mut c, &row).await.unwrap();
    let address = ContactPointRow {
        label: Some("Secretlabel".into()),
        ..point(row.id, "address", "Secretcity")
    };
    add_point(&mut c, address).await;
    add_point(&mut c, point(row.id, "email", "secret@mail.fr")).await;
    let q = CompanyQuery {
        phone_digits: vec!["0612345678".into()],
        number: Some("732829320".into()),
        legal_forms: vec!["Secretform".into()],
        ..query(&["ecret"])
    };
    let found = page(&mut c, &q).await;
    assert_eq!(found.total, 1);
    let names = companies::names(&mut c, &[row.id]).await.unwrap();

    let text = format!("{row:?} {q:?} {found:?} {:?} {names:?}", found.rows);
    for value in [
        "ecret",
        "732829320",
        "73282932000074",
        "0612345678",
        "mail.fr",
    ] {
        assert!(!text.contains(value), "{value} in {text}");
    }
    assert!(text.contains(&row.id.to_string()), "{text}");
}
