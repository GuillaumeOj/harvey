//! Migrations `0013_matter_party.sql` and `0014_matter_party_triggers.sql`: the upgrade from schema v12, the
//! constraints, unique indexes and list triggers of `matter_party`, and `harvey_db::repos::matter_party`.

mod common;

use common::*;
use harvey_db::id::Id;
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::matter::{self as matters, MatterRow};
use harvey_db::repos::matter_party::{
    self as repo, MatterPartyRow, Owner, PartyNameRow, PartyOwner,
};
use harvey_db::repos::{company as companies, person as persons};
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;

/// A matter, a person, a company and a party role.
struct Values {
    client: Id,
    status: Id,
    matter: Id,
    person: Id,
    company: Id,
    role: Id,
}

async fn add_matter(c: &mut SqliteConnection, row: MatterRow) -> Id {
    matters::insert(c, &row).await.unwrap();
    row.id
}

async fn values(c: &mut SqliteConnection) -> Values {
    let contact = harvey_db::repos::person::PersonRow {
        first_name: Some("Secretfirst".into()),
        ..person("Secretlast", "secretlast")
    };
    persons::insert(c, &contact).await.unwrap();
    let firm = company("Secretcompany");
    companies::insert(c, &firm).await.unwrap();
    let record = add_client(c, Owner::Person(contact.id)).await;
    let status = add_value(c, "matter_status", Some("open"), 0).await;
    let row = matter(record, status, "SECRETREF");
    Values {
        client: record,
        status,
        matter: add_matter(c, row).await,
        person: contact.id,
        company: firm.id,
        role: add_value(c, "party_role", None, 0).await,
    }
}

/// A party with nothing optional.
fn party(matter_id: Id, owner: PartyOwner, role_id: Id) -> MatterPartyRow {
    MatterPartyRow {
        id: Id::new(),
        matter_id,
        owner,
        role_id,
        court: None,
        chamber: None,
        case_number: None,
        other_references: None,
        notes_json: None,
        notes_text: None,
        position: 0,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: harvey_db::id::SEEDED_USER_ID,
        updated_by: harvey_db::id::SEEDED_USER_ID,
    }
}

/// Every optional column set, with a free name.
fn full(v: &Values) -> MatterPartyRow {
    MatterPartyRow {
        court: Some("Secretcourt".into()),
        chamber: Some("Secretchamber".into()),
        case_number: Some("Secretnumber".into()),
        other_references: Some("Secretother".into()),
        notes_json: Some(r#"{"blocks":["Secretnotes"]}"#.into()),
        notes_text: Some("Secretnotes".into()),
        position: 3,
        ..party(v.matter, PartyOwner::Free("Secretfree".into()), v.role)
    }
}

async fn add(c: &mut SqliteConnection, row: &MatterPartyRow) {
    repo::insert(c, row).await.unwrap();
}

#[tokio::test]
async fn creates_the_table_from_empty_and_from_schema_v12() {
    let expected = [
        "matter_party",
        "ix_matter_party_matter_id",
        "ix_matter_party_person_id",
        "ix_matter_party_company_id",
        "ix_matter_party_role_id",
        "ux_matter_party_matter_id_person_id_role_id",
        "ux_matter_party_matter_id_company_id_role_id",
        "trg_matter_party_role_id_list_insert",
        "trg_matter_party_role_id_list_update",
    ];

    let empty = tempfile::tempdir().unwrap();
    let db = open_app(empty.path(), LATEST_SCHEMA_VERSION).await;
    run(&db, &NoopHooks).await.unwrap();
    db.close().await;

    let released = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(released.path()), 12, MIGRATIONS)
        .await
        .unwrap();
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: 12,
            to: LATEST_SCHEMA_VERSION,
            applied: (13..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    db.close().await;

    for root in [empty.path(), released.path()] {
        let (_, names) = observe(root).await;
        for name in expected {
            assert!(names.iter().any(|n| n == name), "{name} in {names:?}");
        }
    }
}

#[tokio::test]
async fn a_party_has_exactly_one_owner() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = full(&v);
    add(&mut c, &row).await;
    let (person, company) = (v.person, v.company);
    for set in [
        "free_name = NULL".to_owned(),
        format!("person_id = '{person}'"),
        format!("company_id = '{company}'"),
        format!("free_name = NULL, person_id = '{person}', company_id = '{company}'"),
        format!("person_id = '{person}', company_id = '{company}'"),
    ] {
        let message = refused(&mut c, &format!("UPDATE matter_party SET {set}")).await;
        assert!(
            message.ends_with("ck_matter_party_owner"),
            "{set}: {message}"
        );
    }
}

#[tokio::test]
async fn each_check_refuses_what_it_mirrors() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = full(&v);
    add(&mut c, &row).await;
    let long = |n: usize| format!("'{}'", "é".repeat(n));
    for (check, set) in [
        ("free_name", "free_name = ''".to_owned()),
        ("free_name", format!("free_name = {}", long(201))),
        ("notes_json", "notes_json = '{'".into()),
        ("position", "position = -1".into()),
    ] {
        let message = refused(&mut c, &format!("UPDATE matter_party SET {set}")).await;
        assert!(
            message.ends_with(&format!("ck_matter_party_{check}")),
            "{set}: {message}"
        );
    }
    assert!(repo::get(&mut c, row.id).await == Ok(Some(row)));
    // The bound counts characters, and empty notes are no notes.
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE matter_party SET free_name = {}, notes_json = NULL, position = 0",
        long(200)
    )))
    .execute(&mut c)
    .await
    .unwrap();
}

#[tokio::test]
async fn a_contact_has_a_role_once_on_a_matter() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let other_role = add_value(&mut c, "party_role", None, 1).await;
    let other_matter = add_matter(&mut c, matter(v.client, v.status, "OTHER")).await;
    for owner in [
        PartyOwner::Contact(Owner::Person(v.person)),
        PartyOwner::Contact(Owner::Company(v.company)),
    ] {
        let row = party(v.matter, owner.clone(), v.role);
        assert_eq!(repo::has_duplicate(&mut c, &row).await, Ok(false));
        add(&mut c, &row).await;
        // Not a duplicate of itself.
        assert_eq!(repo::has_duplicate(&mut c, &row).await, Ok(false));
        let same = party(v.matter, owner.clone(), v.role);
        assert_eq!(repo::has_duplicate(&mut c, &same).await, Ok(true));
        assert_eq!(code(repo::insert(&mut c, &same).await), UNIQUE);
        for other in [
            party(v.matter, owner.clone(), other_role),
            party(other_matter, owner.clone(), v.role),
        ] {
            assert_eq!(repo::has_duplicate(&mut c, &other).await, Ok(false));
            add(&mut c, &other).await;
        }
    }
    let free = || party(v.matter, PartyOwner::Free("Paul".into()), v.role);
    add(&mut c, &free()).await;
    assert_eq!(repo::has_duplicate(&mut c, &free()).await, Ok(false));
    add(&mut c, &free()).await;
}

#[tokio::test]
async fn the_triggers_refuse_a_role_of_another_list() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = full(&v);
    let wrong = DbError::Sqlite {
        code: 1811,
        constraint: Some("ref.wrong_list".into()),
    };
    for role_id in [v.status, Id::new()] {
        let bad = MatterPartyRow {
            role_id,
            ..row.clone()
        };
        assert_eq!(repo::insert(&mut c, &bad).await, Err(wrong.clone()));
    }
    add(&mut c, &row).await;
    let bad = MatterPartyRow {
        role_id: v.status,
        ..row
    };
    assert_eq!(repo::update(&mut c, &bad).await, Err(wrong));
}

#[tokio::test]
async fn foreign_keys_refuse_unknown_and_used_rows() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    for unknown in [
        party(
            Id::new(),
            PartyOwner::Contact(Owner::Person(v.person)),
            v.role,
        ),
        party(
            v.matter,
            PartyOwner::Contact(Owner::Person(Id::new())),
            v.role,
        ),
        party(
            v.matter,
            PartyOwner::Contact(Owner::Company(Id::new())),
            v.role,
        ),
    ] {
        assert_eq!(code(repo::insert(&mut c, &unknown).await), FOREIGN_KEY);
    }
    add(
        &mut c,
        &party(
            v.matter,
            PartyOwner::Contact(Owner::Company(v.company)),
            v.role,
        ),
    )
    .await;
    for (table, id) in [
        ("matter", v.matter),
        ("company", v.company),
        ("ref_value", v.role),
    ] {
        let message = refused(&mut c, &format!("DELETE FROM {table} WHERE id = '{id}'")).await;
        assert!(message.contains("FOREIGN KEY"), "{table}: {message}");
    }
}

#[tokio::test]
async fn round_trips_through_get_update_and_delete() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let mut row = full(&v);
    assert!(repo::get(&mut c, row.id).await == Ok(None));
    add(&mut c, &row).await;
    assert!(repo::get(&mut c, row.id).await == Ok(Some(row.clone())));

    let other_role = add_value(&mut c, "party_role", None, 1).await;
    for owner in [
        PartyOwner::Contact(Owner::Person(v.person)),
        PartyOwner::Contact(Owner::Company(v.company)),
        PartyOwner::Free("Jeanne".into()),
    ] {
        row = MatterPartyRow {
            owner,
            role_id: other_role,
            court: None,
            chamber: Some("2e".into()),
            case_number: None,
            other_references: None,
            notes_json: None,
            notes_text: None,
            updated_at: at("2026-02-01T00:00:00.000Z"),
            ..row
        };
        // The matter, the position and `created_at` of `sent` are not written.
        let sent = MatterPartyRow {
            matter_id: Id::new(),
            position: 9,
            created_at: row.updated_at,
            ..row.clone()
        };
        repo::update(&mut c, &sent).await.unwrap();
        assert!(repo::get(&mut c, row.id).await == Ok(Some(row.clone())));
    }

    assert_eq!(repo::delete(&mut c, row.id).await, Ok(true));
    assert_eq!(repo::delete(&mut c, row.id).await, Ok(false));
    assert!(repo::get(&mut c, row.id).await == Ok(None));
    assert_eq!(repo::update(&mut c, &row).await, Err(DbError::RowNotFound));
}

#[tokio::test]
async fn the_next_position_follows_the_last_one_of_the_matter() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let other = add_matter(&mut c, matter(v.client, v.status, "OTHER")).await;
    assert_eq!(repo::next_position(&mut c, v.matter).await, Ok(0));
    let row = full(&v);
    add(&mut c, &row).await;
    assert_eq!(repo::next_position(&mut c, v.matter).await, Ok(4));
    assert_eq!(repo::next_position(&mut c, other).await, Ok(0));
}

#[tokio::test]
async fn details_name_the_parties_of_a_matter_in_order() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let free = full(&v);
    let firm = MatterPartyRow {
        position: 1,
        ..party(
            v.matter,
            PartyOwner::Contact(Owner::Company(v.company)),
            v.role,
        )
    };
    let human = MatterPartyRow {
        position: 0,
        ..party(
            v.matter,
            PartyOwner::Contact(Owner::Person(v.person)),
            v.role,
        )
    };
    let tied = MatterPartyRow {
        position: 1,
        ..party(v.matter, PartyOwner::Free("Tied".into()), v.role)
    };
    for row in [&free, &tied, &firm, &human] {
        add(&mut c, row).await;
    }
    let other = add_matter(&mut c, matter(v.client, v.status, "OTHER")).await;
    add(
        &mut c,
        &party(other, PartyOwner::Contact(Owner::Person(v.person)), v.role),
    )
    .await;
    sqlx::query(
        "UPDATE company SET archived_at = '2026-01-02T00:00:00.000Z'; UPDATE ref_value SET active = 0",
    )
    .execute(&mut c)
    .await
    .unwrap();

    let details = repo::details_of_matter(&mut c, v.matter).await.unwrap();
    let ids: Vec<Id> = details.iter().map(|d| d.party.id).collect();
    let mut ties = [firm.id, tied.id];
    ties.sort();
    assert_eq!(ids, [human.id, ties[0], ties[1], free.id]);
    for detail in &details {
        match &detail.name {
            PartyNameRow::Person(name) => {
                assert_eq!(name.id, v.person);
                assert_eq!(name.first_name.as_deref(), Some("Secretfirst"));
                assert_eq!(name.last_name, "Secretlast");
                assert_eq!(name.archived_at, None);
            }
            PartyNameRow::Company(name) => {
                assert_eq!(name.id, v.company);
                assert_eq!(name.name, "Secretcompany");
                assert_eq!(name.archived_at, Some(at("2026-01-02T00:00:00.000Z")));
            }
            PartyNameRow::Free(name) => assert!(name == "Secretfree" || name == "Tied"),
        }
        assert_eq!(detail.role.id, v.role);
        assert_eq!(detail.role.color, "pin");
        assert!(!detail.role.active);
        assert!(repo::detail(&mut c, detail.party.id).await == Ok(Some(detail.clone())));
    }
    assert!(details[3].party == free);
    assert!(repo::detail(&mut c, Id::new()).await == Ok(None));
    assert!(repo::details_of_matter(&mut c, Id::new()).await == Ok(Vec::new()));

    let text = format!("{details:?}");
    for value in ["Secret", "SECRETREF", "Tied"] {
        assert!(!text.contains(value), "{value} in {text}");
    }
    assert!(text.contains(&human.id.to_string()), "{text}");
}

#[tokio::test]
async fn the_roles_of_a_contact_live_matters_first() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let opened = |reference: &str, date: &str| MatterRow {
        opened_date: date.parse().unwrap(),
        title: format!("Secret{reference}"),
        ..matter(v.client, v.status, reference)
    };
    let archived = MatterRow {
        archived_at: Some(at(T0)),
        ..opened("A", "2026-06-01")
    };
    let archived = add_matter(&mut c, archived).await;
    let old = add_matter(&mut c, opened("B", "2025-01-01")).await;
    let second = add_matter(&mut c, opened("D", "2026-03-01")).await;
    let first = add_matter(&mut c, opened("C", "2026-03-01")).await;
    // The person is its client, not a party: not listed.
    add_matter(&mut c, opened("E", "2026-05-01")).await;
    let other_role = add_value(&mut c, "party_role", None, 1).await;
    for (matter_id, role_id, position) in [
        (archived, v.role, 0),
        (old, v.role, 0),
        (second, v.role, 0),
        (first, other_role, 1),
        (first, v.role, 0),
    ] {
        let row = MatterPartyRow {
            position,
            ..party(
                matter_id,
                PartyOwner::Contact(Owner::Person(v.person)),
                role_id,
            )
        };
        add(&mut c, &row).await;
    }
    add(
        &mut c,
        &party(old, PartyOwner::Contact(Owner::Company(v.company)), v.role),
    )
    .await;

    let roles = repo::roles_of(&mut c, Owner::Person(v.person))
        .await
        .unwrap();
    let got: Vec<(Id, Id)> = roles.iter().map(|r| (r.matter_id, r.role.id)).collect();
    assert_eq!(
        got,
        [
            (first, v.role),
            (first, other_role),
            (second, v.role),
            (old, v.role),
            (archived, v.role)
        ]
    );
    let last = &roles[4];
    assert_eq!(
        (last.reference.as_str(), last.title.as_str()),
        ("A", "SecretA")
    );
    assert_eq!(last.archived_at, Some(at(T0)));
    assert_eq!(last.opened_date.to_string(), "2026-06-01");
    let stored = repo::get(&mut c, last.party_id).await.unwrap().unwrap();
    assert_eq!(stored.matter_id, archived);
    let text = format!("{roles:?}");
    assert!(!text.contains("Secret"), "{text}");

    let company = repo::roles_of(&mut c, Owner::Company(v.company))
        .await
        .unwrap();
    assert_eq!(company.len(), 1);
    // A contact that is no party has no role.
    assert!(repo::roles_of(&mut c, Owner::Person(Id::new())).await == Ok(Vec::new()));
}

#[tokio::test]
async fn logged_ids_also_reads_the_updates_that_changed_the_owner() {
    let (_tmp, mut c) = latest().await;
    let (person, company) = (Id::new(), Id::new());
    let [created, deleted, joined, left, redacted, unrelated] = [(); 6].map(|()| Id::new());
    let of = |column: &str, id: Id| Some(format!("{{\"{column}\":\"{id}\"}}"));
    for (id, action, before, after) in [
        (created, "create", None, of("person_id", person)),
        (created, "update", None, None),
        (deleted, "delete", of("company_id", company), None),
        // Only an `update` row names the contact, on one side or the other.
        (joined, "update", None, of("person_id", person)),
        (left, "update", of("company_id", company), None),
        (redacted, "create", None, None),
        (unrelated, "update", None, of("person_id", Id::new())),
    ] {
        log_row(&mut c, "matter_party", id, action, before, after).await;
    }
    log_row(
        &mut c,
        "contact_point",
        unrelated,
        "update",
        None,
        of("person_id", person),
    )
    .await;

    let sorted = |mut ids: [Id; 2]| {
        ids.sort();
        ids.to_vec()
    };
    assert_eq!(
        repo::logged_ids(&mut c, Owner::Person(person)).await,
        Ok(sorted([created, joined]))
    );
    assert_eq!(
        repo::logged_ids(&mut c, Owner::Company(company)).await,
        Ok(sorted([deleted, left]))
    );
    // Contact points keep reading `create` and `delete` only.
    assert_eq!(
        harvey_db::repos::contact_point::logged_ids(&mut c, Owner::Person(person)).await,
        Ok(Vec::new())
    );
}
