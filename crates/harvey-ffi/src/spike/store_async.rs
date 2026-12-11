// SPIKE(#26): replaced by #87.

//! Variant A: `sqlx` (SQLite, bundled) driven by a `tokio` `current_thread` runtime that is
//! built lazily once per process. Every call is synchronous (`block_on`), and a transaction
//! is opened and committed inside one `block_on`, so it never spans a return to Swift.

use std::path::Path;
use std::sync::OnceLock;

use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqliteJournalMode, SqliteSynchronous};
use sqlx::{Connection, Executor};
use tokio::runtime::{Builder, Runtime};

use super::{
    BUSY_TIMEOUT, CREATE_TABLE, FfiError, SELECT_VALUE, UPSERT_INCREMENT, USER_VERSION, storage,
};

#[cfg(not(feature = "spike-sync"))] // A is the exported backend.
pub(crate) const VARIANT: &str = "tokio-current-thread+sqlx";

static RUNTIME: OnceLock<std::io::Result<Runtime>> = OnceLock::new();

fn runtime() -> Result<&'static Runtime, FfiError> {
    RUNTIME
        .get_or_init(|| Builder::new_current_thread().build())
        .as_ref()
        .map_err(|_| storage("runtime"))
}

#[derive(Debug)]
pub(crate) struct Store {
    conn: SqliteConnection,
}

impl Store {
    /// Opens `db_path`, creating the file and the spike table. The caller checked that its
    /// directory exists (the spike never creates it).
    pub(crate) fn open(db_path: &Path) -> Result<Self, FfiError> {
        // foreign_keys and busy_timeout match sqlx's defaults; set explicitly for parity with B.
        let options = SqliteConnectOptions::new()
            .filename(db_path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .foreign_keys(true)
            .synchronous(SqliteSynchronous::Normal)
            .busy_timeout(BUSY_TIMEOUT);
        let conn = runtime()?.block_on(async {
            let mut conn = SqliteConnection::connect_with(&options)
                .await
                .map_err(|_| storage("open"))?;
            conn.execute(CREATE_TABLE)
                .await
                .map_err(|_| storage("create_table"))?;
            Ok::<_, FfiError>(conn)
        })?;
        Ok(Self { conn })
    }

    pub(crate) fn get(&mut self) -> Result<i64, FfiError> {
        runtime()?.block_on(async {
            let value: Option<i64> = sqlx::query_scalar(SELECT_VALUE)
                .fetch_optional(&mut self.conn)
                .await
                .map_err(|_| storage("get"))?;
            Ok(value.unwrap_or(0))
        })
    }

    pub(crate) fn increment(&mut self) -> Result<i64, FfiError> {
        runtime()?.block_on(async {
            let mut tx = self
                .conn
                .begin_with("BEGIN IMMEDIATE")
                .await
                .map_err(|_| storage("begin"))?;
            let value: i64 = sqlx::query_scalar(UPSERT_INCREMENT)
                .fetch_one(&mut *tx)
                .await
                .map_err(|_| storage("increment"))?;
            tx.commit().await.map_err(|_| storage("commit"))?;
            Ok(value)
        })
    }

    pub(crate) fn user_version(&mut self) -> Result<i64, FfiError> {
        runtime()?.block_on(async {
            sqlx::query_scalar(USER_VERSION)
                .fetch_one(&mut self.conn)
                .await
                .map_err(|_| storage("user_version"))
        })
    }

    #[cfg(test)]
    pub(crate) fn set_user_version(&mut self, version: i64) -> Result<(), FfiError> {
        runtime()?.block_on(async {
            self.conn
                .execute(sqlx::AssertSqlSafe(format!(
                    "PRAGMA user_version = {version}"
                )))
                .await
                .map(drop)
                .map_err(|_| storage("user_version"))
        })
    }
}
