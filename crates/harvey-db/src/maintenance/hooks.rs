//! [`MaintenanceHooks`]: the migration runner's hooks backed by a [`MaintenanceGuard`] (feature `migrate`).

use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};

use super::{MaintenanceGuard, MaintenanceOp};
use crate::connect::Db;
use crate::migrate::{HookFuture, MigrationHooks};
use crate::paths::DataDir;
use crate::time::Clock;

/// Holds a [`MaintenanceOp::Migration`] guard between `acquire_maintenance` and `release_maintenance` (which calls
/// [`MaintenanceGuard::finish`]). `pre_migration_snapshot` delegates to `snapshot` (`NoopHooks` until #64).
pub struct MaintenanceHooks<'a> {
    data_dir: &'a DataDir,
    db: &'a Db,
    clock: Arc<dyn Clock>,
    snapshot: &'a dyn MigrationHooks,
    /// Never locked across an await.
    guard: Mutex<Option<MaintenanceGuard>>,
}

impl<'a> MaintenanceHooks<'a> {
    #[must_use]
    pub fn new(
        data_dir: &'a DataDir,
        db: &'a Db,
        clock: Arc<dyn Clock>,
        snapshot: &'a dyn MigrationHooks,
    ) -> Self {
        Self {
            data_dir,
            db,
            clock,
            snapshot,
            guard: Mutex::new(None),
        }
    }

    fn slot(&self) -> std::sync::MutexGuard<'_, Option<MaintenanceGuard>> {
        self.guard.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// No paths: the slot only.
impl fmt::Debug for MaintenanceHooks<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MaintenanceHooks")
            .field("guard", &*self.slot())
            .finish_non_exhaustive()
    }
}

impl MigrationHooks for MaintenanceHooks<'_> {
    fn acquire_maintenance(&self) -> HookFuture<'_> {
        Box::pin(async move {
            // A guard left in the slot by a run cancelled half-way (the runner never released it) still holds the
            // lock: finish it first, or this acquire would be refused by our own lock until the hooks are dropped.
            let stale = self.slot().take();
            if let Some(stale) = stale {
                stale.finish().await?;
            }
            let guard = MaintenanceGuard::acquire(
                self.data_dir,
                self.db,
                MaintenanceOp::Migration,
                Arc::clone(&self.clock),
            )
            .await?;
            *self.slot() = Some(guard);
            Ok(())
        })
    }

    fn pre_migration_snapshot<'a>(&'a self, db: &'a Db, from: u32, to: u32) -> HookFuture<'a> {
        self.snapshot.pre_migration_snapshot(db, from, to)
    }

    fn release_maintenance(&self) -> HookFuture<'_> {
        Box::pin(async move {
            let guard = self.slot().take();
            match guard {
                Some(guard) => guard.finish().await.map(drop),
                None => Ok(()),
            }
        })
    }
}
