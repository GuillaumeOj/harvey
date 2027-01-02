//! Migrations `0015_note.sql` and `0016_note_triggers.sql`: the upgrade from schema v14, the constraints and triggers
//! of `note`, and the row operations of `harvey_db::repos::note`.

mod common;

use common::*;
use harvey_db::id::Id;
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::client::{self as clients, Owner};
use harvey_db::repos::note::{self as notes, NoteRow};
use harvey_db::repos::{matter as matters, person as persons, ref_value as ref_values};
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;

/// A note type, a value of another list, and two clients with one matter each.
struct Values {
    kind: Id,
    other_list: Id,
    client: Id,
    matter: Id,
    other_client: Id,
    other_matter: Id,
}

async fn owner(c: &mut SqliteConnection, reference: &str) -> (Id, Id) {
    let contact = person("Secretname", "secretname");
    persons::insert(c, &contact).await.unwrap();
    let client = add_client(c, Owner::Person(contact.id)).await;
    let status = add_value(c, "matter_status", Some("open"), 0).await;
    let row = matter(client, status, reference);
    matters::insert(c, &row).await.unwrap();
    (client, row.id)
}

async fn values(c: &mut SqliteConnection) -> Values {
    let (client, matter) = owner(c, "A").await;
    let (other_client, other_matter) = owner(c, "B").await;
    Values {
        kind: add_value(c, "note_type", None, 0).await,
        other_list: add_value(c, "practice_area", None, 0).await,
        client,
        matter,
        other_client,
        other_matter,
    }
}

fn note(v: &Values, client_id: Option<Id>, matter_id: Option<Id>) -> NoteRow {
    NoteRow {
        id: Id::new(),
        client_id,
        matter_id,
        type_id: v.kind,
        occurred_at: at(T0),
        duration_s: Some(0),
        title: "Secrettitle".into(),
        created_at: at(T0),
        updated_at: at(T0),
        created_by: harvey_db::id::SEEDED_USER_ID,
        updated_by: harvey_db::id::SEEDED_USER_ID,
        body_text: Some("Secretbody".into()),
        body_json: Some(r#"["Secretbody"]"#.into()),
    }
}

async fn stored(c: &mut SqliteConnection, id: Id) -> Option<NoteRow> {
    notes::get(c, id).await.unwrap()
}

#[tokio::test]
async fn creates_the_table_from_empty_and_from_schema_v14() {
    let mut expected = vec![
        "note".to_owned(),
        "ix_note_matter_id_occurred_at_id".into(),
        "ix_note_client_id_occurred_at_id".into(),
        "ix_note_type_id".into(),
    ];
    for event in ["insert", "update"] {
        expected.push(format!("trg_note_type_id_list_{event}"));
        expected.push(format!("trg_note_matter_client_{event}"));
    }

    let empty = tempfile::tempdir().unwrap();
    let db = open_app(empty.path(), LATEST_SCHEMA_VERSION).await;
    run(&db, &NoopHooks).await.unwrap();
    db.close().await;

    let released = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(released.path()), 14, MIGRATIONS)
        .await
        .unwrap();
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: 14,
            to: LATEST_SCHEMA_VERSION,
            applied: (15..=LATEST_SCHEMA_VERSION).collect()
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
async fn round_trips_through_insert_update_and_delete() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = note(&v, Some(v.client), Some(v.matter));
    assert!(stored(&mut c, row.id).await.is_none());
    notes::insert(&mut c, &row).await.unwrap();
    assert!(stored(&mut c, row.id).await == Some(row.clone()));

    // Every column that `update` writes changes; `created_*` is never written.
    let mut changed = NoteRow {
        type_id: add_value(&mut c, "note_type", None, 1).await,
        occurred_at: at("2026-05-01T00:00:00.000Z"),
        duration_s: None,
        title: String::new(),
        updated_at: at("2026-05-02T00:00:00.000Z"),
        created_at: at("2026-05-02T00:00:00.000Z"),
        body_text: None,
        body_json: None,
        client_id: Some(v.other_client),
        matter_id: Some(v.other_matter),
        ..row.clone()
    };
    notes::update(&mut c, &changed).await.unwrap();
    changed.created_at = row.created_at;
    assert!(stored(&mut c, row.id).await == Some(changed));

    let unknown = note(&v, Some(v.client), None);
    assert_eq!(
        notes::update(&mut c, &unknown).await,
        Err(DbError::RowNotFound)
    );
    notes::delete(&mut c, row.id).await.unwrap();
    assert!(stored(&mut c, row.id).await.is_none());
    assert_eq!(
        notes::delete(&mut c, row.id).await,
        Err(DbError::RowNotFound)
    );
}

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = note(&v, Some(v.client), Some(v.matter));
    notes::insert(&mut c, &row).await.unwrap();
    let listed = notes::get_listed(&mut c, row.id).await.unwrap().unwrap();
    let text = format!("{row:?} {listed:?} {:?} {:?}", listed.client, listed.matter);
    assert!(!text.contains("ecret"), "{text}");
    assert!(text.contains(&row.id.to_string()));

    for bad in [
        NoteRow {
            duration_s: Some(-1),
            ..row.clone()
        },
        NoteRow {
            matter_id: Some(v.other_matter),
            ..row.clone()
        },
    ] {
        let error = notes::update(&mut c, &bad).await.unwrap_err();
        assert_no_leak(&error, &["ecret"]);
    }
}

#[tokio::test]
async fn each_check_refuses_what_it_mirrors() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = note(&v, Some(v.client), Some(v.matter));
    notes::insert(&mut c, &row).await.unwrap();

    let long = |n: usize| format!("'{}'", "é".repeat(n));
    let cases = [
        ("owner", "client_id = NULL, matter_id = NULL".to_owned()),
        ("duration_s", "duration_s = -1".into()),
        ("title", format!("title = {}", long(201))),
        ("body_json", "body_json = '['".into()),
    ];
    for (check, set) in cases {
        let message = refused(&mut c, &format!("UPDATE note SET {set}")).await;
        assert!(
            message.ends_with(&format!("ck_note_{check}")),
            "{set}: {message}"
        );
    }
    assert!(stored(&mut c, row.id).await == Some(row));
    assert_eq!(
        code(notes::insert(&mut c, &note(&v, None, None)).await),
        CHECK
    );
    // The bound counts characters.
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE note SET title = {}",
        long(200)
    )))
    .execute(&mut c)
    .await
    .unwrap();
}

#[tokio::test]
async fn the_triggers_refuse_a_value_of_another_list() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    let row = note(&v, Some(v.client), None);
    for wrong in [v.other_list, Id::new()] {
        let bad = NoteRow {
            type_id: wrong,
            ..row.clone()
        };
        let error = notes::insert(&mut c, &bad).await.unwrap_err();
        assert!(format!("{error:?}").contains("ref.wrong_list"), "{error:?}");
    }
    notes::insert(&mut c, &row).await.unwrap();
    let sql = format!("UPDATE note SET type_id = '{}'", v.other_list);
    assert_eq!(refused(&mut c, &sql).await, "ref.wrong_list");
}

#[tokio::test]
async fn the_triggers_keep_a_matter_with_its_client() {
    const MISMATCH: &str = "note.matter_client_mismatch";
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;

    let bad = note(&v, Some(v.client), Some(v.other_matter));
    let error = notes::insert(&mut c, &bad).await.unwrap_err();
    assert!(format!("{error:?}").contains(MISMATCH), "{error:?}");

    // One owner or two consistent ones are accepted.
    for (client, matter) in [(Some(v.client), None), (None, Some(v.other_matter))] {
        notes::insert(&mut c, &note(&v, client, matter))
            .await
            .unwrap();
    }
    let row = note(&v, Some(v.client), Some(v.matter));
    notes::insert(&mut c, &row).await.unwrap();

    // An update of one of the two owners only.
    for set in [
        format!("client_id = '{}'", v.other_client),
        format!("matter_id = '{}'", v.other_matter),
    ] {
        let sql = format!("UPDATE note SET {set} WHERE id = '{}'", row.id);
        assert_eq!(refused(&mut c, &sql).await, MISMATCH, "{set}");
    }
    assert!(stored(&mut c, row.id).await == Some(row));
}

#[tokio::test]
async fn what_a_note_names_cannot_be_deleted() {
    let (_tmp, mut c) = latest().await;
    let v = values(&mut c).await;
    notes::insert(&mut c, &note(&v, Some(v.client), Some(v.matter)))
        .await
        .unwrap();
    sqlx::query("DELETE FROM matter")
        .execute(&mut c)
        .await
        .unwrap_err();
    for error in [
        clients::delete(&mut c, v.client).await.unwrap_err(),
        ref_values::delete(&mut c, v.kind).await.unwrap_err(),
    ] {
        assert!(error.is_foreign_key(), "{error:?}");
    }
    let unknown = note(&v, Some(Id::new()), None);
    assert_eq!(code(notes::insert(&mut c, &unknown).await), FOREIGN_KEY);
}
