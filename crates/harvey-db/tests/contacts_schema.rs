//! Migration `0004_contacts.sql`: the upgrade from schema v3, the constraints of `person`, `company` and
//! `contact_point`, and `harvey_db::repos::{person, contact_point}`.

mod common;

use common::*;
use harvey_db::id::{Id, SEEDED_USER_ID};
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::contact_point::{self as points, ContactPointRow, Owner};
use harvey_db::repos::person::{
    self as persons, Archived, Direction, PersonPage, PersonQuery, PersonRow, PersonSort,
};
use harvey_db::repos::rich_text;
use harvey_db::time::UtcInstant;
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;

const T0: &str = "2026-01-01T00:00:00.000Z";

fn at(text: &str) -> UtcInstant {
    text.parse().unwrap()
}

fn person(last_name: &str, search_name: &str) -> PersonRow {
    PersonRow {
        id: Id::new(),
        civility: None,
        first_name: None,
        last_name: last_name.into(),
        birth_date: None,
        birth_place: None,
        nationality: None,
        profession: None,
        notes_json: None,
        notes_text: None,
        search_name: search_name.into(),
        archived_at: None,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

fn point(owner: Owner, kind: &str, value: &str) -> ContactPointRow {
    let address = kind == "address";
    ContactPointRow {
        id: Id::new(),
        owner,
        kind: kind.into(),
        label: None,
        value: (!address).then(|| value.into()),
        value_key: matches!(kind, "email" | "phone").then(|| value.into()),
        address_line1: address.then(|| value.into()),
        address_line2: None,
        postal_code: None,
        city: None,
        country: address.then(|| "FR".into()),
        is_primary: false,
        position: 0,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

async fn add_person(c: &mut SqliteConnection, search_name: &str) -> Id {
    let row = person(search_name, search_name);
    persons::insert(c, &row).await.unwrap();
    row.id
}

async fn add_company(c: &mut SqliteConnection) -> Id {
    let id = Id::new();
    sqlx::query(
        "INSERT INTO company (id, name, search_name, created_at, updated_at, created_by, updated_by) \
         VALUES (?, 'ACME', 'acme', ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(T0)
    .bind(T0)
    .bind(SEEDED_USER_ID)
    .bind(SEEDED_USER_ID)
    .execute(c)
    .await
    .unwrap();
    id
}

async fn add_point(c: &mut SqliteConnection, row: ContactPointRow) -> Id {
    points::insert(c, &row).await.unwrap();
    row.id
}

fn code(result: Result<impl std::fmt::Debug, DbError>) -> i32 {
    match result {
        Err(DbError::Sqlite { code, .. }) => code,
        other => panic!("not refused: {other:?}"),
    }
}

const CHECK: i32 = 275;
const FOREIGN_KEY: i32 = 787;
const UNIQUE: i32 = 2067;

#[tokio::test]
async fn upgrades_from_schema_v3() {
    let tmp = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(tmp.path()), 3, MIGRATIONS)
        .await
        .unwrap();
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: 3,
            to: LATEST_SCHEMA_VERSION,
            applied: (4..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    db.close().await;
}

#[tokio::test]
async fn migrating_from_empty_creates_the_tables_and_indexes() {
    let (tmp, mut c) = latest().await;
    let (version, names) = observe(tmp.path()).await;
    assert_eq!(version, LATEST_SCHEMA_VERSION);
    for name in [
        "person",
        "company",
        "contact_point",
        "ix_person_search_name_id",
        "ix_person_created_at_id",
        "ix_person_updated_at_id",
        "ix_company_search_name_id",
        "ux_contact_point_person_id_kind",
        "ux_contact_point_company_id_kind",
        "ix_contact_point_person_id_position",
        "ix_contact_point_company_id_position",
        "ix_contact_point_kind_value_key",
    ] {
        assert!(names.iter().any(|n| n == name), "{name} in {names:?}");
    }
    let defaults: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pragma_table_info('contact_point') WHERE dflt_value IS NOT NULL",
    )
    .fetch_one(&mut c)
    .await
    .unwrap();
    assert_eq!(defaults, 0);
}

#[tokio::test]
async fn a_point_has_exactly_one_owner() {
    let (_tmp, mut c) = latest().await;
    let person_id = add_person(&mut c, "a").await;
    let company_id = add_company(&mut c).await;
    add_point(&mut c, point(Owner::Person(person_id), "email", "a@b.fr")).await;
    add_point(&mut c, point(Owner::Company(company_id), "email", "a@b.fr")).await;

    for set in [
        format!("company_id = '{company_id}' WHERE person_id IS NOT NULL"),
        "person_id = NULL WHERE person_id IS NOT NULL".to_owned(),
    ] {
        let msg = refused(&mut c, &format!("UPDATE contact_point SET {set}")).await;
        assert!(msg.contains("ck_contact_point_owner"), "{set}: {msg}");
    }
    let unknown = point(Owner::Person(Id::new()), "email", "a@b.fr");
    assert_eq!(code(points::insert(&mut c, &unknown).await), FOREIGN_KEY);
}

#[tokio::test]
async fn one_primary_per_owner_and_kind() {
    let (_tmp, mut c) = latest().await;
    let owners = [
        Owner::Person(add_person(&mut c, "a").await),
        Owner::Company(add_company(&mut c).await),
    ];
    for owner in owners {
        let primary = |kind: &str| ContactPointRow {
            is_primary: true,
            ..point(owner, kind, "x")
        };
        add_point(&mut c, primary("email")).await;
        add_point(&mut c, primary("phone")).await;
        add_point(&mut c, point(owner, "email", "y")).await;
        assert_eq!(
            code(points::insert(&mut c, &primary("email")).await),
            UNIQUE
        );
    }
    let other = Owner::Person(add_person(&mut c, "b").await);
    let row = ContactPointRow {
        is_primary: true,
        ..point(other, "email", "z")
    };
    add_point(&mut c, row).await;
}

#[tokio::test]
async fn malformed_shapes_are_refused() {
    let (_tmp, mut c) = latest().await;
    let owner = Owner::Person(add_person(&mut c, "a").await);
    let email = point(owner, "email", "a@b.fr");
    let address = point(owner, "address", "1 rue A");
    let set = |base: &ContactPointRow, f: fn(&mut ContactPointRow)| {
        let mut row = base.clone();
        f(&mut row);
        row
    };
    let cases = [
        set(&address, |r| r.country = None),
        set(&address, |r| r.value = Some("v".into())),
        set(&address, |r| r.value_key = Some("v".into())),
        set(&address, |r| r.country = Some("fr".into())),
        set(&address, |r| r.address_line1 = Some(String::new())),
        set(&address, |r| r.address_line2 = Some("x".repeat(201))),
        set(&address, |r| r.postal_code = Some("1".repeat(21))),
        set(&address, |r| r.city = Some("x".repeat(101))),
        set(&email, |r| r.value = None),
        set(&email, |r| r.value = Some("x".repeat(255))),
        set(&email, |r| r.address_line1 = Some("l".into())),
        set(&email, |r| r.address_line2 = Some("l".into())),
        set(&email, |r| r.postal_code = Some("1".into())),
        set(&email, |r| r.city = Some("c".into())),
        set(&email, |r| r.country = Some("FR".into())),
        set(&email, |r| r.label = Some("x".repeat(101))),
        set(&email, |r| r.kind = "fax".into()),
        set(&email, |r| r.position = -1),
        set(&email, |r| {
            r.kind = "phone".into();
            r.value = Some("1".repeat(51));
        }),
        set(&email, |r| {
            r.kind = "other".into();
            r.value_key = None;
            r.value = Some("x".repeat(501));
        }),
    ];
    for (i, row) in cases.iter().enumerate() {
        assert_eq!(code(points::insert(&mut c, row).await), CHECK, "case {i}");
    }
    add_point(&mut c, email).await;
    add_point(&mut c, address).await;
    let msg = refused(&mut c, "UPDATE contact_point SET is_primary = 2").await;
    assert!(msg.contains("ck_contact_point_is_primary"), "{msg}");
}

#[tokio::test]
async fn person_constraints_refuse_bad_values() {
    let (_tmp, mut c) = latest().await;
    add_person(&mut c, "a").await;
    let long = |n: usize| "x".repeat(n);
    for (name, set) in [
        ("civility", "civility = 'mr'".to_owned()),
        ("first_name", "first_name = ''".into()),
        ("first_name", format!("first_name = '{}'", long(101))),
        ("last_name", "last_name = ''".into()),
        ("last_name", format!("last_name = '{}'", long(101))),
        ("birth_date", "birth_date = '1/2/2000'".into()),
        ("birth_date", "birth_date = '2000-1-02'".into()),
        ("birth_place", format!("birth_place = '{}'", long(201))),
        ("nationality", format!("nationality = '{}'", long(101))),
        ("profession", format!("profession = '{}'", long(201))),
        ("notes_json", "notes_json = '['".into()),
    ] {
        let msg = refused(&mut c, &format!("UPDATE person SET {set}")).await;
        assert!(msg.contains(&format!("ck_person_{name}")), "{set}: {msg}");
    }
}

#[tokio::test]
async fn company_constraints_refuse_bad_values() {
    let (_tmp, mut c) = latest().await;
    add_company(&mut c).await;
    let long = |n: usize| "x".repeat(n);
    for (name, set) in [
        ("name", "name = ''".to_owned()),
        ("name", format!("name = '{}'", long(201))),
        ("legal_form", format!("legal_form = '{}'", long(101))),
        ("siren", "siren = '12345678'".into()),
        ("siren", "siren = '12345678A'".into()),
        ("siret", "siret = '1234567890123'".into()),
        ("vat_number", "vat_number = 'FR1'".into()),
        ("vat_number", "vat_number = 'F1234'".into()),
        ("vat_number", "vat_number = 'FRab'".into()),
        ("vat_number", format!("vat_number = 'FR{}'", "1".repeat(13))),
        ("website", format!("website = '{}'", long(2049))),
        ("notes_json", "notes_json = '{'".into()),
    ] {
        let msg = refused(&mut c, &format!("UPDATE company SET {set}")).await;
        assert!(msg.contains(&format!("ck_company_{name}")), "{set}: {msg}");
    }
    sqlx::query(
        "UPDATE company SET siren = '732829320', siret = '73282932000074', vat_number = 'DEAB'",
    )
    .execute(&mut c)
    .await
    .unwrap();
}

#[tokio::test]
async fn an_owner_with_points_cannot_be_deleted() {
    let (_tmp, mut c) = latest().await;
    let person_id = add_person(&mut c, "a").await;
    let company_id = add_company(&mut c).await;
    let owner = Owner::Person(person_id);
    let id = add_point(&mut c, point(owner, "email", "a@b.fr")).await;
    add_point(&mut c, point(Owner::Company(company_id), "email", "a@b.fr")).await;

    assert_eq!(code(persons::delete(&mut c, person_id).await), FOREIGN_KEY);
    let msg = refused(&mut c, "DELETE FROM company").await;
    assert!(msg.contains("FOREIGN KEY"), "{msg}");

    assert!(points::delete(&mut c, owner, id).await.unwrap());
    assert!(persons::delete(&mut c, person_id).await.unwrap());
    assert!(!persons::delete(&mut c, person_id).await.unwrap());
    assert!(persons::get(&mut c, person_id).await.unwrap().is_none());
}

#[tokio::test]
async fn person_round_trips_through_get_and_update() {
    let (_tmp, mut c) = latest().await;
    let mut row = PersonRow {
        civility: Some("madame".into()),
        first_name: Some("Élodie".into()),
        birth_date: Some("1980-02-29".parse().unwrap()),
        birth_place: Some("Lyon".into()),
        nationality: Some("française".into()),
        profession: Some("avocate".into()),
        notes_json: Some("[]".into()),
        notes_text: Some("note".into()),
        ..person("Dupont", "dupont elodie")
    };
    persons::insert(&mut c, &row).await.unwrap();
    assert!(persons::get(&mut c, row.id).await.unwrap() == Some(row.clone()));

    let created_at = row.created_at;
    row.first_name = None;
    row.birth_date = None;
    row.archived_at = Some(at("2026-02-01T00:00:00.000Z"));
    row.updated_at = at("2026-02-01T00:00:00.000Z");
    row.created_at = row.updated_at; // never written
    persons::update(&mut c, &row).await.unwrap();
    row.created_at = created_at;
    assert!(persons::get(&mut c, row.id).await.unwrap() == Some(row.clone()));

    row.id = Id::new();
    assert_eq!(
        persons::update(&mut c, &row).await,
        Err(DbError::RowNotFound)
    );
}

#[tokio::test]
async fn contact_points_are_scoped_to_their_owner() {
    let (_tmp, mut c) = latest().await;
    let person_id = add_person(&mut c, "a").await;
    let company_id = add_company(&mut c).await;
    for owner in [Owner::Person(person_id), Owner::Company(company_id)] {
        let stranger = Owner::Person(Id::new());
        let second = add_point(
            &mut c,
            ContactPointRow {
                position: 1,
                ..point(owner, "phone", "0612345678")
            },
        )
        .await;
        let mut first = ContactPointRow {
            is_primary: true,
            label: Some("Bureau".into()),
            ..point(owner, "address", "1 rue A")
        };
        points::insert(&mut c, &first).await.unwrap();

        let ids: Vec<Id> = points::list(&mut c, owner)
            .await
            .unwrap()
            .iter()
            .map(|p| p.id)
            .collect();
        assert_eq!(ids, [first.id, second]);
        assert!(points::get(&mut c, owner, first.id).await.unwrap() == Some(first.clone()));
        assert!(
            points::get(&mut c, stranger, first.id)
                .await
                .unwrap()
                .is_none()
        );

        first.city = Some("Lyon".into());
        first.position = 2;
        points::update(&mut c, &first).await.unwrap();
        assert!(points::get(&mut c, owner, first.id).await.unwrap() == Some(first.clone()));
        let foreign = ContactPointRow {
            owner: stranger,
            ..first.clone()
        };
        assert_eq!(
            points::update(&mut c, &foreign).await,
            Err(DbError::RowNotFound)
        );

        points::unset_primary(&mut c, stranger, first.id)
            .await
            .unwrap();
        assert!(
            points::get(&mut c, owner, first.id)
                .await
                .unwrap()
                .unwrap()
                .is_primary
        );
        points::unset_primary(&mut c, owner, first.id)
            .await
            .unwrap();
        assert!(
            !points::get(&mut c, owner, first.id)
                .await
                .unwrap()
                .unwrap()
                .is_primary
        );

        assert!(!points::delete(&mut c, stranger, first.id).await.unwrap());
        assert!(points::delete(&mut c, owner, first.id).await.unwrap());
        assert_eq!(points::list(&mut c, owner).await.unwrap().len(), 1);
    }
}

fn query(words: &[&str]) -> PersonQuery {
    PersonQuery {
        words: words.iter().map(|w| (*w).to_owned()).collect(),
        phone_digits: Vec::new(),
        archived: Archived::Exclude,
        sort: PersonSort::Name,
        direction: Direction::Asc,
        offset: 0,
        limit: 100,
    }
}

async fn page(c: &mut SqliteConnection, q: &PersonQuery) -> PersonPage {
    persons::list(c, q).await.unwrap()
}

/// The last names of the page, which the fixtures set to the search name.
async fn names(c: &mut SqliteConnection, q: &PersonQuery) -> Vec<String> {
    page(c, q)
        .await
        .rows
        .into_iter()
        .map(|r| r.last_name)
        .collect()
}

#[tokio::test]
async fn paging_is_stable_when_the_sort_values_tie() {
    let (_tmp, mut c) = latest().await;
    let mut ids = Vec::new();
    for _ in 0..7 {
        ids.push(add_person(&mut c, "same").await);
    }
    ids.sort();
    for sort in [PersonSort::Name, PersonSort::Created, PersonSort::Updated] {
        for direction in [Direction::Asc, Direction::Desc] {
            let mut seen = Vec::new();
            for offset in [0, 3, 6] {
                let p = page(
                    &mut c,
                    &PersonQuery {
                        sort,
                        direction,
                        offset,
                        limit: 3,
                        ..query(&[])
                    },
                )
                .await;
                assert_eq!(p.total, 7);
                seen.extend(p.rows.iter().map(|r| r.id));
            }
            if direction == Direction::Desc {
                seen.reverse();
            }
            assert_eq!(seen, ids, "{sort:?} {direction:?}");
        }
    }
    let past = page(
        &mut c,
        &PersonQuery {
            offset: 50,
            ..query(&[])
        },
    )
    .await;
    assert!(past.rows.is_empty());
    assert_eq!(past.total, 7);
}

#[tokio::test]
async fn sorts_by_the_chosen_column_and_filters_archived() {
    let (_tmp, mut c) = latest().await;
    for (name, created, updated, archived) in
        [("b", 1, 3, false), ("c", 2, 1, false), ("a", 3, 2, true)]
    {
        let day = |d: u32| at(&format!("2026-01-0{d}T00:00:00.000Z"));
        let row = PersonRow {
            created_at: day(created),
            updated_at: day(updated),
            archived_at: archived.then(|| day(4)),
            ..person(name, name)
        };
        persons::insert(&mut c, &row).await.unwrap();
    }
    let all = |sort, direction| PersonQuery {
        sort,
        direction,
        archived: Archived::Include,
        ..query(&[])
    };
    for (sort, expected) in [
        (PersonSort::Name, ["a", "b", "c"]),
        (PersonSort::Created, ["b", "c", "a"]),
        (PersonSort::Updated, ["c", "a", "b"]),
    ] {
        assert_eq!(names(&mut c, &all(sort, Direction::Asc)).await, expected);
        let mut reversed = names(&mut c, &all(sort, Direction::Desc)).await;
        reversed.reverse();
        assert_eq!(reversed, expected);
    }
    assert_eq!(names(&mut c, &query(&[])).await, ["b", "c"]);
    let only = PersonQuery {
        archived: Archived::Only,
        ..query(&[])
    };
    assert_eq!(names(&mut c, &only).await, ["a"]);
}

#[tokio::test]
async fn a_list_row_has_the_primary_else_the_first_email_and_phone() {
    let (_tmp, mut c) = latest().await;
    let owner = Owner::Person(add_person(&mut c, "a").await);
    add_person(&mut c, "b").await;
    for (kind, value, position, is_primary) in [
        ("email", "second@x.fr", 1, false),
        ("email", "first@x.fr", 0, false),
        ("phone", "01", 0, false),
        ("phone", "02", 1, true),
    ] {
        let row = ContactPointRow {
            position,
            is_primary,
            ..point(owner, kind, value)
        };
        add_point(&mut c, row).await;
    }
    let rows = page(&mut c, &query(&[])).await.rows;
    assert_eq!(rows[0].email.as_deref(), Some("first@x.fr"));
    assert_eq!(rows[0].phone.as_deref(), Some("02"));
    assert_eq!((&rows[1].email, &rows[1].phone), (&None, &None));
}

#[tokio::test]
async fn search_needs_every_word_or_the_whole_number() {
    let (_tmp, mut c) = latest().await;
    let elodie = Owner::Person(add_person(&mut c, "dupont elodie").await);
    add_person(&mut c, "durand paul").await;
    add_point(&mut c, point(elodie, "email", "contact@cabinet.fr")).await;
    add_point(&mut c, point(elodie, "phone", "0612345678")).await;
    add_point(&mut c, point(elodie, "other", "matrix-handle")).await;

    let found: [&[&str]; 4] = [
        &["dupont", "elo"],
        &["elo", "dupont"],
        &["cabinet"],
        &["dupont", "cabinet"],
    ];
    for words in found {
        assert_eq!(
            names(&mut c, &query(words)).await,
            ["dupont elodie"],
            "{words:?}"
        );
    }
    // A missing word, another kind of point, and a phone read as a word match nothing.
    let none: [&[&str]; 3] = [&["dupont", "paul"], &["matrix"], &["0612"]];
    for words in none {
        assert!(names(&mut c, &query(words)).await.is_empty(), "{words:?}");
    }
    let phone = |words: &[&str], digits: &str| PersonQuery {
        phone_digits: vec![digits.into()],
        ..query(words)
    };
    for q in [phone(&["06", "12", "34"], "061234"), phone(&[], "345678")] {
        assert_eq!(names(&mut c, &q).await, ["dupont elodie"]);
    }
    assert!(names(&mut c, &phone(&[], "99")).await.is_empty());
    let either = PersonQuery {
        phone_digits: vec!["99".into(), "345678".into()],
        ..query(&[])
    };
    assert_eq!(names(&mut c, &either).await, ["dupont elodie"]);
    assert_eq!(page(&mut c, &phone(&[], "")).await.total, 2);
    assert_eq!(page(&mut c, &query(&[""])).await.total, 2);
}

#[tokio::test]
async fn search_takes_wildcards_and_quotes_as_text() {
    let (_tmp, mut c) = latest().await;
    for name in ["100% sur", "a_b", "back\\slash", "l'oie", "plain"] {
        add_person(&mut c, name).await;
    }
    for (word, expected) in [
        ("%", "100% sur"),
        ("_", "a_b"),
        ("\\", "back\\slash"),
        ("'", "l'oie"),
    ] {
        assert_eq!(names(&mut c, &query(&[word])).await, [expected], "{word}");
    }
    assert!(names(&mut c, &query(&["' OR 1=1 --"])).await.is_empty());
}

#[tokio::test]
async fn debug_shows_no_field_value() {
    let (_tmp, mut c) = latest().await;
    let row = PersonRow {
        civility: Some("madame".into()),
        first_name: Some("Secretfirst".into()),
        birth_date: Some("1980-02-29".parse().unwrap()),
        birth_place: Some("Secretplace".into()),
        nationality: Some("Secretnation".into()),
        profession: Some("Secretjob".into()),
        notes_json: Some("[\"Secretnote\"]".into()),
        notes_text: Some("Secretnote".into()),
        ..person("Secretlast", "secretsearch")
    };
    persons::insert(&mut c, &row).await.unwrap();
    let email = ContactPointRow {
        label: Some("Secretlabel".into()),
        ..point(Owner::Person(row.id), "email", "secret@mail.fr")
    };
    points::insert(&mut c, &email).await.unwrap();
    let address = ContactPointRow {
        city: Some("Secretcity".into()),
        ..point(Owner::Person(row.id), "address", "Secretstreet")
    };
    let q = PersonQuery {
        phone_digits: vec!["0612345678".into()],
        ..query(&["secret"])
    };
    let found = page(&mut c, &q).await;
    assert_eq!(found.total, 1);

    let text = format!("{row:?} {email:?} {address:?} {q:?} {found:?}");
    // Whole values only: the ids are hex and can contain a short run of digits such as a year.
    for value in [
        "ecret",
        "madame",
        "1980-02-29",
        "0612345678",
        "mail.fr",
        "\"FR\"",
    ] {
        assert!(!text.contains(value), "{value} in {text}");
    }
    assert!(text.contains(&row.id.to_string()), "{text}");
}

#[tokio::test]
async fn logged_ids_finds_removed_points_until_they_are_redacted() {
    let (_tmp, mut c) = latest().await;
    let (person, company) = (Id::new(), Id::new());
    let [created, deleted, redacted, foreign] = [(); 4].map(|()| Id::new());
    for (id, action, before, after) in [
        (created, "create", None, Some(("person_id", person))),
        (created, "update", None, None),
        (deleted, "delete", Some(("person_id", person)), None),
        (redacted, "create", None, None),
        (foreign, "create", None, Some(("company_id", company))),
    ] {
        let side =
            |s: Option<(&str, Id)>| s.map(|(column, id)| format!("{{\"{column}\":\"{id}\"}}"));
        sqlx::query(
            "INSERT INTO change_log (entity, entity_id, action, source, user_id, at, before_json, after_json) \
             VALUES ('contact_point', ?, ?, 'app', ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(action)
        .bind(SEEDED_USER_ID)
        .bind(T0)
        .bind(side(before))
        .bind(side(after))
        .execute(&mut c)
        .await
        .unwrap();
    }
    let mut want = vec![created, deleted];
    want.sort();
    assert_eq!(
        points::logged_ids(&mut c, Owner::Person(person)).await,
        Ok(want)
    );
    assert_eq!(
        points::logged_ids(&mut c, Owner::Company(company)).await,
        Ok(vec![foreign])
    );
}

#[tokio::test]
async fn rich_text_rows_are_found_by_the_id_they_contain() {
    let (_tmp, mut c) = latest().await;
    let target = Id::new();
    let mut with = person("a", "a");
    with.notes_json = Some(format!("[\"{target}\"]"));
    with.notes_text = Some("SECRET".into());
    let mut without = person("b", "b");
    without.notes_json = Some("[]".into());
    for row in [&with, &without, &person("c", "c")] {
        persons::insert(&mut c, row).await.unwrap();
    }
    let found = rich_text::rows_containing(&mut c, "person", "notes", target).await;
    assert_eq!(found, Ok(vec![with.id]));
    let found = rich_text::rows_containing(&mut c, "company", "notes", target).await;
    assert_eq!(found, Ok(vec![]));

    let document = rich_text::get(&mut c, "person", "notes", with.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (&document.json, &document.text),
        (&with.notes_json, &with.notes_text)
    );
    assert_eq!(document.updated_at, with.updated_at);
    assert!(!format!("{document:?}").contains("SECRET"));
    assert_eq!(
        rich_text::get(&mut c, "person", "notes", target).await,
        Ok(None)
    );

    let refused = DbError::Other("db.identifier_invalid");
    for (table, stem) in [("person;", "notes"), ("person", "notes_json, id")] {
        let found = rich_text::rows_containing(&mut c, table, stem, target).await;
        assert_eq!(found, Err(refused.clone()));
        let got = rich_text::get(&mut c, table, stem, target).await;
        assert_eq!(got, Err(refused.clone()));
    }
}

#[tokio::test]
async fn a_restricted_delete_is_a_foreign_key_error() {
    let (_tmp, mut c) = latest().await;
    let id = add_person(&mut c, "a").await;
    add_point(&mut c, point(Owner::Person(id), "other", "x")).await;
    assert!(
        persons::delete(&mut c, id)
            .await
            .unwrap_err()
            .is_foreign_key()
    );
    assert!(!DbError::Busy.is_foreign_key());
}
