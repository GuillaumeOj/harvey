//! Migration `0002_ref_value.sql`: the upgrade from schema v1, the table's constraints and indexes, and the repo
//! functions of `harvey_db::repos::ref_value`.

mod common;

use common::*;
use harvey_db::id::{Id, SEEDED_USER_ID};
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::ref_value::{self as repo, RefValueRow};
use harvey_db::time::UtcInstant;
use harvey_db::{DbError, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;

const SEED_INSTANT: &str = "2026-01-01T00:00:00.000Z";

fn row(list: &str, label: &str) -> RefValueRow {
    let t: UtcInstant = SEED_INSTANT.parse().unwrap();
    RefValueRow {
        id: Id::new(),
        list: list.into(),
        label: label.into(),
        code: None,
        color: "ocre".into(),
        position: 0,
        semantic: None,
        is_default: false,
        active: true,
        created_at: t,
        updated_at: t,
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

/// A database at the latest version, as a writer connection for the test.
async fn latest() -> (tempfile::TempDir, SqliteConnection) {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), LATEST_SCHEMA_VERSION).await;
    run(&db, &NoopHooks).await.unwrap();
    db.close().await;
    let conn = raw_conn(tmp.path()).await;
    (tmp, conn)
}

/// The SQLite message of a refused insert.
async fn refused(c: &mut SqliteConnection, r: &RefValueRow) -> String {
    match repo::insert(c, r).await {
        Err(DbError::Sqlite { code, constraint }) => format!("{code} {constraint:?}"),
        other => panic!("not refused: {other:?} {r:?}"),
    }
}

#[tokio::test]
async fn upgrades_from_schema_v1() {
    let tmp = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(tmp.path()), 1, MIGRATIONS)
        .await
        .unwrap();
    harvey_db::write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            sqlx::query(
                "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
                 VALUES ('k', '1', ?, ?, ?, ?)",
            )
            .bind(SEED_INSTANT)
            .bind(SEED_INSTANT)
            .bind(SEEDED_USER_ID)
            .bind(SEEDED_USER_ID)
            .execute(&mut *c)
            .await?;
            sqlx::query(
                "INSERT INTO change_log (entity, entity_id, action, source, user_id, at) \
                 VALUES ('settings', 'k', 'create', 'app', ?, ?)",
            )
            .bind(SEEDED_USER_ID)
            .bind(SEED_INSTANT)
            .execute(&mut *c)
            .await?;
            Ok(())
        })
    })
    .await
    .unwrap();

    let outcome = run(&db, &NoopHooks).await.unwrap();
    assert_eq!(
        outcome,
        MigrationOutcome::Migrated {
            from: 1,
            to: LATEST_SCHEMA_VERSION,
            applied: (2..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    let (settings, logs, values): (i64, i64, i64) = harvey_db::read::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            Ok(sqlx::query_as(
                "SELECT (SELECT count(*) FROM settings), (SELECT count(*) FROM change_log), \
                 (SELECT count(*) FROM ref_value)",
            )
            .fetch_one(c)
            .await?)
        })
    })
    .await
    .unwrap();
    assert_eq!((settings, logs, values), (1, 1, 0));
    db.close().await;

    let (version, names) = observe(tmp.path()).await;
    assert_eq!(version, LATEST_SCHEMA_VERSION);
    for name in [
        "ref_value",
        "ux_ref_value_list_label",
        "ux_ref_value_list_code",
        "ux_ref_value_list_default",
        "ix_ref_value_list_position",
    ] {
        assert!(names.iter().any(|n| n == name), "{name} in {names:?}");
    }
}

#[tokio::test]
async fn constraints_refuse_bad_rows() {
    let (_tmp, mut c) = latest().await;
    let ck = |name: &str| format!("275 Some({name:?})");

    let mut r = row("unknown_list", "x");
    assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_list"));
    r = row("note_type", "");
    assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_label"));
    r = row("note_type", &"x".repeat(101));
    assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_label"));
    // 100 characters, not bytes.
    repo::insert(&mut c, &row("note_type", &"é".repeat(100)))
        .await
        .unwrap();
    r = row("note_type", "x");
    r.color = "rouge".into();
    assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_color"));
    r = row("note_type", "x");
    r.position = -1;
    assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_position"));
    for code in ["fam", "", "ABCDEFGHIJK", "A-B", "É"] {
        r = row("practice_area", "x");
        r.code = Some(code.into());
        assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_code"), "{code}");
    }
    // Semantic: required on a status list, from its own set; refused elsewhere.
    r = row("matter_status", "x");
    assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_semantic"));
    r.semantic = Some("paid".into());
    assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_semantic"));
    r = row("note_type", "x");
    r.semantic = Some("open".into());
    assert_eq!(refused(&mut c, &r).await, ck("ck_ref_value_semantic"));
    for (list, semantic) in [
        ("prospect_status", "converted"),
        ("client_status", "former"),
        ("matter_status", "closed"),
        ("invoice_status", "partially_paid"),
        ("provision_status", "cancelled"),
    ] {
        let mut ok = row(list, "x");
        ok.semantic = Some(semantic.into());
        repo::insert(&mut c, &ok).await.unwrap();
    }
    // Booleans are 0 or 1 (written raw: the repo only writes `bool`s).
    let raw = sqlx::query(
        "INSERT INTO ref_value (id, list, label, color, position, is_default, active, created_at, updated_at, \
         created_by, updated_by) VALUES (?, 'note_type', 'y', 'ocre', 0, 2, 1, ?, ?, ?, ?)",
    )
    .bind(Id::new())
    .bind(SEED_INSTANT)
    .bind(SEED_INSTANT)
    .bind(SEEDED_USER_ID)
    .bind(SEEDED_USER_ID)
    .execute(&mut c)
    .await
    .unwrap_err();
    assert!(raw.to_string().contains("ck_ref_value_is_default"), "{raw}");
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM ref_value")
        .fetch_one(&mut c)
        .await
        .unwrap();
    assert_eq!(n, 6);
}

#[tokio::test]
async fn unique_indexes() {
    let (_tmp, mut c) = latest().await;
    let mut a = row("practice_area", "Droit civil");
    a.code = Some("CIV".into());
    a.is_default = true;
    repo::insert(&mut c, &a).await.unwrap();
    // Label: per list, ASCII case folded.
    let e = refused(&mut c, &row("practice_area", "DROIT CIVIL")).await;
    assert!(e.starts_with("2067"), "{e}");
    repo::insert(&mut c, &row("note_type", "Droit civil"))
        .await
        .unwrap();
    // Code: per list.
    let mut b = row("practice_area", "Droit rural");
    b.code = Some("CIV".into());
    assert!(refused(&mut c, &b).await.starts_with("2067"));
    b.code = None;
    repo::insert(&mut c, &b).await.unwrap();
    repo::insert(&mut c, &row("practice_area", "Droit maritime"))
        .await
        .unwrap();
    // Default: one per list.
    let mut e2 = row("practice_area", "Droit pénal");
    e2.is_default = true;
    assert!(refused(&mut c, &e2).await.starts_with("2067"));
    let mut other = row("note_type", "Note");
    other.is_default = true;
    repo::insert(&mut c, &other).await.unwrap();
}

#[tokio::test]
async fn repo_functions() {
    let (_tmp, mut c) = latest().await;
    let mut a = row("matter_status", "Ouvert");
    a.semantic = Some("open".into());
    a.is_default = true;
    let mut b = row("matter_status", "Clos");
    b.semantic = Some("closed".into());
    b.position = 1;
    let mut x = row("matter_status", "En attente");
    x.semantic = Some("open".into());
    x.position = 2;
    for r in [&a, &b, &x] {
        repo::insert(&mut c, r).await.unwrap();
    }
    assert_eq!(repo::count(&mut c, "matter_status").await, Ok(3));
    assert_eq!(repo::count(&mut c, "note_type").await, Ok(0));
    assert_eq!(
        repo::lists_with_rows(&mut c).await.unwrap(),
        ["matter_status".to_owned()].into_iter().collect()
    );
    assert_eq!(
        repo::list(&mut c, "matter_status").await.unwrap(),
        [a.clone(), b.clone(), x.clone()]
    );
    assert_eq!(repo::get(&mut c, b.id).await, Ok(Some(b.clone())));
    assert_eq!(repo::get(&mut c, Id::new()).await, Ok(None));
    assert_eq!(
        repo::default_of(&mut c, "matter_status").await,
        Ok(Some(a.id))
    );
    assert_eq!(repo::default_of(&mut c, "note_type").await, Ok(None));
    assert_eq!(
        repo::ids_with_semantic(&mut c, "matter_status", "open").await,
        Ok(vec![a.id, x.id])
    );

    let mut moved = x.clone();
    moved.position = 0;
    moved.label = "Suspendu".into();
    moved.active = false;
    repo::update(&mut c, &moved).await.unwrap();
    assert_eq!(repo::get(&mut c, x.id).await, Ok(Some(moved.clone())));
    let mut ghost = moved.clone();
    ghost.id = Id::new();
    assert_eq!(
        repo::update(&mut c, &ghost).await,
        Err(DbError::RowNotFound)
    );

    // Usage lookups over a referencing table.
    sqlx::raw_sql(sqlx::AssertSqlSafe(
        "CREATE TABLE holder (id INTEGER PRIMARY KEY, status_id TEXT NULL REFERENCES ref_value (id))",
    ))
    .execute(&mut c)
    .await
    .unwrap();
    sqlx::query("INSERT INTO holder (status_id) VALUES (?), (NULL)")
        .bind(b.id)
        .execute(&mut c)
        .await
        .unwrap();
    let cols = [("holder", "status_id")];
    assert_eq!(
        repo::referenced_ids(&mut c, &cols).await.unwrap(),
        [b.id].into_iter().collect()
    );
    assert!(repo::referenced_ids(&mut c, &[]).await.unwrap().is_empty());
    assert_eq!(repo::is_referenced(&mut c, b.id, &cols).await, Ok(true));
    assert_eq!(repo::is_referenced(&mut c, a.id, &cols).await, Ok(false));
    assert_eq!(repo::is_referenced(&mut c, a.id, &[]).await, Ok(false));
    assert_eq!(
        repo::is_referenced(&mut c, a.id, &[("holder", "status_id; --")]).await,
        Err(DbError::Other("db.identifier_invalid"))
    );
    assert_eq!(
        repo::referenced_ids(&mut c, &[("Holder", "status_id")]).await,
        Err(DbError::Other("db.identifier_invalid"))
    );

    assert_eq!(repo::delete(&mut c, x.id).await, Ok(true));
    assert_eq!(repo::delete(&mut c, x.id).await, Ok(false));
    let shown = format!("{a:?}");
    assert!(
        !shown.contains("Ouvert") && shown.contains("matter_status"),
        "{shown}"
    );
}
