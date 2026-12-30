//! What is checked of a copy of the database, whether it is about to be encrypted or was just decrypted.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use sqlx::{AssertSqlSafe, SqliteConnection};

use crate::error::BackupError;

/// SQLite virtual machine steps between two looks at the flag.
const STEPS: i32 = 10_000;

/// Asks long work on other threads to stop. Clones share the flag, which never goes back.
#[derive(Debug, Clone, Default)]
pub struct StopFlag(Arc<AtomicBool>);

impl StopFlag {
    pub fn stop(&self) {
        self.0.store(true, Ordering::Relaxed);
    }

    #[must_use]
    pub fn is_stopped(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

/// Stops the work of its flag when it is dropped: its caller went away.
#[derive(Debug, Default)]
pub struct StopOnDrop(pub StopFlag);

impl Drop for StopOnDrop {
    fn drop(&mut self) {
        self.0.stop();
    }
}

/// Interrupts the statements of `conn` once `stop` is set.
pub async fn stop_with(conn: &mut SqliteConnection, stop: &StopFlag) -> Result<(), BackupError> {
    let stop = stop.clone();
    conn.lock_handle()
        .await?
        .set_progress_handler(STEPS, move || !stop.is_stopped());
    Ok(())
}

/// `IntegrityFailed` unless SQLite answers `ok`. Its report names tables and rows: it is dropped here.
pub async fn check_integrity(conn: &mut SqliteConnection) -> Result<(), BackupError> {
    let report: String = sqlx::query_scalar("PRAGMA integrity_check(1)")
        .fetch_one(conn)
        .await?;
    if report == "ok" {
        Ok(())
    } else {
        Err(BackupError::IntegrityFailed)
    }
}

/// `IntegrityFailed` when a row refers to one that does not exist.
pub async fn check_foreign_keys(conn: &mut SqliteConnection) -> Result<(), BackupError> {
    match sqlx::query("PRAGMA foreign_key_check")
        .fetch_optional(conn)
        .await?
    {
        None => Ok(()),
        Some(_) => Err(BackupError::IntegrityFailed),
    }
}

/// Rows per table, without SQLite's own tables, virtual tables (FTS) and their shadow tables.
pub async fn record_counts(
    conn: &mut SqliteConnection,
) -> Result<BTreeMap<String, u64>, BackupError> {
    let tables: Vec<String> = sqlx::query_scalar(
        r"SELECT name FROM pragma_table_list
          WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite\_%' ESCAPE '\'",
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut counts = BTreeMap::new();
    for table in tables {
        let quoted = table.replace('"', "\"\"");
        let count: i64 =
            sqlx::query_scalar(AssertSqlSafe(format!("SELECT count(*) FROM \"{quoted}\"")))
                .fetch_one(&mut *conn)
                .await?;
        counts.insert(table, count.unsigned_abs());
    }
    Ok(counts)
}

#[cfg(test)]
mod tests {
    use sqlx::{Connection, Executor};

    use super::*;

    async fn memory() -> SqliteConnection {
        SqliteConnection::connect("sqlite::memory:").await.unwrap()
    }

    #[tokio::test]
    async fn a_missing_parent_fails_the_foreign_key_check() {
        let mut conn = memory().await;
        conn.execute(
            "PRAGMA foreign_keys = OFF; CREATE TABLE p (id INTEGER PRIMARY KEY); \
             CREATE TABLE c (p INTEGER REFERENCES p (id)); INSERT INTO p VALUES (1); INSERT INTO c VALUES (1);",
        )
        .await
        .unwrap();
        assert_eq!(check_foreign_keys(&mut conn).await, Ok(()));
        conn.execute("DELETE FROM p").await.unwrap();
        let error = check_foreign_keys(&mut conn).await.unwrap_err();
        assert_eq!(error, BackupError::IntegrityFailed);
    }

    #[tokio::test]
    async fn a_stopped_connection_gives_up() {
        let mut conn = memory().await;
        let stop = StopFlag::default();
        stop_with(&mut conn, &stop).await.unwrap();
        let count = "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000) \
             SELECT count(*) FROM n";
        assert!(conn.execute(count).await.is_ok());
        stop.stop();
        assert!(stop.is_stopped());
        assert!(conn.execute(count).await.is_err());
    }
}
