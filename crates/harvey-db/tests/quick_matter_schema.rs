//! Migration `0015_quick_matter.sql`: the upgrade from schema v14, the constraints of `pinned_matter` and
//! `recent_matter`, and `harvey_db::repos::quick_matter`.

mod common;

use common::*;
use harvey_db::id::{Id, SEEDED_USER_ID};
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::client::Owner;
use harvey_db::repos::matter::{self as matters, MatterRow};
use harvey_db::repos::person::PersonRow;
use harvey_db::repos::quick_matter::{self as repo, PinnedMatterRow, RecentMatterRow};
use harvey_db::repos::{company as companies, person as persons};
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;

const LATER: &str = "2026-02-01T00:00:00.000Z";

/// `N` matters of one person, in the order of their ids.
async fn add_matters<const N: usize>(c: &mut SqliteConnection) -> [Id; N] {
    let contact = PersonRow {
        first_name: Some("Secretfirst".into()),
        ..person("Secretlast", "secretlast")
    };
    persons::insert(c, &contact).await.unwrap();
    let client = add_client(c, Owner::Person(contact.id)).await;
    let status = add_value(c, "matter_status", Some("open"), 0).await;
    let mut ids = [Id::new(); N];
    for (index, id) in ids.iter_mut().enumerate() {
        let row = matter(client, status, &format!("SECRETREF{index}"));
        matters::insert(c, &row).await.unwrap();
        *id = row.id;
    }
    ids
}

fn pin(matter_id: Id, position: i64) -> PinnedMatterRow {
    PinnedMatterRow {
        matter_id,
        position,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

fn recent(matter_id: Id, last_used_at: &str) -> RecentMatterRow {
    RecentMatterRow {
        matter_id,
        last_used_at: at(last_used_at),
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

#[tokio::test]
async fn creates_the_tables_from_empty_and_from_schema_v14() {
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
        for name in [
            "pinned_matter",
            "recent_matter",
            "ix_recent_matter_last_used_at",
        ] {
            assert!(names.iter().any(|n| n == name), "{name} in {names:?}");
        }
    }
}

#[tokio::test]
async fn pins_round_trip_in_their_order() {
    let (_tmp, mut c) = latest().await;
    let [a, b] = add_matters(&mut c).await;
    repo::insert_pin(&mut c, &pin(a, 1)).await.unwrap();
    repo::insert_pin(&mut c, &pin(b, 0)).await.unwrap();
    assert_eq!(repo::pins(&mut c).await.unwrap(), [pin(b, 0), pin(a, 1)]);
    assert!(repo::is_pinned(&mut c, a).await.unwrap());

    // `created_*` is never written again. Two pins can share a position halfway through a renumbering.
    let moved = PinnedMatterRow {
        created_at: at(LATER),
        updated_at: at(LATER),
        ..pin(a, 0)
    };
    repo::update_pin(&mut c, &moved).await.unwrap();
    let stored = PinnedMatterRow {
        created_at: at(T0),
        ..moved
    };
    assert_eq!(repo::pins(&mut c).await.unwrap(), [stored, pin(b, 0)]);

    repo::delete_pin(&mut c, a).await.unwrap();
    repo::delete_pin(&mut c, a).await.unwrap();
    assert!(!repo::is_pinned(&mut c, a).await.unwrap());
    assert_eq!(repo::pins(&mut c).await.unwrap(), [pin(b, 0)]);
    assert_eq!(
        repo::update_pin(&mut c, &pin(a, 0)).await,
        Err(DbError::RowNotFound)
    );
}

#[tokio::test]
async fn recents_round_trip_latest_first() {
    let (_tmp, mut c) = latest().await;
    let [a, b, d] = add_matters(&mut c).await;
    for row in [recent(a, T0), recent(b, LATER), recent(d, LATER)] {
        repo::upsert_recent(&mut c, &row).await.unwrap();
    }
    let all = [recent(d, LATER), recent(b, LATER), recent(a, T0)];
    assert_eq!(repo::recents(&mut c).await.unwrap(), all);

    let used = RecentMatterRow {
        created_at: at(LATER),
        updated_at: at(LATER),
        ..recent(a, "2026-03-01T00:00:00.000Z")
    };
    repo::upsert_recent(&mut c, &used).await.unwrap();
    repo::delete_recent(&mut c, b).await.unwrap();
    repo::delete_recent(&mut c, b).await.unwrap();
    let stored = RecentMatterRow {
        created_at: at(T0),
        ..used
    };
    assert_eq!(
        repo::recents(&mut c).await.unwrap(),
        [stored, recent(d, LATER)]
    );
}

#[tokio::test]
async fn the_tables_refuse_what_the_service_never_writes() {
    let (_tmp, mut c) = latest().await;
    let [a, b] = add_matters(&mut c).await;
    assert_eq!(code(repo::insert_pin(&mut c, &pin(a, -1)).await), CHECK);
    let unknown = Id::new();
    assert_eq!(
        code(repo::insert_pin(&mut c, &pin(unknown, 0)).await),
        FOREIGN_KEY
    );
    assert_eq!(
        code(repo::upsert_recent(&mut c, &recent(unknown, T0)).await),
        FOREIGN_KEY
    );
    repo::insert_pin(&mut c, &pin(a, 0)).await.unwrap();
    assert!(
        repo::insert_pin(&mut c, &pin(a, 1)).await.is_err(),
        "pinned once"
    );
    repo::upsert_recent(&mut c, &recent(b, T0)).await.unwrap();
    for id in [a, b] {
        let message = refused(&mut c, &format!("DELETE FROM matter WHERE id = '{id}'")).await;
        assert!(message.contains("FOREIGN KEY"), "{message}");
    }
}

#[tokio::test]
async fn the_list_has_the_pins_then_the_other_recents() {
    let (_tmp, mut c) = latest().await;
    let [pinned_old, pinned_new, used, used_last, archived] = add_matters(&mut c).await;
    let firm = company("Secretcompany");
    companies::insert(&mut c, &firm).await.unwrap();
    let client = add_client(&mut c, Owner::Company(firm.id)).await;
    let status = add_value(&mut c, "matter_status", Some("open"), 1).await;
    let of_company = matter(client, status, "SECRETREF9");
    matters::insert(&mut c, &of_company).await.unwrap();

    repo::insert_pin(&mut c, &pin(pinned_old, 1)).await.unwrap();
    repo::insert_pin(&mut c, &pin(pinned_new, 0)).await.unwrap();
    repo::insert_pin(&mut c, &pin(archived, 2)).await.unwrap();
    for row in [
        recent(pinned_old, LATER),
        recent(used, "2026-01-02T00:00:00.000Z"),
        recent(used_last, "2026-01-03T00:00:00.000Z"),
        recent(of_company.id, T0),
        recent(archived, LATER),
    ] {
        repo::upsert_recent(&mut c, &row).await.unwrap();
    }
    let stored = matters::get(&mut c, archived).await.unwrap().unwrap();
    let gone = MatterRow {
        archived_at: Some(at(LATER)),
        ..stored
    };
    matters::update(&mut c, &gone).await.unwrap();

    let rows = repo::list(&mut c, 10).await.unwrap();
    let lines: Vec<_> = rows
        .iter()
        .map(|row| (row.matter_id, row.pinned, row.last_used_at.is_some()))
        .collect();
    assert_eq!(
        lines,
        [
            (pinned_new, true, false),
            (pinned_old, true, true),
            (used_last, false, true),
            (used, false, true),
            (of_company.id, false, true),
        ]
    );
    assert_eq!(rows[1].last_used_at, Some(at(LATER)));
    assert_eq!(rows[0].reference, "SECRETREF1");
    assert_eq!(rows[0].title, "SECRETREF1");
    assert_eq!(rows[0].client_first_name.as_deref(), Some("Secretfirst"));
    assert_eq!(rows[0].client_name, "Secretlast");
    assert_eq!(rows[4].client_first_name, None);
    assert_eq!(rows[4].client_name, "Secretcompany");
    assert!(!format!("{rows:?}").to_lowercase().contains("secret"));

    assert!(repo::list(&mut c, 3).await.unwrap() == rows[..3]);
    assert!(repo::list(&mut c, 0).await.unwrap().is_empty());
}
