//! Migrations `0007_client.sql` and `0008_client_triggers.sql`: the upgrade from schema v6, the constraints, unique
//! indexes and list triggers of `client`, and the row operations of `harvey_db::repos::client`.

mod common;

use common::*;
use harvey_db::id::Id;
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::client::{self as clients, ClientRow, Owner};
use harvey_db::repos::{company as companies, person as persons};
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;

/// One value of each of the four lists a record uses.
struct Values {
    prospect: Id,
    client: Id,
    source: Id,
    area: Id,
}

async fn values(c: &mut SqliteConnection) -> Values {
    Values {
        prospect: add_value(c, "prospect_status", Some("open"), 0).await,
        client: add_value(c, "client_status", Some("active"), 0).await,
        source: add_value(c, "prospect_source", None, 0).await,
        area: add_value(c, "practice_area", None, 0).await,
    }
}

async fn new_person(c: &mut SqliteConnection) -> Owner {
    let row = person("Dupont", "dupont");
    persons::insert(c, &row).await.unwrap();
    Owner::Person(row.id)
}

async fn new_company(c: &mut SqliteConnection) -> Owner {
    let row = company("acme");
    companies::insert(c, &row).await.unwrap();
    Owner::Company(row.id)
}

/// Every optional column set.
fn full(owner: Owner, v: &Values) -> ClientRow {
    ClientRow {
        prospect_status_id: Some(v.prospect),
        lost_reason: Some("Secretreason".into()),
        source_id: Some(v.source),
        expected_area_id: Some(v.area),
        first_contact_date: Some("2026-02-03".parse().unwrap()),
        converted_at: Some(at("2026-03-04T05:06:07.008Z")),
        short_code: Some("SECRET1".into()),
        is_professional: true,
        billing_name: Some("Secretname".into()),
        billing_address_line1: Some("Secretstreet".into()),
        billing_address_line2: Some("Secretfloor".into()),
        billing_postal_code: Some("75001".into()),
        billing_city: Some("Secretcity".into()),
        billing_country: Some("FR".into()),
        billing_siren: Some("732829320".into()),
        billing_vat_number: Some("FR44732829320".into()),
        mcp_excluded: true,
        archived_at: Some(at(T0)),
        ..client(owner, v.client)
    }
}

async fn stored(c: &mut SqliteConnection, id: Id) -> Option<ClientRow> {
    clients::get(c, id).await.unwrap()
}

fn refused_with(result: &Result<(), DbError>, expected: i32) -> bool {
    matches!(result, Err(DbError::Sqlite { code, .. }) if *code == expected)
}

const FOREIGN_KEY: i32 = 787;
const UNIQUE: i32 = 2067;

#[tokio::test]
async fn upgrades_from_schema_v6() {
    let tmp = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(tmp.path()), 6, MIGRATIONS)
        .await
        .unwrap();
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: 6,
            to: LATEST_SCHEMA_VERSION,
            applied: (7..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    db.close().await;
    let (_, names) = observe(tmp.path()).await;
    let mut expected = vec![
        "client".to_owned(),
        "ux_client_person_id".into(),
        "ux_client_company_id".into(),
        "ux_client_short_code".into(),
    ];
    for column in [
        "prospect_status_id",
        "client_status_id",
        "source_id",
        "expected_area_id",
    ] {
        for event in ["insert", "update"] {
            expected.push(format!("trg_client_{column}_list_{event}"));
        }
    }
    for name in expected {
        assert!(names.contains(&name), "{name} in {names:?}");
    }
}

#[tokio::test]
async fn round_trips_through_get_update_and_delete() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let person_id = new_person(&mut c).await;
    let company_id = new_company(&mut c).await;
    for owner in [person_id, company_id] {
        assert!(
            clients::get_by_owner(&mut c, owner)
                .await
                .unwrap()
                .is_none()
        );
    }
    assert!(!clients::any(&mut c).await.unwrap());

    let mut row = full(person_id, &v);
    row.short_code = Some("A1".into());
    clients::insert(&mut c, &row).await.unwrap();
    let other = prospect(company_id, v.prospect);
    clients::insert(&mut c, &other).await.unwrap();
    assert!(clients::any(&mut c).await.unwrap(), "archived rows count");
    assert!(stored(&mut c, row.id).await == Some(row.clone()));
    assert!(clients::get_by_owner(&mut c, person_id).await.unwrap() == Some(row.clone()));
    assert!(clients::get_by_owner(&mut c, company_id).await.unwrap() == Some(other.clone()));

    // Every column that `update` writes changes; the contact and `created_*` are never written.
    let before = row.clone();
    row = ClientRow {
        id: row.id,
        updated_at: at("2026-05-01T00:00:00.000Z"),
        ..client(Owner::Person(Id::new()), v.client)
    };
    row.created_at = row.updated_at;
    clients::update(&mut c, &row).await.unwrap();
    row.owner = before.owner;
    row.created_at = before.created_at;
    assert!(stored(&mut c, row.id).await == Some(row.clone()));
    let filled = ClientRow {
        owner: person_id,
        id: row.id,
        ..full(person_id, &v)
    };
    clients::update(&mut c, &filled).await.unwrap();
    assert!(stored(&mut c, row.id).await == Some(filled));

    assert!(clients::delete(&mut c, row.id).await.unwrap());
    assert!(!clients::delete(&mut c, row.id).await.unwrap());
    assert!(stored(&mut c, row.id).await.is_none());
    assert_eq!(
        clients::update(&mut c, &row).await,
        Err(DbError::RowNotFound)
    );
}

#[tokio::test]
async fn debug_shows_no_value() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let owner = new_person(&mut c).await;
    let row = full(owner, &v);
    let text = format!("{row:?}");
    for value in ["Secret", "SECRET1", "732829320", "75001", "2026-02-03"] {
        assert!(!text.contains(value), "{value} in {text}");
    }
    assert!(text.contains(&row.id.to_string()));
}

#[tokio::test]
async fn each_check_refuses_what_it_mirrors() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let owner = new_person(&mut c).await;
    let Owner::Company(company_id) = new_company(&mut c).await else {
        unreachable!()
    };
    let row = full(owner, &v);
    clients::insert(&mut c, &row).await.unwrap();

    let long = |n: usize| format!("'{}'", "A".repeat(n));
    let prospect = format!(
        "stage = 'prospect', client_status_id = NULL, converted_at = NULL, prospect_status_id = '{}'",
        v.prospect
    );
    let no_address = "billing_address_line1 = NULL, billing_address_line2 = NULL, \
                      billing_postal_code = NULL, billing_city = NULL";
    let cases = [
        ("contact", format!("company_id = '{company_id}'")),
        ("contact", "person_id = NULL".into()),
        ("stage", "stage = 'lead'".into()),
        (
            "stage_fields",
            format!("{prospect}, prospect_status_id = NULL"),
        ),
        (
            "stage_fields",
            format!("{prospect}, client_status_id = '{}'", v.client),
        ),
        ("stage_fields", format!("{prospect}, converted_at = '{T0}'")),
        ("stage_fields", "client_status_id = NULL".into()),
        ("lost_reason", "lost_reason = ''".into()),
        ("lost_reason", format!("lost_reason = {}", long(501))),
        (
            "first_contact_date",
            "first_contact_date = '2026-2-3'".into(),
        ),
        ("short_code", "short_code = ''".into()),
        ("short_code", format!("short_code = {}", long(11))),
        ("short_code", "short_code = 'abc'".into()),
        ("short_code", "short_code = 'A-1'".into()),
        ("is_professional", "is_professional = 2".into()),
        ("billing_name", "billing_name = ''".into()),
        ("billing_name", format!("billing_name = {}", long(201))),
        ("billing_address", "billing_country = NULL".into()),
        ("billing_address", no_address.into()),
        ("billing_address_line1", "billing_address_line1 = ''".into()),
        (
            "billing_address_line2",
            format!("billing_address_line2 = {}", long(201)),
        ),
        (
            "billing_postal_code",
            format!("billing_postal_code = {}", long(21)),
        ),
        ("billing_city", format!("billing_city = {}", long(101))),
        ("billing_country", "billing_country = 'fr'".into()),
        ("billing_country", "billing_country = 'FRA'".into()),
        ("billing_siren", "billing_siren = '12345678'".into()),
        ("billing_siren", "billing_siren = '12345678A'".into()),
        ("billing_vat_number", "billing_vat_number = 'F1'".into()),
        (
            "billing_vat_number",
            "billing_vat_number = '12345678'".into(),
        ),
        (
            "billing_vat_number",
            "billing_vat_number = 'FR 4473282932'".into(),
        ),
        ("mcp_excluded", "mcp_excluded = 2".into()),
    ];
    for (check, set) in cases {
        // A column set twice in one `UPDATE` takes the last value.
        let message = refused(&mut c, &format!("UPDATE client SET {set}")).await;
        assert!(
            message.ends_with(&format!("ck_client_{check}")),
            "{set}: {message}"
        );
    }
    assert!(stored(&mut c, row.id).await == Some(row));
    // An address is whole or absent: no field at all is fine.
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE client SET {no_address}, billing_country = NULL"
    )))
    .execute(&mut c)
    .await
    .unwrap();
}

#[tokio::test]
async fn one_record_per_person_company_and_short_code() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let owners = [new_person(&mut c).await, new_company(&mut c).await];
    for (i, owner) in owners.into_iter().enumerate() {
        let archived = ClientRow {
            archived_at: Some(at(T0)),
            short_code: Some(format!("CODE{i}")),
            ..client(owner, v.client)
        };
        clients::insert(&mut c, &archived).await.unwrap();
        let again = prospect(owner, v.prospect);
        assert!(refused_with(&clients::insert(&mut c, &again).await, UNIQUE));
    }
    let third = new_person(&mut c).await;
    let taken = ClientRow {
        short_code: Some("CODE1".into()),
        ..client(third, v.client)
    };
    assert!(refused_with(&clients::insert(&mut c, &taken).await, UNIQUE));
    // Any number of records have no short code.
    clients::insert(&mut c, &client(third, v.client))
        .await
        .unwrap();
    let fourth = new_company(&mut c).await;
    clients::insert(&mut c, &client(fourth, v.client))
        .await
        .unwrap();
}

#[tokio::test]
async fn the_triggers_refuse_a_value_of_another_list() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let owner = new_person(&mut c).await;
    let row = full(owner, &v);
    let cases = [
        ("prospect_status_id", v.client),
        ("client_status_id", v.prospect),
        ("source_id", v.area),
        ("expected_area_id", v.source),
    ];
    for (column, wrong) in cases {
        for wrong in [wrong, Id::new()] {
            let mut bad = row.clone();
            match column {
                "prospect_status_id" => bad.prospect_status_id = Some(wrong),
                "client_status_id" => bad.client_status_id = Some(wrong),
                "source_id" => bad.source_id = Some(wrong),
                _ => bad.expected_area_id = Some(wrong),
            }
            let error = clients::insert(&mut c, &bad).await.unwrap_err();
            assert!(
                format!("{error:?}").contains("ref.wrong_list"),
                "insert {column}: {error:?}"
            );
        }
    }
    clients::insert(&mut c, &row).await.unwrap();
    for (column, wrong) in cases {
        let message = refused(&mut c, &format!("UPDATE client SET {column} = '{wrong}'")).await;
        assert_eq!(message, "ref.wrong_list", "update {column}");
    }
}

#[tokio::test]
async fn referenced_contacts_and_values_cannot_be_deleted() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let owners = [new_person(&mut c).await, new_company(&mut c).await];
    for owner in owners {
        clients::insert(
            &mut c,
            &ClientRow {
                short_code: None,
                ..full(owner, &v)
            },
        )
        .await
        .unwrap();
        let error = match owner {
            Owner::Person(id) => persons::delete(&mut c, id).await.unwrap_err(),
            Owner::Company(id) => companies::delete(&mut c, id).await.unwrap_err(),
        };
        assert!(error.is_foreign_key(), "{error:?}");
    }
    for id in [v.prospect, v.client, v.source, v.area] {
        let error = harvey_db::repos::ref_value::delete(&mut c, id)
            .await
            .unwrap_err();
        assert!(error.is_foreign_key(), "{error:?}");
    }
    let unknown = client(Owner::Person(Id::new()), v.client);
    assert!(refused_with(
        &clients::insert(&mut c, &unknown).await,
        FOREIGN_KEY
    ));
}
