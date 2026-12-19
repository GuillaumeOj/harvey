//! Migration `0003_firm_profile.sql`: the seeded singleton, its constraints, and `harvey_db::repos::firm_profile`.

mod common;

use common::*;
use harvey_db::id::SEEDED_USER_ID;
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::firm_profile::{self as repo, FirmProfileRow};
use harvey_db::time::UtcInstant;
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::{AssertSqlSafe, SqliteConnection};

async fn latest() -> (tempfile::TempDir, SqliteConnection) {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), LATEST_SCHEMA_VERSION).await;
    run(&db, &NoopHooks).await.unwrap();
    db.close().await;
    let conn = raw_conn(tmp.path()).await;
    (tmp, conn)
}

#[tokio::test]
async fn upgrades_from_schema_v2_with_one_seeded_row() {
    let tmp = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(tmp.path()), 2, MIGRATIONS)
        .await
        .unwrap();
    let outcome = run(&db, &NoopHooks).await.unwrap();
    assert_eq!(
        outcome,
        MigrationOutcome::Migrated {
            from: 2,
            to: LATEST_SCHEMA_VERSION,
            applied: (3..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    db.close().await;
    let (version, names) = observe(tmp.path()).await;
    assert_eq!(version, LATEST_SCHEMA_VERSION);
    assert!(names.iter().any(|n| n == "firm_profile"), "{names:?}");
}

#[tokio::test]
async fn migrating_from_empty_seeds_exactly_one_row() {
    let (_tmp, mut c) = latest().await;
    let row = repo::get(&mut c).await.unwrap().unwrap();
    assert_eq!(row.id, "firm");
    assert_eq!(row.country, "FR");
    assert_eq!(row.vat_regime, "cash");
    assert_eq!(row.created_by, SEEDED_USER_ID);
    assert_eq!(row.created_at, row.updated_at);
    assert_eq!(row.created_at.to_string(), "2026-01-01T00:00:00.000Z");
    for optional in [
        &row.name,
        &row.address_line1,
        &row.address_line2,
        &row.postal_code,
        &row.city,
        &row.siren,
        &row.siret,
        &row.vat_number,
        &row.bar,
        &row.mediator,
        &row.payment_terms,
    ] {
        assert_eq!(optional, &None);
    }
    assert_eq!(row.late_rate_bp, None);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM firm_profile")
        .fetch_one(&mut c)
        .await
        .unwrap();
    assert_eq!(n, 1);
}

/// The SQLite message of a refused statement.
async fn refused(c: &mut SqliteConnection, sql: &str) -> String {
    match sqlx::query(AssertSqlSafe(sql.to_owned())).execute(c).await {
        Err(sqlx::Error::Database(e)) => e.message().to_owned(),
        other => panic!("not refused: {sql}: {other:?}"),
    }
}

#[tokio::test]
async fn another_id_is_refused() {
    let (_tmp, mut c) = latest().await;
    let msg = refused(
        &mut c,
        "INSERT INTO firm_profile (id, created_at, updated_at, created_by, updated_by) \
         VALUES ('other', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', \
         '0190a5c0-0000-7000-8000-000000000001', '0190a5c0-0000-7000-8000-000000000001')",
    )
    .await;
    assert!(msg.contains("ck_firm_profile_id"), "{msg}");
    let msg = refused(&mut c, "UPDATE firm_profile SET id = 'other'").await;
    assert!(msg.contains("ck_firm_profile_id"), "{msg}");
}

#[tokio::test]
async fn constraints_refuse_bad_values() {
    let (_tmp, mut c) = latest().await;
    let long = |n: usize| "x".repeat(n);
    let cases: Vec<(&str, String)> = vec![
        ("name", "name = ''".into()),
        ("name", format!("name = '{}'", long(201))),
        ("address_line1", format!("address_line1 = '{}'", long(201))),
        ("address_line2", format!("address_line2 = '{}'", long(201))),
        ("postal_code", format!("postal_code = '{}'", long(21))),
        ("city", format!("city = '{}'", long(101))),
        ("country", "country = 'fr'".into()),
        ("country", "country = 'FRA'".into()),
        ("country", "country = 'F1'".into()),
        ("siren", "siren = '12345678'".into()),
        ("siren", "siren = '12345678A'".into()),
        ("siret", "siret = '1234567890123'".into()),
        ("siret", "siret = '1234567890123A'".into()),
        ("vat_number", "vat_number = 'FR1234567890'".into()),
        ("vat_number", "vat_number = 'DE123456789012'".into()),
        ("vat_number", "vat_number = 'FR1234567890A'".into()),
        ("vat_number", "vat_number = 'fr12345678901'".into()),
        ("bar", format!("bar = '{}'", long(101))),
        ("vat_regime", "vat_regime = 'other'".into()),
        ("mediator", format!("mediator = '{}'", long(1001))),
        ("payment_terms", format!("payment_terms = '{}'", long(1001))),
        ("late_rate_bp", "late_rate_bp = -1".into()),
    ];
    for (name, set) in cases {
        let msg = refused(&mut c, &format!("UPDATE firm_profile SET {set}")).await;
        assert!(
            msg.contains(&format!("ck_firm_profile_{name}")),
            "{set}: {msg}"
        );
    }
    // The limits themselves are accepted.
    sqlx::query(AssertSqlSafe(format!(
        "UPDATE firm_profile SET name = '{}', siren = '732829320', siret = '73282932000074', \
         vat_number = 'FR44732829320', late_rate_bp = 0, vat_regime = 'franchise'",
        long(200)
    )))
    .execute(&mut c)
    .await
    .unwrap();
}

#[tokio::test]
async fn repo_updates_the_editable_columns_only() {
    let (_tmp, mut c) = latest().await;
    let mut row = repo::get(&mut c).await.unwrap().unwrap();
    let created_at = row.created_at;
    row.name = Some("Cabinet".into());
    row.late_rate_bp = Some(300);
    row.vat_regime = "debit".into();
    row.updated_at = "2026-02-01T00:00:00.000Z".parse::<UtcInstant>().unwrap();
    row.created_at = row.updated_at; // never written
    repo::update(&mut c, &row).await.unwrap();
    let back = repo::get(&mut c).await.unwrap().unwrap();
    assert_eq!(back.name.as_deref(), Some("Cabinet"));
    assert_eq!(back.late_rate_bp, Some(300));
    assert_eq!(back.vat_regime, "debit");
    assert_eq!(back.updated_at, row.updated_at);
    assert_eq!(back.created_at, created_at);
}

#[tokio::test]
async fn repo_reports_a_missing_row_and_a_refused_value() {
    let (_tmp, mut c) = latest().await;
    let mut row = repo::get(&mut c).await.unwrap().unwrap();
    row.siren = Some("bad".into());
    assert!(matches!(
        repo::update(&mut c, &row).await,
        Err(DbError::Sqlite { .. })
    ));
    sqlx::query("DELETE FROM firm_profile")
        .execute(&mut c)
        .await
        .unwrap();
    assert!(repo::get(&mut c).await.unwrap().is_none());
    assert_eq!(
        repo::update(&mut c, &FirmProfileRow { siren: None, ..row }).await,
        Err(DbError::RowNotFound)
    );
}

#[tokio::test]
async fn debug_shows_the_id_only() {
    let (_tmp, mut c) = latest().await;
    let mut row = repo::get(&mut c).await.unwrap().unwrap();
    row.name = Some("Cabinet Secret".into());
    row.siren = Some("732829320".into());
    let text = format!("{row:?}");
    assert_eq!(text, "FirmProfileRow { id: \"firm\", .. }");
}
