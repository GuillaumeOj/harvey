//! The app's only handle on the database.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use harvey_core::{Actor, Clock, Ctx};
use harvey_db::{DbError, ManagedDb};

use crate::error::AppError;
use crate::events::MaintenanceState;

/// The database, checked for maintenance each time a call asks for its [`Ctx`]. It never migrates, and it reconnects
/// after a restore.
#[derive(Debug)]
pub struct AppDb {
    managed: ManagedDb,
    clock: Arc<dyn Clock>,
    restart_required: AtomicBool,
}

impl AppDb {
    pub fn new(managed: ManagedDb, clock: Arc<dyn Clock>) -> Self {
        Self {
            managed,
            clock,
            restart_required: AtomicBool::new(false),
        }
    }

    /// The context of one call made by the user through the app, on the current database. Ask for a new one for each
    /// call, and again after waiting for the user: one kept over a restore would stay on the old connections.
    ///
    /// # Errors
    ///
    /// `Maintenance` while a migration or a restore holds the database. Afterwards the next call reconnects, and
    /// returns why if it cannot.
    pub async fn ctx(&self) -> Result<Ctx, AppError> {
        let db = self.managed.check().await;
        let db = db.map_err(|e| AppError::from_startup(&e))?;
        Ok(Ctx::new(db, Arc::clone(&self.clock), Actor::app()))
    }

    /// Whether a migration or a restore holds the database. It reopens the pools that a restore closed.
    ///
    /// # Errors
    ///
    /// Why the database cannot be opened.
    pub async fn in_maintenance(&self) -> Result<bool, AppError> {
        match self.managed.check().await {
            Ok(_) => Ok(false),
            Err(DbError::Maintenance) => Ok(true),
            Err(e) => Err(AppError::from_startup(&e)),
        }
    }

    /// For the commands that do not use the database. Another problem with it is not theirs.
    ///
    /// # Errors
    ///
    /// `Maintenance` while a migration or a restore holds the database.
    pub async fn refuse_during_maintenance(&self) -> Result<(), AppError> {
        match self.in_maintenance().await {
            Ok(true) => Err(AppError::Maintenance),
            _ => Ok(()),
        }
    }

    /// [`in_maintenance`](Self::in_maintenance), for the windows.
    ///
    /// # Errors
    ///
    /// Why the database cannot be opened.
    pub async fn maintenance_state(&self) -> Result<MaintenanceState, AppError> {
        let held = self.in_maintenance().await;
        // After the wait: a restore may have got stuck meanwhile, and its event must not be contradicted by this answer.
        let restart_required = self.restart_required.load(Ordering::Acquire);
        Ok(MaintenanceState {
            active: restart_required || held?,
            restart_required,
        })
    }

    /// The maintenance could not be ended, and no later call can: the next start recovers.
    pub fn require_restart(&self) {
        self.restart_required.store(true, Ordering::Release);
    }

    /// The clock of every [`Ctx`].
    pub fn clock(&self) -> &Arc<dyn Clock> {
        &self.clock
    }

    /// The database as the maintenance client sees it, to close it during a restore.
    pub fn managed(&self) -> &ManagedDb {
        &self.managed
    }
}
