//! Migration `0001_base.sql` with the real embedded `MIGRATIONS`: tables, seeds and constraints.

mod common;

use common::*;
use harvey_db::id::SEEDED_USER_ID;
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run};
use harvey_db::time::UtcInstant;
use harvey_db::{LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::{AssertSqlSafe, Row, SqliteConnection};

const SEED_INSTANT: &str = "2026-01-01T00:00:00.000Z";

/// A migrated database of a temp directory, and an observer connection to it.
async fn migrated() -> (tempfile::TempDir, SqliteConnection) {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), LATEST_SCHEMA_VERSION).await;
    run(&db, &NoopHooks).await.unwrap();
    db.close().await;
    let conn = raw_conn(tmp.path()).await;
    (tmp, conn)
}

/// The constraint name SQLite reports for a rejected statement.
async fn rejected(conn: &mut SqliteConnection, sql: impl Into<String>) -> String {
    let err = sqlx::query(AssertSqlSafe(sql.into()))
        .execute(conn)
        .await
        .unwrap_err();
    err.to_string()
}

async fn count(conn: &mut SqliteConnection, table: &str) -> i64 {
    sqlx::query_scalar(AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
        .fetch_one(conn)
        .await
        .unwrap()
}

const LOG: &str = "INSERT INTO change_log (entity, entity_id, action, source, user_id, at, before_json, after_json) \
                   VALUES ('person', 'x', 'create', ?, ?, ?, ?, ?)";

async fn log(
    conn: &mut SqliteConnection,
    source: &str,
    user: &str,
    before: Option<&str>,
    after: Option<&str>,
) -> Result<i64, sqlx::Error> {
    sqlx::query(LOG)
        .bind(source)
        .bind(user)
        .bind(SEED_INSTANT)
        .bind(before)
        .bind(after)
        .execute(conn)
        .await
        .map(|r| r.last_insert_rowid())
}

#[tokio::test]
async fn migrates_from_empty_to_the_latest_version() {
    assert!(LATEST_SCHEMA_VERSION >= 1);
    assert_eq!(MIGRATIONS[0].name, "base");
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), LATEST_SCHEMA_VERSION).await;
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: 0,
            to: LATEST_SCHEMA_VERSION,
            applied: (1..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    db.close().await;

    let (version, names) = observe(tmp.path()).await;
    assert_eq!(version, LATEST_SCHEMA_VERSION);
    for table in ["change_log", "maintenance", "settings", "user"] {
        assert!(names.iter().any(|n| n == table), "{table} in {names:?}");
    }
    for index in [
        "ix_change_log_entity_entity_id_id",
        "ix_change_log_at",
        "ix_change_log_source_id",
    ] {
        assert!(names.iter().any(|n| n == index), "{index} in {names:?}");
    }
}

#[tokio::test]
async fn every_table_is_strict() {
    let (_tmp, mut c) = migrated().await;
    let rows = sqlx::query("SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%'")
        .fetch_all(&mut c)
        .await
        .unwrap();
    let seen: Vec<String> = rows.iter().map(|r| r.get::<String, _>(0)).collect();
    for table in ["change_log", "maintenance", "settings", "user"] {
        assert!(seen.iter().any(|n| n == table), "{table} in {seen:?}");
    }
    for r in rows {
        assert_eq!(
            r.get::<i64, _>(1),
            1,
            "{} is not STRICT",
            r.get::<String, _>(0)
        );
    }
}

#[tokio::test]
async fn seeds_match_the_constants() {
    let (_tmp, mut c) = migrated().await;
    assert_eq!(count(&mut c, "user").await, 1);
    let u = sqlx::query("SELECT id, display_name, email, is_active, created_at, updated_at, created_by, updated_by FROM user")
        .fetch_one(&mut c)
        .await
        .unwrap();
    let id = SEEDED_USER_ID.to_string();
    assert_eq!(u.get::<String, _>("id"), id);
    assert_eq!(u.get::<String, _>("display_name"), "Utilisateur");
    assert_eq!(u.get::<Option<String>, _>("email"), None);
    assert_eq!(u.get::<i64, _>("is_active"), 1);
    assert_eq!(u.get::<String, _>("created_by"), id);
    assert_eq!(u.get::<String, _>("updated_by"), id);
    for col in ["created_at", "updated_at"] {
        let text = u.get::<String, _>(col);
        assert_eq!(text, SEED_INSTANT);
        assert_eq!(text.parse::<UtcInstant>().unwrap().to_string(), text);
    }

    assert_eq!(count(&mut c, "maintenance").await, 1);
    let m = sqlx::query("SELECT id, state, started_at, generation, updated_at FROM maintenance")
        .fetch_one(&mut c)
        .await
        .unwrap();
    assert_eq!(m.get::<i64, _>("id"), 1);
    assert_eq!(m.get::<String, _>("state"), "idle");
    assert_eq!(m.get::<Option<String>, _>("started_at"), None);
    assert_eq!(m.get::<i64, _>("generation"), 0);
    assert_eq!(m.get::<String, _>("updated_at"), SEED_INSTANT);

    assert_eq!(count(&mut c, "settings").await, 0);
    assert_eq!(count(&mut c, "change_log").await, 0);
}

#[tokio::test]
async fn foreign_key_check_is_clean() {
    let (_tmp, mut c) = migrated().await;
    let violations = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&mut c)
        .await
        .unwrap();
    assert!(violations.is_empty());
}

#[tokio::test]
async fn change_log_rejects_bad_values() {
    let (_tmp, mut c) = migrated().await;
    let user = SEEDED_USER_ID.to_string();
    let ok = r#"{"a":1}"#;

    let e = log(&mut c, "cli", &user, None, None).await.unwrap_err();
    assert!(e.to_string().contains("ck_change_log_source"), "{e}");
    let e = log(&mut c, "app", &user, Some("{nope"), None)
        .await
        .unwrap_err();
    assert!(e.to_string().contains("ck_change_log_before_json"), "{e}");
    let e = log(&mut c, "app", &user, Some(ok), Some("{nope"))
        .await
        .unwrap_err();
    assert!(e.to_string().contains("ck_change_log_after_json"), "{e}");
    let e = log(
        &mut c,
        "app",
        "0190a5c0-0000-7000-8000-0000000000ff",
        None,
        None,
    )
    .await
    .unwrap_err();
    assert!(e.to_string().to_lowercase().contains("foreign key"), "{e}");
    assert_eq!(count(&mut c, "change_log").await, 0);

    for source in ["app", "mcp", "widget"] {
        log(&mut c, source, &user, Some(ok), Some("null"))
            .await
            .unwrap();
    }
    log(&mut c, "app", &user, None, None).await.unwrap();
    assert_eq!(count(&mut c, "change_log").await, 4);
}

#[tokio::test]
async fn change_log_ids_increase_and_are_not_reused() {
    let (_tmp, mut c) = migrated().await;
    let user = SEEDED_USER_ID.to_string();
    let a = log(&mut c, "app", &user, None, None).await.unwrap();
    let b = log(&mut c, "mcp", &user, None, None).await.unwrap();
    assert!(b > a);
    sqlx::query("DELETE FROM change_log")
        .execute(&mut c)
        .await
        .unwrap();
    let next = log(&mut c, "widget", &user, None, None).await.unwrap();
    assert!(next > b, "{next} reuses an id <= {b}");
}

async fn put_setting(c: &mut SqliteConnection, json: &str) -> Result<(), sqlx::Error> {
    let user = SEEDED_USER_ID.to_string();
    sqlx::query(
        "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
         VALUES ('k', ?, ?, ?, ?, ?)",
    )
    .bind(json)
    .bind(SEED_INSTANT)
    .bind(SEED_INSTANT)
    .bind(&user)
    .bind(&user)
    .execute(c)
    .await
    .map(|_| ())
}

#[tokio::test]
async fn settings_reject_invalid_json() {
    let (_tmp, mut c) = migrated().await;
    let e = put_setting(&mut c, "{nope").await.unwrap_err();
    assert!(e.to_string().contains("ck_settings_value_json"), "{e}");
    put_setting(&mut c, r#"{"theme":"dark"}"#).await.unwrap();
    assert_eq!(count(&mut c, "settings").await, 1);
}

#[tokio::test]
async fn maintenance_is_a_singleton_with_a_closed_state() {
    let (_tmp, mut c) = migrated().await;
    let e = rejected(
        &mut c,
        "INSERT INTO maintenance (id, state, updated_at) VALUES (2, 'idle', '2026-01-01T00:00:00.000Z')",
    )
    .await;
    assert!(e.contains("ck_maintenance_id"), "{e}");
    let e = rejected(&mut c, "UPDATE maintenance SET state = 'busy'").await;
    assert!(e.contains("ck_maintenance_state"), "{e}");
    for state in ["migrating", "restoring", "idle"] {
        sqlx::query(AssertSqlSafe(format!(
            "UPDATE maintenance SET state = '{state}'"
        )))
        .execute(&mut c)
        .await
        .unwrap();
    }
}

#[tokio::test]
async fn user_is_active_is_a_boolean() {
    let (_tmp, mut c) = migrated().await;
    let id = SEEDED_USER_ID.to_string();
    let e = rejected(&mut c, "UPDATE user SET is_active = 2").await;
    assert!(e.contains("ck_user_is_active"), "{e}");
    let e = rejected(
        &mut c,
        format!(
            "INSERT INTO user (id, display_name, is_active, created_at, updated_at, created_by, updated_by) \
             VALUES ('0190a5c0-0000-7000-8000-000000000002', 'x', 1, 't', 't', '{id}', 'nobody')"
        ),
    )
    .await;
    assert!(e.to_lowercase().contains("foreign key"), "{e}");
    sqlx::query("UPDATE user SET is_active = 0")
        .execute(&mut c)
        .await
        .unwrap();
}
