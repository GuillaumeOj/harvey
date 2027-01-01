//! The only numbering counter there is until matters (#69) and invoices (#99) exist: a fake one for the end-to-end test
//! of the restore (#68). The restore engine and the high-water mark file it goes through are the production ones.

use std::collections::BTreeMap;

use harvey_core::backup::restore::{RestoreFuture, RestoreHook};
use harvey_core::{Actor, Clock, CoreError, SystemClock};
use sqlx::SqliteConnection;

/// The `settings` row that is the counter: a JSON integer. The settings registry does not know it.
const ROW: &str = "e2e.counter";

/// Its high-water mark key.
const MARK: &str = "e2e:counter";

const INVALID: CoreError = CoreError::Conflict {
    key: "restore.counter_invalid",
};

/// Registered in the e2e build only.
pub(crate) struct E2eCounter;

/// The counter of `conn`, `None` without a row.
async fn counter(conn: &mut SqliteConnection) -> Result<Option<i64>, CoreError> {
    let text: Option<String> = sqlx::query_scalar("SELECT value_json FROM settings WHERE key = ?")
        .bind(ROW)
        .fetch_optional(conn)
        .await?;
    text.map(|text| serde_json::from_str(&text).map_err(|_| INVALID))
        .transpose()
}

impl RestoreHook for E2eCounter {
    fn name(&self) -> &'static str {
        "test_counter"
    }

    fn live_counters<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, Vec<(String, i64)>> {
        Box::pin(async move {
            let value = counter(live).await?;
            Ok(value.map(|n| (MARK.to_owned(), n)).into_iter().collect())
        })
    }

    fn raise_counters<'a>(
        &'a self,
        prepared: &'a mut SqliteConnection,
        marks: &'a BTreeMap<String, i64>,
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            let Some(&mark) = marks.get(MARK) else {
                return Ok(());
            };
            match counter(prepared).await? {
                Some(restored) if restored >= mark => {}
                Some(_) => {
                    sqlx::query("UPDATE settings SET value_json = ? WHERE key = ?")
                        .bind(mark.to_string())
                        .bind(ROW)
                        .execute(prepared)
                        .await?;
                }
                None => {
                    let (now, user) = (SystemClock.now(), Actor::app().user_id);
                    sqlx::query(
                        "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
                         VALUES (?, ?, ?, ?, ?, ?)",
                    )
                    .bind(ROW)
                    .bind(mark.to_string())
                    .bind(now)
                    .bind(now)
                    .bind(user)
                    .bind(user)
                    .execute(prepared)
                    .await?;
                }
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use harvey_core::migrate::testing::migrated_to;
    use harvey_db::{DataDir, LATEST_SCHEMA_VERSION, MIGRATIONS};
    use sqlx::ConnectOptions;
    use sqlx::sqlite::SqliteConnectOptions;
    use tempfile::TempDir;

    use super::*;

    /// A row of `settings`, every column.
    type Row = (String, String, String, String, String, String);

    struct Env {
        conn: SqliteConnection,
        _tmp: TempDir,
    }

    impl Env {
        /// A migrated database, with the counter at `value` when given.
        async fn new(value: Option<i64>) -> Self {
            let tmp = tempfile::tempdir().unwrap();
            let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
            let db = migrated_to(dir.clone(), LATEST_SCHEMA_VERSION, MIGRATIONS)
                .await
                .unwrap();
            db.close().await;
            let options = SqliteConnectOptions::new().filename(dir.database());
            let mut conn = options.connect().await.unwrap();
            if let Some(value) = value {
                sqlx::query(
                    "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
                     SELECT ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', id, id FROM user",
                )
                .bind(ROW)
                .bind(value.to_string())
                .execute(&mut conn)
                .await
                .unwrap();
            }
            Self { conn, _tmp: tmp }
        }

        async fn row(&mut self) -> Option<Row> {
            sqlx::query_as(
                "SELECT value_json, created_at, updated_at, created_by, updated_by, key FROM settings WHERE key = ?",
            )
            .bind(ROW)
            .fetch_optional(&mut self.conn)
            .await
            .unwrap()
        }

        async fn writes(&mut self) -> i64 {
            sqlx::query_scalar("SELECT total_changes()")
                .fetch_one(&mut self.conn)
                .await
                .unwrap()
        }

        async fn raise(&mut self, mark: Option<i64>) {
            let marks = mark
                .map(|n| (MARK.to_owned(), n))
                .into_iter()
                .chain([("other:counter".to_owned(), 99)])
                .collect();
            E2eCounter
                .raise_counters(&mut self.conn, &marks)
                .await
                .unwrap();
        }
    }

    #[tokio::test]
    async fn the_live_counter_is_the_row() {
        let mut env = Env::new(Some(3)).await;
        let found = E2eCounter.live_counters(&mut env.conn).await.unwrap();
        assert_eq!(found, [(MARK.to_owned(), 3)]);

        let mut env = Env::new(None).await;
        let found = E2eCounter.live_counters(&mut env.conn).await.unwrap();
        assert!(found.is_empty());
    }

    #[tokio::test]
    async fn a_higher_mark_changes_the_value_only_once() {
        let mut env = Env::new(Some(3)).await;
        let before = env.row().await.unwrap();
        env.raise(Some(7)).await;
        let mut expected = before;
        expected.0 = "7".into();
        assert_eq!(env.row().await.unwrap(), expected);

        let writes = env.writes().await;
        env.raise(Some(7)).await;
        assert_eq!(env.writes().await, writes);
        assert_eq!(env.row().await.unwrap(), expected);
    }

    #[tokio::test]
    async fn a_restored_value_as_high_or_higher_is_not_written() {
        for mark in [Some(5), Some(2), None] {
            let mut env = Env::new(Some(5)).await;
            let writes = env.writes().await;
            env.raise(mark).await;
            assert_eq!(env.writes().await, writes, "{mark:?}");
            assert_eq!(env.row().await.unwrap().0, "5");
        }
    }

    #[tokio::test]
    async fn a_mark_without_a_restored_row_inserts_it_once() {
        let mut env = Env::new(None).await;
        env.raise(None).await;
        assert_eq!(env.row().await, None);

        env.raise(Some(4)).await;
        let row = env.row().await.unwrap();
        assert_eq!(row.0, "4");
        env.raise(Some(4)).await;
        assert_eq!(env.row().await.unwrap(), row);
    }
}
