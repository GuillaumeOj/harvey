#![allow(dead_code)]

use std::path::Path;
use std::time::Duration;

use harvey_db::{DataDir, Db, DbConfig, DbError, Jitter, OpenRole, RetryPolicy};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
use sqlx::{AssertSqlSafe, Connection, SqliteConnection};

pub fn data_dir(root: &Path) -> DataDir {
    DataDir::from_path(root.join("Harvey")).unwrap()
}

fn middle() -> f64 {
    0.5
}

/// Short timings so busy tests stay fast; no jitter so they are deterministic.
pub fn fast_retry() -> RetryPolicy {
    RetryPolicy {
        max_retries: 3,
        backoff: vec![
            Duration::from_millis(20),
            Duration::from_millis(40),
            Duration::from_millis(80),
        ],
        jitter: Jitter {
            ratio: 0.0,
            source: middle,
        },
    }
}

pub fn app_config(root: &Path, latest: u32) -> DbConfig {
    DbConfig::new(
        data_dir(root),
        OpenRole::App {
            latest_version: latest,
        },
    )
}

pub async fn open_app(root: &Path, latest: u32) -> Db {
    Db::open(app_config(root, latest)).await.unwrap()
}

/// Creates a WAL database file with the given `user_version` (and its directory).
pub async fn seed(root: &Path, user_version: u32) {
    let dir = data_dir(root);
    std::fs::create_dir_all(dir.dir()).unwrap();
    let opts = SqliteConnectOptions::new()
        .filename(dir.database())
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal);
    let mut c = SqliteConnection::connect_with(&opts).await.unwrap();
    sqlx::query(AssertSqlSafe(format!(
        "PRAGMA user_version = {user_version}"
    )))
    .execute(&mut c)
    .await
    .unwrap();
    c.close().await.unwrap();
}

pub fn assert_no_leak(e: &DbError, forbidden: &[&str]) {
    let text = format!("{e} | {e:?}");
    for f in forbidden {
        assert!(!text.contains(f), "{f:?} leaked in {text}");
    }
}
