// SPIKE(#26): replaced by #87.

//! Variant B: synchronous `rusqlite`, no async runtime. It exists to measure size and memory
//! against variant A; adopting it would split the widget's data layer away from
//! `harvey-core`'s sqlx repositories.

use std::path::Path;
use std::sync::{Mutex, PoisonError};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior};

use super::{
    BUSY_TIMEOUT, CREATE_TABLE, DB_FILE, FfiError, SELECT_VALUE, UPSERT_INCREMENT, USER_VERSION,
    existing_dir, storage,
};

pub(crate) const VARIANT: &str = "sync+rusqlite";

#[derive(Debug)]
pub(crate) struct Store {
    conn: Mutex<Connection>,
}

impl Store {
    pub(crate) fn open(dir: &Path) -> Result<Self, FfiError> {
        let dir = existing_dir(dir)?;
        let conn = Connection::open(dir.join(DB_FILE)).map_err(|_| storage("open"))?;
        conn.busy_timeout(BUSY_TIMEOUT)
            .map_err(|_| storage("pragma"))?;
        conn.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get::<_, String>(0))
            .map_err(|_| storage("pragma"))?;
        conn.pragma_update(None, "foreign_keys", "ON")
            .map_err(|_| storage("pragma"))?;
        conn.pragma_update(None, "synchronous", "NORMAL")
            .map_err(|_| storage("pragma"))?;
        conn.execute_batch(CREATE_TABLE)
            .map_err(|_| storage("create_table"))?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub(crate) fn get(&self) -> Result<i64, FfiError> {
        let conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        let value = conn
            .query_row(SELECT_VALUE, [], |row| row.get(0))
            .optional()
            .map_err(|_| storage("get"))?;
        Ok(value.unwrap_or(0))
    }

    pub(crate) fn increment(&self) -> Result<i64, FfiError> {
        let mut conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| storage("begin"))?;
        let value = tx
            .query_row(UPSERT_INCREMENT, [], |row| row.get(0))
            .map_err(|_| storage("increment"))?;
        tx.commit().map_err(|_| storage("commit"))?;
        Ok(value)
    }

    pub(crate) fn user_version(&self) -> Result<i64, FfiError> {
        let conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        conn.query_row(USER_VERSION, [], |row| row.get(0))
            .map_err(|_| storage("user_version"))
    }

    #[cfg(test)]
    pub(crate) fn set_user_version(&self, version: i64) -> Result<(), FfiError> {
        let conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        conn.pragma_update(None, "user_version", version)
            .map_err(|_| storage("user_version"))
    }
}
