// SPIKE(#26): replaced by #87.

//! Variant B: synchronous `rusqlite`, no async runtime. It exists to measure size and memory
//! against variant A; adopting it would split the widget's data layer away from
//! `harvey-core`'s sqlx repositories.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, TransactionBehavior};

use super::{
    BUSY_TIMEOUT, CREATE_TABLE, FfiError, SELECT_VALUE, UPSERT_INCREMENT, USER_VERSION, storage,
};

pub(crate) const VARIANT: &str = "sync+rusqlite";

/// The same pragmas variant A sets through `SqliteConnectOptions` (busy timeout aside).
const PRAGMAS: &str =
    "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;";

#[derive(Debug)]
pub(crate) struct Store {
    conn: Connection,
}

impl Store {
    /// Opens `db_path`, creating the file and the spike table. The caller checked that its
    /// directory exists (the spike never creates it).
    pub(crate) fn open(db_path: &Path) -> Result<Self, FfiError> {
        let conn = Connection::open(db_path).map_err(|_| storage("open"))?;
        conn.busy_timeout(BUSY_TIMEOUT)
            .and_then(|()| conn.execute_batch(PRAGMAS))
            .map_err(|_| storage("pragma"))?;
        conn.execute_batch(CREATE_TABLE)
            .map_err(|_| storage("create_table"))?;
        Ok(Self { conn })
    }

    pub(crate) fn get(&mut self) -> Result<i64, FfiError> {
        let value = self
            .conn
            .query_row(SELECT_VALUE, [], |row| row.get(0))
            .optional()
            .map_err(|_| storage("get"))?;
        Ok(value.unwrap_or(0))
    }

    pub(crate) fn increment(&mut self) -> Result<i64, FfiError> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| storage("begin"))?;
        let value = tx
            .query_row(UPSERT_INCREMENT, [], |row| row.get(0))
            .map_err(|_| storage("increment"))?;
        tx.commit().map_err(|_| storage("commit"))?;
        Ok(value)
    }

    pub(crate) fn user_version(&mut self) -> Result<i64, FfiError> {
        self.conn
            .query_row(USER_VERSION, [], |row| row.get(0))
            .map_err(|_| storage("user_version"))
    }

    #[cfg(test)]
    pub(crate) fn set_user_version(&mut self, version: i64) -> Result<(), FfiError> {
        self.conn
            .pragma_update(None, "user_version", version)
            .map_err(|_| storage("user_version"))
    }
}
