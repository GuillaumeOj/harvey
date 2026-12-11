mod common;

use common::*;
use harvey_db::{Db, DbConfig, DbError, OpenRole, write};

#[tokio::test]
async fn a_unique_violation_carries_the_constraint_but_never_the_value() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), 1).await;
    write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            sqlx::query("CREATE TABLE t (name TEXT NOT NULL UNIQUE)")
                .execute(&mut *c)
                .await?;
            sqlx::query("INSERT INTO t (name) VALUES ('Jeanne Dupont')")
                .execute(&mut *c)
                .await?;
            Ok(())
        })
    })
    .await
    .unwrap();
    let err = write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            sqlx::query("INSERT INTO t (name) VALUES ('Jeanne Dupont')")
                .execute(&mut *c)
                .await?;
            Ok(())
        })
    })
    .await
    .unwrap_err();
    assert_eq!(
        err,
        DbError::Sqlite {
            code: 2067,
            constraint: Some("t.name".into())
        }
    );
    assert_no_leak(&err, &["Jeanne", "Dupont"]);
}

#[tokio::test]
async fn a_missing_database_under_a_user_path_leaks_no_path() {
    let tmp = tempfile::tempdir().unwrap();
    let home_like = tmp.path().join("Users").join("jeanne.dupont");
    let cfg = DbConfig::new(
        data_dir(&home_like),
        OpenRole::Client {
            expected_version: 1,
        },
    );
    let err = Db::open(cfg).await.unwrap_err();
    assert_eq!(err, DbError::NotInitialised);
    assert_no_leak(
        &err,
        &["jeanne", "dupont", "Users", tmp.path().to_str().unwrap()],
    );
}

#[tokio::test]
async fn a_schema_mismatch_names_versions_only() {
    let tmp = tempfile::tempdir().unwrap();
    seed(&tmp.path().join("jeanne.dupont"), 4).await;
    let cfg = DbConfig::new(
        data_dir(&tmp.path().join("jeanne.dupont")),
        OpenRole::Client {
            expected_version: 2,
        },
    );
    let err = Db::open(cfg).await.unwrap_err();
    assert_eq!(
        err.to_string(),
        "schema version mismatch: found 4, expected 2"
    );
    assert_no_leak(&err, &["jeanne", "dupont"]);
}
