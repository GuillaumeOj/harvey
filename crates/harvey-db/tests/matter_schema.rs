//! Migrations `0011_matter.sql` and `0012_matter_triggers.sql`: the upgrade from schema v10, the constraints, the unique
//! reference and list triggers of `matter`, and the row operations of `harvey_db::repos::matter`.

mod common;

use common::*;
use harvey_db::id::Id;
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::client::{self as clients, Owner};
use harvey_db::repos::matter::{self as matters, MatterRow};
use harvey_db::repos::{person as persons, ref_value as ref_values};
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;

/// A client and one value of each list a matter uses.
struct Values {
    client: Id,
    open: Id,
    closed: Id,
    area: Id,
}

async fn new_client(c: &mut SqliteConnection) -> Id {
    let contact = person("Dupont", "dupont");
    persons::insert(c, &contact).await.unwrap();
    let status = add_value(c, "client_status", Some("active"), 0).await;
    let row = client(Owner::Person(contact.id), status);
    clients::insert(c, &row).await.unwrap();
    row.id
}

async fn values(c: &mut SqliteConnection) -> Values {
    Values {
        client: new_client(c).await,
        open: add_value(c, "matter_status", Some("open"), 0).await,
        closed: add_value(c, "matter_status", Some("closed"), 1).await,
        area: add_value(c, "practice_area", None, 0).await,
    }
}

/// Every optional column set.
fn full(v: &Values) -> MatterRow {
    MatterRow {
        title: "Secrettitle".into(),
        search_title: "secrettitle\nsecretref".into(),
        practice_area_id: Some(v.area),
        closed_at: Some(at("2026-03-04T05:06:07.008Z")),
        summary_json: Some(r#"{"blocks":["Secretsummary"]}"#.into()),
        summary_text: Some("Secretsummary".into()),
        mcp_excluded: true,
        archived_at: Some(at(T0)),
        ..matter(v.client, v.open, "SECRETREF")
    }
}

async fn stored(c: &mut SqliteConnection, id: Id) -> Option<MatterRow> {
    matters::get(c, id).await.unwrap()
}

#[tokio::test]
async fn creates_the_table_from_empty_and_from_schema_v10() {
    let mut expected = vec![
        "matter".to_owned(),
        "ux_matter_reference".into(),
        "ix_matter_client_id".into(),
        "ix_matter_status_id".into(),
        "ix_matter_archived_at".into(),
    ];
    for column in ["practice_area_id", "status_id"] {
        for event in ["insert", "update"] {
            expected.push(format!("trg_matter_{column}_list_{event}"));
        }
    }

    let empty = tempfile::tempdir().unwrap();
    let db = open_app(empty.path(), LATEST_SCHEMA_VERSION).await;
    run(&db, &NoopHooks).await.unwrap();
    db.close().await;

    let released = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(released.path()), 10, MIGRATIONS)
        .await
        .unwrap();
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: 10,
            to: LATEST_SCHEMA_VERSION,
            applied: (11..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    db.close().await;

    for root in [empty.path(), released.path()] {
        let (_, names) = observe(root).await;
        for name in &expected {
            assert!(names.contains(name), "{name} in {names:?}");
        }
    }
}

#[tokio::test]
async fn round_trips_through_get_and_update() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = full(&v);
    assert!(stored(&mut c, row.id).await.is_none());
    matters::insert(&mut c, &row).await.unwrap();
    assert!(stored(&mut c, row.id).await == Some(row.clone()));

    // Every column that `update` writes changes; the client and `created_*` are never written.
    let mut changed = MatterRow {
        id: row.id,
        updated_at: at("2026-05-01T00:00:00.000Z"),
        opened_date: "2026-05-02".parse().unwrap(),
        ..matter(Id::new(), v.closed, "2026-0002")
    };
    changed.created_at = changed.updated_at;
    matters::update(&mut c, &changed).await.unwrap();
    changed.client_id = row.client_id;
    changed.created_at = row.created_at;
    assert!(stored(&mut c, row.id).await == Some(changed));
    matters::update(&mut c, &row).await.unwrap();
    assert!(stored(&mut c, row.id).await == Some(row));

    let unknown = matter(v.client, v.open, "2026-0003");
    assert_eq!(
        matters::update(&mut c, &unknown).await,
        Err(DbError::RowNotFound)
    );
}

#[tokio::test]
async fn debug_shows_no_value() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = full(&v);
    matters::insert(&mut c, &row).await.unwrap();
    let names = matters::names(&mut c, &[row.id]).await.unwrap();
    let text = format!("{row:?} {names:?}");
    for value in ["Secret", "SECRETREF", "secret", "2026-01-01"] {
        assert!(!text.contains(value), "{value} in {text}");
    }
    assert!(text.contains(&row.id.to_string()));
}

#[tokio::test]
async fn each_check_refuses_what_it_mirrors() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = full(&v);
    matters::insert(&mut c, &row).await.unwrap();

    let long = |n: usize| format!("'{}'", "é".repeat(n));
    let cases = [
        ("reference", "reference = ''".to_owned()),
        ("reference", format!("reference = {}", long(201))),
        ("title", "title = ''".into()),
        ("title", format!("title = {}", long(201))),
        ("opened_date", "opened_date = '2026-2-3'".into()),
        ("summary_json", "summary_json = '{'".into()),
        ("mcp_excluded", "mcp_excluded = 2".into()),
    ];
    for (check, set) in cases {
        let message = refused(&mut c, &format!("UPDATE matter SET {set}")).await;
        assert!(
            message.ends_with(&format!("ck_matter_{check}")),
            "{set}: {message}"
        );
    }
    assert!(stored(&mut c, row.id).await == Some(row));
    // The bounds count characters, and an empty summary is no summary.
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE matter SET reference = {0}, title = {0}, summary_json = NULL",
        long(200)
    )))
    .execute(&mut c)
    .await
    .unwrap();
}

#[tokio::test]
async fn a_reference_is_unique_over_every_matter() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let archived = MatterRow {
        archived_at: Some(at(T0)),
        ..matter(v.client, v.open, "REF-a")
    };
    matters::insert(&mut c, &archived).await.unwrap();
    let again = matters::insert(&mut c, &matter(v.client, v.open, "REF-a")).await;
    assert_eq!(code(again), UNIQUE);
    // Case counts.
    let other = matter(v.client, v.open, "REF-A");
    matters::insert(&mut c, &other).await.unwrap();
    let taken = MatterRow {
        reference: "REF-a".into(),
        ..other
    };
    assert_eq!(code(matters::update(&mut c, &taken).await), UNIQUE);
}

#[tokio::test]
async fn the_triggers_refuse_a_value_of_another_list() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = full(&v);
    let cases = [("status_id", v.area), ("practice_area_id", v.open)];
    for (column, wrong) in cases {
        for wrong in [wrong, Id::new()] {
            let mut bad = row.clone();
            if column == "status_id" {
                bad.status_id = wrong;
            } else {
                bad.practice_area_id = Some(wrong);
            }
            let error = matters::insert(&mut c, &bad).await.unwrap_err();
            assert!(
                format!("{error:?}").contains("ref.wrong_list"),
                "insert {column}: {error:?}"
            );
        }
    }
    matters::insert(&mut c, &row).await.unwrap();
    for (column, wrong) in cases {
        let message = refused(&mut c, &format!("UPDATE matter SET {column} = '{wrong}'")).await;
        assert_eq!(message, "ref.wrong_list", "update {column}");
    }
}

#[tokio::test]
async fn referenced_clients_and_values_cannot_be_deleted() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    matters::insert(&mut c, &full(&v)).await.unwrap();
    let error = clients::delete(&mut c, v.client).await.unwrap_err();
    assert!(error.is_foreign_key(), "{error:?}");
    for id in [v.open, v.area] {
        let error = ref_values::delete(&mut c, id).await.unwrap_err();
        assert!(error.is_foreign_key(), "{error:?}");
    }
    let unknown = matter(Id::new(), v.open, "2026-0001");
    assert_eq!(code(matters::insert(&mut c, &unknown).await), FOREIGN_KEY);
}

#[tokio::test]
async fn the_live_matters_of_a_client_by_semantic_in_creation_order() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let other_client = new_client(&mut c).await;
    let waiting = add_value(&mut c, "matter_status", Some("open"), 2).await;
    let first = matter(v.client, waiting, "z");
    let second = matter(v.client, v.open, "a");
    let archived = MatterRow {
        archived_at: Some(at(T0)),
        ..matter(v.client, v.open, "archived")
    };
    for row in [
        &second,
        &first,
        &archived,
        &matter(v.client, v.closed, "closed"),
        &matter(other_client, v.open, "other"),
    ] {
        matters::insert(&mut c, row).await.unwrap();
    }
    let found = matters::live_of_client(&mut c, v.client, "open")
        .await
        .unwrap();
    let mut expected = vec![first, second];
    expected.sort_by_key(|row| row.id);
    assert!(found == expected);
}

#[tokio::test]
async fn names_give_what_a_mention_shows() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = full(&v);
    matters::insert(&mut c, &row).await.unwrap();
    assert!(matters::names(&mut c, &[]).await.unwrap().is_empty());
    let found = matters::names(&mut c, &[row.id, Id::new()]).await.unwrap();
    assert_eq!(found.len(), 1);
    let name = &found[0];
    assert_eq!(
        (name.id, name.reference.as_str(), name.title.as_str()),
        (row.id, "SECRETREF", "Secrettitle")
    );
    assert_eq!(name.archived_at, row.archived_at);
}
