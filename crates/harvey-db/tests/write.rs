mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use common::*;
use harvey_db::{Db, DbError, read, write};
use sqlx::Row;
use tokio::sync::Notify;

async fn count(db: &Db) -> i64 {
    read(db, async |c| {
        Ok(sqlx::query("SELECT count(*) FROM t")
            .fetch_one(&mut *c)
            .await?
            .get(0))
    })
    .await
    .unwrap()
}

async fn setup(tmp: &std::path::Path, busy_ms: u64) -> Db {
    let mut cfg = app_config(tmp, 1);
    cfg.busy_timeout = Duration::from_millis(busy_ms);
    cfg.retry = fast_retry();
    let db = Db::open(cfg).await.unwrap();
    write(&db, async |c| {
        sqlx::query("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)")
            .execute(&mut *c)
            .await?;
        Ok(())
    })
    .await
    .unwrap();
    db
}

/// A second `Db` on the same file that holds `BEGIN IMMEDIATE` for `hold`.
fn hold_lock(tmp: &std::path::Path, hold: Duration) -> (Arc<Notify>, tokio::task::JoinHandle<()>) {
    let started = Arc::new(Notify::new());
    let signal = started.clone();
    let root = tmp.to_path_buf();
    let task = tokio::spawn(async move {
        let other = open_app(&root, 1).await;
        write(&other, async move |c| {
            sqlx::query("INSERT INTO t (v) VALUES ('other')")
                .execute(&mut *c)
                .await?;
            signal.notify_one();
            tokio::time::sleep(hold).await;
            Ok(())
        })
        .await
        .unwrap();
    });
    (started, task)
}

#[tokio::test]
async fn write_commits_and_returns_the_value() {
    let tmp = tempfile::tempdir().unwrap();
    let db = setup(tmp.path(), 50).await;
    let id = write(&db, async |c| {
        Ok(sqlx::query("INSERT INTO t (v) VALUES ('a')")
            .execute(&mut *c)
            .await?
            .last_insert_rowid())
    })
    .await
    .unwrap();
    assert_eq!(id, 1);
    assert_eq!(count(&db).await, 1);
}

#[tokio::test]
async fn a_short_lock_is_waited_out() {
    let tmp = tempfile::tempdir().unwrap();
    let db = setup(tmp.path(), 300).await;
    let (started, task) = hold_lock(tmp.path(), Duration::from_millis(150));
    started.notified().await;
    // busy_timeout (300 ms) alone exceeds the 150 ms hold; the retries (20 + 40 + 80 ms, each after another
    // 300 ms wait) leave a wide margin for a slow, instrumented CI runner.
    write(&db, async |c| {
        sqlx::query("INSERT INTO t (v) VALUES ('mine')")
            .execute(&mut *c)
            .await?;
        Ok(())
    })
    .await
    .unwrap();
    task.await.unwrap();
    assert_eq!(count(&db).await, 2);
}

#[tokio::test]
async fn a_long_lock_ends_in_busy() {
    let tmp = tempfile::tempdir().unwrap();
    let db = setup(tmp.path(), 20).await;
    let (started, task) = hold_lock(tmp.path(), Duration::from_millis(1500));
    started.notified().await;
    let runs = AtomicU32::new(0);
    let err = write(&db, async |c| {
        runs.fetch_add(1, Ordering::SeqCst);
        sqlx::query("INSERT INTO t (v) VALUES ('mine')")
            .execute(&mut *c)
            .await?;
        Ok(())
    })
    .await
    .unwrap_err();
    assert_eq!(err, DbError::Busy);
    // BEGIN IMMEDIATE never succeeded, so the closure never ran.
    assert_eq!(runs.load(Ordering::SeqCst), 0);
    task.await.unwrap();
    assert_eq!(count(&db).await, 1);
}

#[tokio::test]
async fn busy_at_commit_reruns_the_whole_closure() {
    let tmp = tempfile::tempdir().unwrap();
    let db = setup(tmp.path(), 50).await;
    db.inject_commit_busy(2);
    let runs = AtomicU32::new(0);
    write(&db, async |c| {
        runs.fetch_add(1, Ordering::SeqCst);
        sqlx::query("INSERT INTO t (v) VALUES ('x')")
            .execute(&mut *c)
            .await?;
        Ok(())
    })
    .await
    .unwrap();
    assert_eq!(runs.load(Ordering::SeqCst), 3);
    // Each failed attempt was rolled back: exactly one row.
    assert_eq!(count(&db).await, 1);
}

#[tokio::test]
async fn commit_busy_beyond_the_budget_is_busy() {
    let tmp = tempfile::tempdir().unwrap();
    let db = setup(tmp.path(), 50).await;
    db.inject_commit_busy(100);
    let err = write(&db, async |c| {
        sqlx::query("INSERT INTO t (v) VALUES ('x')")
            .execute(&mut *c)
            .await?;
        Ok(())
    })
    .await
    .unwrap_err();
    assert_eq!(err, DbError::Busy);
    db.inject_commit_busy(0);
    assert_eq!(count(&db).await, 0);
    // The writer connection was released cleanly.
    write(&db, async |_| Ok(())).await.unwrap();
}

#[tokio::test]
async fn a_closure_error_rolls_back_and_is_not_retried() {
    let tmp = tempfile::tempdir().unwrap();
    let db = setup(tmp.path(), 50).await;
    let runs = AtomicU32::new(0);
    let err = write(&db, async |c| {
        runs.fetch_add(1, Ordering::SeqCst);
        sqlx::query("INSERT INTO t (v) VALUES ('x')")
            .execute(&mut *c)
            .await?;
        Err::<(), _>(DbError::Other("test.boom"))
    })
    .await
    .unwrap_err();
    assert_eq!(err, DbError::Other("test.boom"));
    assert_eq!(runs.load(Ordering::SeqCst), 1);
    assert_eq!(count(&db).await, 0);
}

#[tokio::test]
async fn a_sql_error_is_not_retried() {
    let tmp = tempfile::tempdir().unwrap();
    let db = setup(tmp.path(), 50).await;
    let runs = AtomicU32::new(0);
    let err = write(&db, async |c| {
        runs.fetch_add(1, Ordering::SeqCst);
        sqlx::query("INSERT INTO t (v) VALUES (NULL)")
            .execute(&mut *c)
            .await?;
        Ok(())
    })
    .await
    .unwrap_err();
    assert_eq!(
        err,
        DbError::Sqlite {
            code: 1299,
            constraint: Some("t.v".into())
        }
    );
    assert_eq!(runs.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn read_sees_a_consistent_snapshot_and_cannot_write() {
    let tmp = tempfile::tempdir().unwrap();
    let db = setup(tmp.path(), 50).await;
    let err = read(&db, async |c| {
        sqlx::query("INSERT INTO t (v) VALUES ('x')")
            .execute(&mut *c)
            .await?;
        Ok(())
    })
    .await
    .unwrap_err();
    assert!(matches!(err, DbError::Sqlite { code: 8, .. }), "{err:?}");
    assert_eq!(count(&db).await, 0);
}

#[tokio::test]
async fn a_cancelled_write_leaves_no_open_transaction() {
    let tmp = tempfile::tempdir().unwrap();
    // A generous busy_timeout: the pool's acquire timeout follows it, and the cancelled future's connection must
    // come back to the pool before the next write acquires it.
    let db = setup(tmp.path(), 1000).await;
    let cancelled = tokio::time::timeout(
        Duration::from_millis(200),
        write(&db, async |c| {
            sqlx::query("INSERT INTO t (v) VALUES ('x')")
                .execute(&mut *c)
                .await?;
            tokio::time::sleep(Duration::from_secs(30)).await;
            Ok(())
        }),
    )
    .await;
    assert!(cancelled.is_err());
    // The same single writer connection is usable at once and nothing was committed.
    write(&db, async |c| {
        sqlx::query("INSERT INTO t (v) VALUES ('y')")
            .execute(&mut *c)
            .await?;
        Ok(())
    })
    .await
    .unwrap();
    assert_eq!(count(&db).await, 1);
}
