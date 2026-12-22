//! `read_stream`: retried until the snapshot is taken, then run once, on a snapshot older than the closure.

mod common;

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use common::*;
use harvey_db::{Db, DbError, read, read_stream, write};
use sqlx::SqliteConnection;

/// One reader connection, so holding it makes the reader pool busy.
async fn one_reader(root: &std::path::Path) -> Db {
    let mut config = app_config(root, 1);
    config.reader_connections = 1;
    config.busy_timeout = Duration::from_millis(200);
    config.retry = fast_retry();
    // Opening a fresh file can hit Busy on a loaded runner (see tests/write.rs).
    let mut attempts = 0;
    let db = loop {
        match Db::open(config.clone()).await {
            Err(DbError::Busy) if attempts < 10 => attempts += 1,
            other => break other.unwrap(),
        }
    };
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
    db
}

async fn insert(db: &Db) {
    write::<_, DbError, _>(db, |c| {
        Box::pin(async move {
            sqlx::query("INSERT INTO t (x) VALUES (1)")
                .execute(&mut *c)
                .await?;
            Ok(())
        })
    })
    .await
    .unwrap();
}

async fn count(c: &mut SqliteConnection) -> Result<i64, DbError> {
    Ok(sqlx::query_scalar("SELECT count(*) FROM t")
        .fetch_one(c)
        .await?)
}

/// Holds the only reader for `hold`, or until the returned task is dropped with the runtime.
async fn hold_reader(db: &std::sync::Arc<Db>, hold: Duration) -> tokio::task::JoinHandle<()> {
    let (ready, is_ready) = tokio::sync::oneshot::channel();
    let db = db.clone();
    let task = tokio::spawn(async move {
        read_stream::<_, DbError, _>(&db, |_| {
            Box::pin(async move {
                ready.send(()).unwrap();
                tokio::time::sleep(hold).await;
                Ok(())
            })
        })
        .await
        .unwrap();
    });
    is_ready.await.unwrap();
    task
}

#[tokio::test]
async fn busy_before_the_snapshot_is_retried() {
    let tmp = tempfile::tempdir().unwrap();
    let db = std::sync::Arc::new(one_reader(tmp.path()).await);
    let runs = AtomicU32::new(0);
    // Longer than one acquire timeout (200 ms), shorter than all of them.
    let holder = hold_reader(&db, Duration::from_millis(300)).await;
    let n = read_stream(&db, |c| {
        runs.fetch_add(1, Ordering::SeqCst);
        Box::pin(count(c))
    })
    .await
    .unwrap();
    assert_eq!((n, runs.load(Ordering::SeqCst)), (0, 1));
    holder.await.unwrap();
}

#[tokio::test]
async fn busy_to_the_end_never_runs_the_closure() {
    let tmp = tempfile::tempdir().unwrap();
    let db = std::sync::Arc::new(one_reader(tmp.path()).await);
    let holder = hold_reader(&db, Duration::from_secs(60)).await;
    let runs = AtomicU32::new(0);
    let e = read_stream(&db, |c| {
        runs.fetch_add(1, Ordering::SeqCst);
        Box::pin(count(c))
    })
    .await
    .unwrap_err();
    assert_eq!((e, runs.load(Ordering::SeqCst)), (DbError::Busy, 0));
    holder.abort();
}

#[tokio::test]
async fn an_error_before_the_snapshot_that_is_not_busy_is_returned_at_once() {
    let tmp = tempfile::tempdir().unwrap();
    let db = one_reader(tmp.path()).await;
    db.close().await;
    let e = read_stream(&db, |c| Box::pin(count(c))).await.unwrap_err();
    assert_eq!(e, DbError::Other("db.pool_closed"));
}

#[tokio::test]
async fn a_busy_error_of_the_closure_is_not_retried() {
    let tmp = tempfile::tempdir().unwrap();
    let db = one_reader(tmp.path()).await;
    let runs = AtomicU32::new(0);
    let busy = DbError::Sqlite {
        code: 5,
        constraint: None,
    };
    let e = read_stream::<(), _, _>(&db, |_| {
        runs.fetch_add(1, Ordering::SeqCst);
        let busy = busy.clone();
        Box::pin(async move { Err(busy) })
    })
    .await
    .unwrap_err();
    assert_eq!((e, runs.load(Ordering::SeqCst)), (busy, 1));
    // The only reader is usable again.
    assert_eq!(read(&db, |c| Box::pin(count(c))).await.unwrap(), 0);
}

#[tokio::test]
async fn the_snapshot_is_older_than_the_closure_and_writers_go_on() {
    let tmp = tempfile::tempdir().unwrap();
    let db = one_reader(tmp.path()).await;
    let db = &db;
    let n = read_stream(db, |c| {
        Box::pin(async move {
            // Committed before the closure's first statement: invisible, so the snapshot was already taken.
            insert(db).await;
            count(c).await
        })
    })
    .await
    .unwrap();
    assert_eq!(n, 0);
    assert_eq!(read(db, |c| Box::pin(count(c))).await.unwrap(), 1);
}

#[tokio::test]
async fn writes_are_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let db = one_reader(tmp.path()).await;
    let e = read_stream::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            sqlx::query("INSERT INTO t (x) VALUES (1)")
                .execute(c)
                .await?;
            Ok(())
        })
    })
    .await
    .unwrap_err();
    assert!(matches!(e, DbError::Sqlite { code: 8, .. }), "{e:?}");
}

#[tokio::test]
async fn dropping_the_future_frees_the_reader_and_its_snapshot() {
    let tmp = tempfile::tempdir().unwrap();
    let db = one_reader(tmp.path()).await;
    let endless = read_stream::<(), DbError, _>(&db, |c| {
        Box::pin(async move {
            count(c).await?;
            std::future::pending().await
        })
    });
    assert!(
        tokio::time::timeout(Duration::from_millis(100), endless)
            .await
            .is_err()
    );
    insert(&db).await;
    // The same connection (the pool has one) sees the new row: the old transaction is over.
    assert_eq!(read(&db, |c| Box::pin(count(c))).await.unwrap(), 1);
}
