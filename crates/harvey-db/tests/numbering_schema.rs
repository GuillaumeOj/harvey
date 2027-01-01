//! Migration `0010_numbering.sql`: the upgrade from schema v9, the seed, the constraints and the one active scheme per
//! target.

mod common;

use common::*;
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::numbering as repo;
use harvey_db::{LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::{AssertSqlSafe, SqliteConnection};

const SEEDED: &str = "0190a5c0-0000-7000-8000-000000000002";
const AUDIT: &str =
    "'t', 't', '0190a5c0-0000-7000-8000-000000000001', '0190a5c0-0000-7000-8000-000000000001'";

fn scheme(id: &str, target: &str, pattern: &str, reset: &str, scope: &str, active: i64) -> String {
    format!(
        "INSERT INTO numbering_scheme \
         (id, target, pattern, reset, scope, active, created_at, updated_at, created_by, updated_by) \
         VALUES ('{id}', '{target}', '{pattern}', '{reset}', '{scope}', {active}, {AUDIT})"
    )
}

fn counter(scheme_id: &str, period_key: &str, next_value: i64) -> String {
    format!(
        "INSERT INTO numbering_counter \
         (scheme_id, period_key, scope_key, next_value, created_at, updated_at, created_by, updated_by) \
         VALUES ('{scheme_id}', '{period_key}', '', {next_value}, {AUDIT})"
    )
}

async fn accepted(c: &mut SqliteConnection, sql: &str) {
    sqlx::query(AssertSqlSafe(sql.to_owned()))
        .execute(c)
        .await
        .unwrap();
}

async fn assert_seeded(c: &mut SqliteConnection) {
    let rows = repo::schemes(c).await.unwrap();
    assert_eq!(rows.len(), 1);
    let row = &rows[0];
    assert_eq!(row.id.to_string(), SEEDED);
    assert_eq!(
        (
            row.target.as_str(),
            row.pattern.as_str(),
            row.reset.as_str(),
            row.scope.as_str(),
            row.active
        ),
        ("matter", "{YYYY}-{SEQ:4}", "yearly", "global", true)
    );
    assert_eq!(row.created_at, at("2026-01-01T00:00:00.000Z"));
    assert_eq!(row.updated_at, row.created_at);
    assert!(!format!("{row:?}").contains("SEQ"));
}

#[tokio::test]
async fn an_empty_database_has_the_seeded_matter_scheme() {
    let (_tmp, mut c) = latest().await;
    assert_seeded(&mut c).await;
}

#[tokio::test]
async fn upgrades_from_schema_v9() {
    let tmp = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(tmp.path()), 9, MIGRATIONS)
        .await
        .unwrap();
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: 9,
            to: LATEST_SCHEMA_VERSION,
            applied: (10..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    db.close().await;
    assert_seeded(&mut raw_conn(tmp.path()).await).await;
}

#[tokio::test]
async fn every_check_refuses() {
    let (_tmp, mut c) = latest().await;
    let long = "x".repeat(101);
    for (sql, constraint) in [
        (
            scheme("a", "estimate", "p", "never", "global", 0),
            "ck_numbering_scheme_target",
        ),
        (
            scheme("a", "matter", "", "never", "global", 0),
            "ck_numbering_scheme_pattern",
        ),
        (
            scheme("a", "matter", &long, "never", "global", 0),
            "ck_numbering_scheme_pattern",
        ),
        (
            scheme("a", "matter", "p", "weekly", "global", 0),
            "ck_numbering_scheme_reset",
        ),
        (
            scheme("a", "matter", "p", "never", "team", 0),
            "ck_numbering_scheme_scope",
        ),
        (
            scheme("a", "matter", "p", "never", "global", 2),
            "ck_numbering_scheme_active",
        ),
        (
            scheme("a", "invoice", "p", "never", "practice_area", 0),
            "ck_numbering_scheme_invoice_scope",
        ),
        (counter(SEEDED, "26", 1), "ck_numbering_counter_period_key"),
        (
            counter(SEEDED, "2026-1", 1),
            "ck_numbering_counter_period_key",
        ),
        (
            counter(SEEDED, "2026", 0),
            "ck_numbering_counter_next_value",
        ),
        (counter("unknown", "2026", 1), "FOREIGN KEY"),
    ] {
        let message = refused(&mut c, &sql).await;
        assert!(message.contains(constraint), "{constraint}: {message}");
    }
    for period_key in ["", "2026", "2026-03"] {
        accepted(&mut c, &counter(SEEDED, period_key, 1)).await;
    }
    refused(&mut c, &counter(SEEDED, "2026", 2)).await;
    refused(
        &mut c,
        &format!("DELETE FROM numbering_scheme WHERE id = '{SEEDED}'"),
    )
    .await;
}

/// A restore copies schemes from a database it cannot trust: a refused row is left out, and is no error.
#[tokio::test]
async fn insert_if_absent_leaves_out_a_row_it_cannot_take() {
    let (_tmp, mut c) = latest().await;
    let seeded = repo::schemes(&mut c).await.unwrap().remove(0);
    // The id is there already.
    repo::insert_scheme_if_absent(&mut c, &seeded)
        .await
        .unwrap();

    let mut copy = seeded.clone();
    copy.id = harvey_db::id::Id::new();
    copy.active = false;
    let mut unknown_author = copy.clone();
    unknown_author.created_by = harvey_db::id::UserId::new();
    repo::insert_scheme_if_absent(&mut c, &unknown_author)
        .await
        .unwrap();
    assert_eq!(repo::schemes(&mut c).await.unwrap(), [seeded]);

    repo::insert_scheme_if_absent(&mut c, &copy).await.unwrap();
    assert_eq!(repo::schemes(&mut c).await.unwrap().len(), 2);
}

#[tokio::test]
async fn one_active_scheme_per_target() {
    let (_tmp, mut c) = latest().await;
    refused(&mut c, &scheme("a", "matter", "p", "never", "global", 1)).await;
    accepted(&mut c, &scheme("b", "matter", "p", "never", "global", 0)).await;
    accepted(&mut c, &scheme("c", "matter", "p", "never", "global", 0)).await;
    accepted(&mut c, &scheme("d", "invoice", "p", "never", "global", 1)).await;
    refused(&mut c, &scheme("e", "invoice", "p", "never", "global", 1)).await;
}
