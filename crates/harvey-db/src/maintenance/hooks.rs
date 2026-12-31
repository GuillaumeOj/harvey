//! [`MaintenanceHooks`]: the migration runner's hooks backed by a [`MaintenanceGuard`] (feature `migrate`).

use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};

use super::{MaintenanceGuard, MaintenanceOp};
use crate::connect::Db;
use crate::migrate::{HookFuture, MigrationHooks, PreMigrationSnapshot};
use crate::time::Clock;

/// Holds a [`MaintenanceOp::Migration`] guard between `acquire_maintenance` and `release_maintenance` (which calls
/// [`MaintenanceGuard::finish`]). `pre_migration_snapshot` delegates to `snapshot`: in Harvey.app, the encrypted
/// copy of `harvey_core::backup::PreMigrationCopy`.
pub struct MaintenanceHooks<'a> {
    db: &'a Db,
    clock: Arc<dyn Clock>,
    snapshot: &'a dyn PreMigrationSnapshot,
    /// Never locked across an await.
    guard: Mutex<Option<MaintenanceGuard>>,
}

impl<'a> MaintenanceHooks<'a> {
    #[must_use]
    pub fn new(db: &'a Db, clock: Arc<dyn Clock>, snapshot: &'a dyn PreMigrationSnapshot) -> Self {
        Self {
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
            self.release_maintenance().await?;
            let guard = MaintenanceGuard::acquire(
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
        self.snapshot.snapshot(db, from, to)
    }

    fn release_maintenance(&self) -> HookFuture<'_> {
        Box::pin(async move {
            let guard = self.slot().take();
            if let Some(guard) = guard {
                guard.finish().await?;
            }
            Ok(())
        })
    }
}
