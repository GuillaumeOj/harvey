//! Migrations `0005_person_company.sql` and `0006_person_company_triggers.sql`: the upgrade from each released schema,
//! the table's constraints and triggers, and `harvey_db::repos::person_company`.

mod common;

use common::*;
use harvey_db::id::{Id, SEEDED_USER_ID};
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::company::{self as companies, CompanyRow};
use harvey_db::repos::person::{self as persons, PersonRow};
use harvey_db::repos::person_company::{self as repo, Owner, PersonCompanyRow};
use harvey_db::repos::ref_value::{self as values, RefValueRow};
use harvey_db::time::LocalDate;
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;

const CHECK: i32 = 275;
const FOREIGN_KEY: i32 = 787;
const UNIQUE: i32 = 2067;

fn code(result: Result<impl std::fmt::Debug, DbError>) -> i32 {
    match result {
        Err(DbError::Sqlite { code, .. }) => code,
        other => panic!("not refused: {other:?}"),
    }
}

fn date(text: &str) -> LocalDate {
    text.parse().unwrap()
}

async fn add_person(c: &mut SqliteConnection, first_name: Option<&str>, last_name: &str) -> Id {
    let row = PersonRow {
        id: Id::new(),
        civility: None,
        first_name: first_name.map(Into::into),
        last_name: last_name.into(),
        birth_date: None,
        birth_place: None,
        nationality: None,
        profession: None,
        notes_json: None,
        notes_text: None,
        search_name: last_name.to_lowercase(),
        archived_at: None,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    };
    persons::insert(c, &row).await.unwrap();
    row.id
}

async fn add_company(c: &mut SqliteConnection, name: &str) -> Id {
    let row = CompanyRow {
        search_name: name.to_lowercase(),
        ..company(name)
    };
    companies::insert(c, &row).await.unwrap();
    row.id
}

async fn add_value(c: &mut SqliteConnection, list: &str, label: &str) -> Id {
    let row = RefValueRow {
        id: Id::new(),
        list: list.into(),
        label: label.into(),
        code: None,
        color: "ocre".into(),
        position: 0,
        semantic: None,
        is_default: false,
        active: true,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    };
    values::insert(c, &row).await.unwrap();
    row.id
}

fn link(person_id: Id, company_id: Id, role_id: Id) -> PersonCompanyRow {
    PersonCompanyRow {
        id: Id::new(),
        person_id,
        company_id,
        role_id,
        start_date: None,
        end_date: None,
        is_primary_contact: false,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

async fn add(c: &mut SqliteConnection, row: &PersonCompanyRow) {
    repo::insert(c, row).await.unwrap();
}

/// A person, a company, a role, and a link between them that is not stored yet.
async fn parts(c: &mut SqliteConnection) -> PersonCompanyRow {
    let person = add_person(c, Some("Anne"), "Martin").await;
    let company = add_company(c, "Acme").await;
    let role = add_value(c, "affiliation_role", "Gérant").await;
    link(person, company, role)
}

#[tokio::test]
async fn upgrades_from_each_released_schema() {
    for from in 1..=4 {
        let tmp = tempfile::tempdir().unwrap();
        let db = testing::migrated_to(data_dir(tmp.path()), from, MIGRATIONS)
            .await
            .unwrap();
        assert_eq!(
            run(&db, &NoopHooks).await.unwrap(),
            MigrationOutcome::Migrated {
                from,
                to: LATEST_SCHEMA_VERSION,
                applied: (from + 1..=LATEST_SCHEMA_VERSION).collect()
            }
        );
        db.close().await;
        let (version, names) = observe(tmp.path()).await;
        assert_eq!(version, LATEST_SCHEMA_VERSION);
        for name in [
            "person_company",
            "ix_person_company_person_id",
            "ix_person_company_company_id",
            "ux_person_company_company_id",
            "trg_person_company_role_id_list_insert",
            "trg_person_company_role_id_list_update",
        ] {
            assert!(names.iter().any(|n| n == name), "{name} from {from}");
        }
    }
}

#[tokio::test]
async fn checks_refuse_bad_values() {
    let (_tmp, mut c) = latest().await;
    let row = parts(&mut c).await;
    add(&mut c, &row).await;
    for (name, set) in [
        ("start_date", "start_date = '2026-1-02'"),
        ("end_date", "end_date = '31/12/2026'"),
        (
            "end_date_order",
            "start_date = '2026-01-02', end_date = '2026-01-01'",
        ),
        ("is_primary_contact", "is_primary_contact = 2"),
    ] {
        let msg = refused(&mut c, &format!("UPDATE person_company SET {set}")).await;
        assert!(
            msg.contains(&format!("ck_person_company_{name}")),
            "{set}: {msg}"
        );
    }
    let one_day = PersonCompanyRow {
        start_date: Some(date("2026-01-01")),
        end_date: Some(date("2026-01-01")),
        ..link(row.person_id, row.company_id, row.role_id)
    };
    add(&mut c, &one_day).await;
    let reversed = PersonCompanyRow {
        end_date: Some(date("2025-12-31")),
        id: Id::new(),
        ..one_day
    };
    assert_eq!(code(repo::insert(&mut c, &reversed).await), CHECK);
}

#[tokio::test]
async fn foreign_keys_refuse_unknown_and_used_rows() {
    let (_tmp, mut c) = latest().await;
    let row = parts(&mut c).await;
    for unknown in [
        link(Id::new(), row.company_id, row.role_id),
        link(row.person_id, Id::new(), row.role_id),
    ] {
        assert_eq!(code(repo::insert(&mut c, &unknown).await), FOREIGN_KEY);
    }
    add(&mut c, &row).await;
    for table in ["person", "company", "ref_value"] {
        let msg = refused(&mut c, &format!("DELETE FROM {table}")).await;
        assert!(msg.contains("FOREIGN KEY"), "{table}: {msg}");
    }
}

#[tokio::test]
async fn a_company_has_one_primary_contact() {
    let (_tmp, mut c) = latest().await;
    let row = PersonCompanyRow {
        is_primary_contact: true,
        ..parts(&mut c).await
    };
    assert_eq!(
        repo::primary_contact(&mut c, row.company_id).await,
        Ok(None)
    );
    add(&mut c, &row).await;
    let second = PersonCompanyRow {
        is_primary_contact: true,
        ..link(row.person_id, row.company_id, row.role_id)
    };
    assert_eq!(code(repo::insert(&mut c, &second).await), UNIQUE);
    let other_company = add_company(&mut c, "Other").await;
    let elsewhere = PersonCompanyRow {
        is_primary_contact: true,
        ..link(row.person_id, other_company, row.role_id)
    };
    add(&mut c, &elsewhere).await;
    assert!(repo::primary_contact(&mut c, row.company_id).await == Ok(Some(row)));
}

#[tokio::test]
async fn the_triggers_refuse_a_role_of_another_list() {
    let (_tmp, mut c) = latest().await;
    let row = parts(&mut c).await;
    let note = add_value(&mut c, "note_type", "Note").await;
    let wrong = DbError::Sqlite {
        code: 1811,
        constraint: Some("ref.wrong_list".into()),
    };
    for role_id in [note, Id::new()] {
        let bad = link(row.person_id, row.company_id, role_id);
        assert_eq!(repo::insert(&mut c, &bad).await, Err(wrong.clone()));
    }
    add(&mut c, &row).await;
    let bad = PersonCompanyRow {
        role_id: note,
        ..row.clone()
    };
    assert_eq!(repo::update(&mut c, &bad).await, Err(wrong));
}

#[tokio::test]
async fn round_trips_through_get_update_and_delete() {
    let (_tmp, mut c) = latest().await;
    let mut row = PersonCompanyRow {
        start_date: Some(date("2024-02-29")),
        end_date: Some(date("2026-12-31")),
        ..parts(&mut c).await
    };
    add(&mut c, &row).await;
    assert!(repo::get(&mut c, row.id).await == Ok(Some(row.clone())));

    let stored = row.clone();
    row.role_id = add_value(&mut c, "affiliation_role", "Associé").await;
    row.start_date = None;
    row.end_date = None;
    row.is_primary_contact = true;
    row.updated_at = at("2026-02-01T00:00:00.000Z");
    let sent = PersonCompanyRow {
        person_id: Id::new(),
        company_id: Id::new(),
        created_at: row.updated_at,
        ..row.clone()
    };
    repo::update(&mut c, &sent).await.unwrap();
    assert_eq!(row.person_id, stored.person_id);
    assert!(repo::get(&mut c, row.id).await == Ok(Some(row.clone())));

    assert_eq!(repo::delete(&mut c, row.id).await, Ok(true));
    assert_eq!(repo::delete(&mut c, row.id).await, Ok(false));
    assert_eq!(repo::get(&mut c, row.id).await, Ok(None));
    assert_eq!(repo::update(&mut c, &row).await, Err(DbError::RowNotFound));
}

#[tokio::test]
async fn details_name_both_sides_and_the_role() {
    let (_tmp, mut c) = latest().await;
    let row = parts(&mut c).await;
    add(&mut c, &row).await;
    sqlx::query(
        "UPDATE company SET archived_at = '2026-01-02T00:00:00.000Z'; UPDATE ref_value SET active = 0",
    )
    .execute(&mut c)
    .await
    .unwrap();

    let detail = repo::detail(&mut c, row.id).await.unwrap().unwrap();
    assert!(detail.link == row);
    assert_eq!(detail.person.id, row.person_id);
    assert_eq!(detail.person.first_name.as_deref(), Some("Anne"));
    assert_eq!(detail.person.last_name, "Martin");
    assert_eq!(detail.person.archived_at, None);
    assert_eq!(detail.company.id, row.company_id);
    assert_eq!(detail.company.name, "Acme");
    assert_eq!(
        detail.company.archived_at,
        Some(at("2026-01-02T00:00:00.000Z"))
    );
    assert_eq!(detail.role.id, row.role_id);
    assert_eq!(detail.role.label, "Gérant");
    assert_eq!(detail.role.color, "ocre");
    assert!(!detail.role.active);

    for owner in [Owner::Person(row.person_id), Owner::Company(row.company_id)] {
        assert!(repo::details_of(&mut c, owner).await == Ok(vec![detail.clone()]));
    }
    let nobody = Owner::Company(Id::new());
    assert!(repo::details_of(&mut c, nobody).await == Ok(Vec::new()));
    assert!(repo::detail(&mut c, Id::new()).await == Ok(None));
    let text = format!("{row:?} {detail:?}");
    for value in ["Anne", "Martin", "Acme", "Gérant", "ocre"] {
        assert!(!text.contains(value), "{value} in {text}");
    }
    assert!(text.contains(&row.id.to_string()), "{text}");
}

#[tokio::test]
async fn siblings_share_the_person_the_company_and_the_role() {
    let (_tmp, mut c) = latest().await;
    let row = parts(&mut c).await;
    add(&mut c, &row).await;
    let same = link(row.person_id, row.company_id, row.role_id);
    let other_role = add_value(&mut c, "affiliation_role", "Associé").await;
    let other_person = add_person(&mut c, None, "Durand").await;
    let other_company = add_company(&mut c, "Other").await;
    for other in [
        same.clone(),
        link(row.person_id, row.company_id, other_role),
        link(other_person, row.company_id, row.role_id),
        link(row.person_id, other_company, row.role_id),
    ] {
        add(&mut c, &other).await;
    }
    assert!(repo::siblings(&mut c, &row).await == Ok(vec![same]));
    let unsaved = link(row.person_id, row.company_id, row.role_id);
    assert_eq!(repo::siblings(&mut c, &unsaved).await.unwrap().len(), 2);
}

#[tokio::test]
async fn active_names_of_the_other_side() {
    let (_tmp, mut c) = latest().await;
    let row = parts(&mut c).await;
    let today = date("2026-06-15");
    let zed = add_company(&mut c, "Zed").await;
    let ended = add_company(&mut c, "Ended").await;
    let other_person = add_person(&mut c, None, "Durand").await;
    let associate = add_value(&mut c, "affiliation_role", "Associé").await;
    // Acme twice (two roles): one name. Zed ends today: still active. Ended ended yesterday.
    for other in [
        row.clone(),
        link(row.person_id, row.company_id, associate),
        PersonCompanyRow {
            end_date: Some(today),
            ..link(row.person_id, zed, row.role_id)
        },
        PersonCompanyRow {
            end_date: Some(date("2026-06-14")),
            ..link(row.person_id, ended, row.role_id)
        },
        link(other_person, zed, row.role_id),
    ] {
        add(&mut c, &other).await;
    }

    let companies = repo::active_companies(&mut c, &[row.person_id, other_person], today)
        .await
        .unwrap();
    let got: Vec<(Id, &str)> = companies
        .iter()
        .map(|(id, company)| (*id, company.name.as_str()))
        .collect();
    let mut at_zed = [row.person_id, other_person];
    at_zed.sort();
    assert_eq!(
        got,
        [
            (row.person_id, "Acme"),
            (at_zed[0], "Zed"),
            (at_zed[1], "Zed")
        ]
    );

    let persons = repo::active_persons(&mut c, &[zed, ended], today)
        .await
        .unwrap();
    let got: Vec<(Id, &str)> = persons
        .iter()
        .map(|(id, person)| (*id, person.last_name.as_str()))
        .collect();
    assert_eq!(got, [(zed, "Durand"), (zed, "Martin")]);

    assert!(repo::active_companies(&mut c, &[], today).await == Ok(Vec::new()));
    assert!(repo::active_persons(&mut c, &[], today).await == Ok(Vec::new()));
}

#[tokio::test]
async fn logged_ids_finds_removed_links_until_they_are_redacted() {
    let (_tmp, mut c) = latest().await;
    let (person, company) = (Id::new(), Id::new());
    let [created, deleted, redacted] = [(); 3].map(|()| Id::new());
    let sides = format!("{{\"person_id\":\"{person}\",\"company_id\":\"{company}\"}}");
    for (id, action, before, after) in [
        (created, "create", None, Some(&sides)),
        (created, "update", None, None),
        (deleted, "delete", Some(&sides), None),
        (redacted, "create", None, None),
    ] {
        sqlx::query(
            "INSERT INTO change_log (entity, entity_id, action, source, user_id, at, before_json, after_json) \
             VALUES ('person_company', ?, ?, 'app', ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(action)
        .bind(SEEDED_USER_ID)
        .bind(T0)
        .bind(before)
        .bind(after)
        .execute(&mut c)
        .await
        .unwrap();
    }
    let mut want = vec![created, deleted];
    want.sort();
    for owner in [Owner::Person(person), Owner::Company(company)] {
        assert_eq!(repo::logged_ids(&mut c, owner).await, Ok(want.clone()));
    }
    let nobody = Owner::Person(Id::new());
    assert_eq!(repo::logged_ids(&mut c, nobody).await, Ok(Vec::new()));
}
