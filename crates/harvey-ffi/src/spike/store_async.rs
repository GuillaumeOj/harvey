// SPIKE(#26): replaced by #87.

//! Variant A: `sqlx` (SQLite, bundled) driven by a `tokio` `current_thread` runtime that is
//! built lazily once per process. Every call is synchronous (`block_on`), and a transaction
//! is opened and committed inside one `block_on`, so it never spans a return to Swift.

use std::path::Path;
use std::sync::{Mutex, OnceLock, PoisonError};

use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqliteJournalMode, SqliteSynchronous};
use sqlx::{Connection, Executor};
use tokio::runtime::{Builder, Runtime};

use super::{
    BUSY_TIMEOUT, CREATE_TABLE, DB_FILE, FfiError, SELECT_VALUE, UPSERT_INCREMENT, USER_VERSION,
    existing_dir, storage,
};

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
    conn: Mutex<SqliteConnection>,
}

impl Store {
    pub(crate) fn open(dir: &Path) -> Result<Self, FfiError> {
        let dir = existing_dir(dir)?;
        let options = SqliteConnectOptions::new()
            .filename(dir.join(DB_FILE))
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
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub(crate) fn get(&self) -> Result<i64, FfiError> {
        let mut conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        runtime()?.block_on(async {
            let value: Option<i64> = sqlx::query_scalar(SELECT_VALUE)
                .fetch_optional(&mut *conn)
                .await
                .map_err(|_| storage("get"))?;
            Ok(value.unwrap_or(0))
        })
    }

    pub(crate) fn increment(&self) -> Result<i64, FfiError> {
        let mut conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        runtime()?.block_on(async {
            let mut tx = conn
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

    pub(crate) fn user_version(&self) -> Result<i64, FfiError> {
        let mut conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        runtime()?.block_on(async {
            sqlx::query_scalar(USER_VERSION)
                .fetch_one(&mut *conn)
                .await
                .map_err(|_| storage("user_version"))
        })
    }

    #[cfg(test)]
    pub(crate) fn set_user_version(&self, version: i64) -> Result<(), FfiError> {
        let mut conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        runtime()?.block_on(async {
            conn.execute(sqlx::AssertSqlSafe(format!(
                "PRAGMA user_version = {version}"
            )))
            .await
            .map(drop)
            .map_err(|_| storage("user_version"))
        })
    }
}
