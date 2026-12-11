mod common;

use std::time::Duration;

use common::*;
use harvey_db::{DbError, read_only_pool, write};
use sqlx::Row;

#[tokio::test]
async fn is_read_only_and_sees_commits() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), 1).await;
    write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            sqlx::query("CREATE TABLE t (x INTEGER)")
                .execute(&mut *c)
                .await?;
            Ok(())
        })
    })
    .await
    .unwrap();

    let pool = read_only_pool(&data_dir(tmp.path()), Duration::from_secs(5))
        .await
        .unwrap();
    assert_eq!(pool.options().get_max_connections(), 1);

    let refused = sqlx::query("INSERT INTO t (x) VALUES (1)")
        .execute(&pool)
        .await
        .unwrap_err();
    assert!(
        matches!(DbError::from(refused), DbError::Sqlite { .. }),
        "a write through the read-only pool must fail"
    );

    write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            sqlx::query("INSERT INTO t (x) VALUES (42)")
                .execute(&mut *c)
                .await?;
            Ok(())
        })
    })
    .await
    .unwrap();
    let seen: i64 = sqlx::query("SELECT x FROM t")
        .fetch_one(&pool)
        .await
        .unwrap()
        .get(0);
    assert_eq!(seen, 42);

    let mut conn = pool.acquire().await.unwrap();
    for (name, want) in [
        ("query_only", 1_i64),
        ("foreign_keys", 1),
        ("busy_timeout", 5000),
    ] {
        let got: i64 = sqlx::query(sqlx::AssertSqlSafe(format!("PRAGMA {name}")))
            .fetch_one(&mut *conn)
            .await
            .unwrap()
            .get(0);
        assert_eq!(got, want, "{name}");
    }
}

#[tokio::test]
async fn never_creates_the_file() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(data_dir(tmp.path()).dir()).unwrap();
    assert!(
        read_only_pool(&data_dir(tmp.path()), Duration::from_millis(200))
            .await
            .is_err()
    );
    assert!(!data_dir(tmp.path()).database().exists());
}
