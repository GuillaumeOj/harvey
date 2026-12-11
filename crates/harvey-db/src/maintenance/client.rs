//! The client side (no feature gate: `harvey-mcp`, the widget, the app's own service pools): [`ManagedDb`].

use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};

use super::{
    Generation, MaintenanceOp, MaintenanceStatus, Row, is_held, open_for_client, read_row,
};
use crate::connect::{Db, DbConfig, OpenRole, OpenStatus};
use crate::error::DbError;
use crate::log;

/// A [`Db`] that stands aside during maintenance and reopens itself after one.
///
/// Call [`check`](Self::check) before each operation and run the operation on the `Db` it returns. It probes the
/// maintenance lock, reads the `maintenance` row, and when the generation moved on, closes its pools and reopens them
/// through [`Db::open`] (so the schema version is checked again).
///
/// If a reopen fails (`SchemaMismatch`, `NotInitialised`, …), the old `Db` is already closed: no `Db` is kept, and
/// every later `check` tries the reopen again and returns its result. Nothing ever runs on a closed `Db`.
pub struct ManagedDb {
    config: DbConfig,
    /// The current `Db` (`None` after a failed reopen or `close`) and the generation it was opened at.
    current: Mutex<Current>,
    /// Held while closing and reopening, so concurrent callers reconnect once.
    reconnect: tokio::sync::Mutex<()>,
}

#[derive(Clone)]
struct Current {
    db: Option<Arc<Db>>,
    seen: Generation,
}

impl ManagedDb {
    /// Opens the database through [`Db::open`], reads the generation and runs [`check`](Self::check) once: during
    /// maintenance this returns `Maintenance` and keeps nothing open.
    ///
    /// App role: a database that needs a migration is refused with `SchemaMismatch` (a `ManagedDb` never migrates;
    /// the runner works on a plain `Db`).
    pub async fn open(config: DbConfig) -> Result<Self, DbError> {
        let managed = Self {
            config,
            current: Mutex::new(Current {
                db: None,
                seen: Generation(0),
            }),
            reconnect: tokio::sync::Mutex::new(()),
        };
        match managed.check().await {
            Ok(_) => Ok(managed),
            Err(e) => {
                managed.close().await;
                Err(e)
            }
        }
    }

    /// Before each operation: `Maintenance` while the lock is held or the row is not idle; else the `Db` to run the
    /// operation on, reopened first if the generation changed since the last call.
    pub async fn check(&self) -> Result<Arc<Db>, DbError> {
        if self.lock_held()? {
            return Err(DbError::Maintenance);
        }
        let Current { db, seen } = self.current();
        if let Some(db) = db
            && still_current(&db, seen).await?
        {
            return Ok(db);
        }
        self.reconnect().await
    }

    /// For the app UI: `Held(op)` when the lock is held (`op` from the row, `Migration` if it cannot be read) or the
    /// row is not idle; else `Idle`. Never reconnects: with no open `Db` (after a failed reopen) and the lock free,
    /// it returns `DbError::Other("db.pool_closed")`.
    pub async fn status(&self) -> Result<MaintenanceStatus, DbError> {
        let db = self.current().db;
        let row = match &db {
            Some(db) => current_row(db).await,
            None => Err(DbError::Other("db.pool_closed")),
        };
        if self.lock_held()? {
            return Ok(match row {
                Ok(Row {
                    status: held @ MaintenanceStatus::Held(_),
                    ..
                }) => held,
                _ => MaintenanceStatus::Held(MaintenanceOp::Migration),
            });
        }
        Ok(row?.status)
    }

    /// The generation the current `Db` was opened at.
    #[must_use]
    pub fn generation(&self) -> Generation {
        self.current().seen
    }

    /// Closes the pools. A later [`check`](Self::check) opens them again.
    pub async fn close(&self) {
        let _reconnecting = self.reconnect.lock().await;
        if let Some(db) = self.take_db() {
            db.close().await;
        }
    }

    fn current(&self) -> Current {
        self.current
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn take_db(&self) -> Option<Arc<Db>> {
        self.current
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .db
            .take()
    }

    /// Shared probe, released at once. A missing file: no maintenance has ever run.
    fn lock_held(&self) -> Result<bool, DbError> {
        match open_for_client(&self.config.data_dir)? {
            Some(file) => is_held(&file),
            None => Ok(false),
        }
    }

    /// Under the mutex: checks again (another caller may have reconnected meanwhile), then closes the old `Db` and
    /// opens a new one. The generation is read on the new `Db`, so a bump between the close and the open is not
    /// missed; it is stored only once the open succeeded.
    async fn reconnect(&self) -> Result<Arc<Db>, DbError> {
        let _reconnecting = self.reconnect.lock().await;
        let Current { db: old, seen } = self.current();
        if let Some(old) = &old {
            if still_current(old, seen).await? {
                return Ok(Arc::clone(old));
            }
            self.take_db();
            old.close().await;
        }
        let db = Arc::new(self.open_db().await?);
        let row = match current_row(&db).await {
            Ok(row) => row,
            Err(e) => {
                db.close().await;
                return Err(e);
            }
        };
        if old.is_some() {
            log(&format!(
                "reconnected at generation {} (was {})",
                row.generation.0, seen.0
            ));
        }
        *self.current.lock().unwrap_or_else(PoisonError::into_inner) = Current {
            db: Some(Arc::clone(&db)),
            seen: row.generation,
        };
        match row.status {
            MaintenanceStatus::Idle => Ok(db),
            MaintenanceStatus::Held(_) => Err(DbError::Maintenance),
        }
    }

    /// [`Db::open`]; in the app role a schema that needs a migration is a mismatch.
    async fn open_db(&self) -> Result<Db, DbError> {
        let db = Db::open(self.config.clone()).await?;
        match (db.status(), self.config.role) {
            (OpenStatus::NeedsMigration { from }, OpenRole::App { latest_version }) => {
                db.close().await;
                Err(DbError::SchemaMismatch {
                    found: from,
                    expected: latest_version,
                })
            }
            _ => Ok(db),
        }
    }
}

/// One query on the reader pool. A missing row counts as idle at generation 0 (the holder re-inserts it).
async fn current_row(db: &Db) -> Result<Row, DbError> {
    Ok(read_row(&db.reader).await?.unwrap_or(Row {
        status: MaintenanceStatus::Idle,
        generation: Generation(0),
    }))
}

/// True when `db` can serve the next operation: the row is idle at the generation it was opened at. False when the
/// generation moved on or the pools are closed (another caller is reconnecting); `Maintenance` when the row is not
/// idle.
async fn still_current(db: &Db, seen: Generation) -> Result<bool, DbError> {
    match current_row(db).await {
        Ok(Row {
            status: MaintenanceStatus::Idle,
            generation,
        }) => Ok(generation == seen),
        Ok(_) => Err(DbError::Maintenance),
        Err(DbError::Other("db.pool_closed")) => Ok(false),
        Err(e) => Err(e),
    }
}

/// No path, pool or value: the generation and whether a `Db` is open.
impl fmt::Debug for ManagedDb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Current { db, seen } = self.current();
        f.debug_struct("ManagedDb")
            .field("generation", &seen)
            .field("open", &db.is_some())
            .finish()
    }
}
