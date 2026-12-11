mod common;

use std::sync::Arc;

use common::*;
use harvey_db::{DbError, read, write};
use sqlx::{AssertSqlSafe, Row, SqliteConnection};
use tokio::sync::Barrier;

const COMMON: [(&str, &str); 4] = [
    ("journal_mode", "wal"),
    ("foreign_keys", "1"),
    ("synchronous", "1"),
    ("busy_timeout", "5000"),
];

async fn pragma(c: &mut SqliteConnection, name: &str) -> String {
    let row = sqlx::query(AssertSqlSafe(format!("PRAGMA {name}")))
        .fetch_one(&mut *c)
        .await
        .unwrap();
    row.try_get::<String, _>(0)
        .unwrap_or_else(|_| row.get::<i64, _>(0).to_string())
}

#[tokio::test]
async fn writer_has_the_pragmas() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), 1).await;
    write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            for (name, want) in COMMON {
                assert_eq!(pragma(c, name).await, want, "writer {name}");
            }
            assert_eq!(pragma(c, "query_only").await, "0");
            Ok(())
        })
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn every_reader_connection_has_the_pragmas_and_cannot_write() {
    let tmp = tempfile::tempdir().unwrap();
    let db = Arc::new(open_app(tmp.path(), 1).await);
    // The barrier only opens when four closures hold a connection each at the same time: four distinct ones.
    let barrier = Arc::new(Barrier::new(4));
    let mut tasks = Vec::new();
    for _ in 0..4 {
        let (db, barrier) = (db.clone(), barrier.clone());
        tasks.push(tokio::spawn(async move {
            let barrier = &barrier;
            read::<_, DbError, _>(&db, |c| {
                Box::pin(async move {
                    barrier.wait().await;
                    for (name, want) in COMMON {
                        assert_eq!(pragma(c, name).await, want, "reader {name}");
                    }
                    assert_eq!(pragma(c, "query_only").await, "1");
                    let w = sqlx::query("CREATE TABLE nope (x)").execute(&mut *c).await;
                    assert!(w.is_err(), "a write through the reader must fail");
                    Ok(())
                })
            })
            .await
        }));
    }
    for t in tasks {
        t.await.unwrap().unwrap();
    }
}

#[tokio::test]
async fn startup_probes_pass() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), 1).await;
    // The probe table is gone again and FTS5 / JSON1 work on the live writer.
    write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            sqlx::query("CREATE VIRTUAL TABLE f USING fts5(x)")
                .execute(&mut *c)
                .await?;
            let ok: i64 = sqlx::query("SELECT json_valid('{\"a\":1}')")
                .fetch_one(&mut *c)
                .await?
                .get(0);
            assert_eq!(ok, 1);
            let n: i64 =
                sqlx::query("SELECT count(*) FROM temp.sqlite_master WHERE name = 'fts_probe'")
                    .fetch_one(&mut *c)
                    .await?
                    .get(0);
            assert_eq!(n, 0);
            Ok(())
        })
    })
    .await
    .unwrap();
}
