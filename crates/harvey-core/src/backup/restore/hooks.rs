//! What the features plug into a restore: [`RestoreHook`], [`RestoreImpactProvider`], and the part of the app around a
//! commit, [`RestoreHost`].

use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;

use sqlx::SqliteConnection;

use super::{RestoreFuture, RestoreWarning};
use crate::{CoreError, Ctx};

/// A feature's part in a commit. Every method does nothing by default. Hooks run in registration order.
///
/// The first three run **under the maintenance lock**, while every other process is refused: local database work only, no
/// network, no question to the user, and seconds at most, since nothing cuts them short. An error (or a panic) of one of
/// them stops the restore with the live database unchanged, and the user may try again with the same prepared copy.
/// So a method may run more than once, and **everything it writes must stand a second run, inside `prepared` too**: the
/// transaction rolls back when a hook fails, but when the copy into the live database fails after it (busy, full disk),
/// it is already committed, and the next try runs the hooks on that same file.
///
/// `live` is read-only. `prepared` is the database about to replace it, at the current schema, in a transaction: do not
/// end it. It commits after the last [`raise_counters`](Self::raise_counters), and only if every hook succeeded.
pub trait RestoreHook: Send + Sync {
    /// For the logs.
    fn name(&self) -> &'static str;

    /// Keeps something of the live data, which is about to be replaced (#99: the invoices to enter again).
    fn before_copy<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
        prepared: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, ()> {
        let _ = (live, prepared);
        Box::pin(async { Ok(()) })
    }

    /// The live value of each numbering counter of the feature, under its high-water mark key
    /// ([`HighWaterMarks`](harvey_db::HighWaterMarks): ids and periods, never a name).
    fn live_counters<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, Vec<(String, i64)>> {
        let _ = live;
        Box::pin(async { Ok(Vec::new()) })
    }

    /// Raises the counters of `prepared`, so that no number is given twice. `marks` has every mark, the live counters
    /// included. Each counter must become `max(mark, restored value)`: **never write a mark blindly**, the restored
    /// counter may be the higher one. Skip the keys of other features.
    fn raise_counters<'a>(
        &'a self,
        prepared: &'a mut SqliteConnection,
        marks: &'a BTreeMap<String, i64>,
    ) -> RestoreFuture<'a, ()> {
        let _ = (prepared, marks);
        Box::pin(async { Ok(()) })
    }

    /// After the restore, on the restored database (#108: the calendar). The lock is free and the user already has the
    /// answer: this may use the network, but it is dropped after [`AFTER_RESTORE_LIMIT`](super::AFTER_RESTORE_LIMIT), and
    /// it may never run or stop half-way (a crash, a quit). The rest of the app works meanwhile, and another restore may
    /// even start: writes are then refused with `Maintenance`. An error is logged; the restore stands.
    fn after_restore<'a>(&'a self, ctx: &'a Ctx) -> RestoreFuture<'a, ()> {
        let _ = ctx;
        Box::pin(async { Ok(()) })
    }
}

/// Tells the user what a restore would lose (#99, #108).
pub trait RestoreImpactProvider: Send + Sync {
    /// The warnings of this feature, comparing the `live` database with the `prepared` one. Both are read-only. An error
    /// stops the prepare: better no restore than one with a warning missing.
    fn warnings<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
        prepared: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, Vec<RestoreWarning>>;
}

/// The hooks and the impact providers, registered at startup. Empty by default.
#[derive(Clone, Default)]
pub struct RestoreRegistry {
    pub(super) hooks: Vec<Arc<dyn RestoreHook>>,
    pub(super) impacts: Vec<Arc<dyn RestoreImpactProvider>>,
}

impl fmt::Debug for RestoreRegistry {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RestoreRegistry")
            .field("hooks", &self.hooks.len())
            .field("impacts", &self.impacts.len())
            .finish()
    }
}

impl RestoreRegistry {
    /// Adds a hook after the others.
    pub fn register_hook(&mut self, hook: Arc<dyn RestoreHook>) {
        self.hooks.push(hook);
    }

    /// Adds a provider after the others.
    pub fn register_impact(&mut self, provider: Arc<dyn RestoreImpactProvider>) {
        self.impacts.push(provider);
    }
}

/// What the app stopped for a commit; dropping it starts it again.
pub type Paused = Box<dyn Send>;

/// The part of the running app around a commit: core knows neither Tauri nor the app's pools.
pub trait RestoreHost: Send + Sync {
    /// Stops what must not run during the commit: takes the export's one-at-a-time lock
    /// (`Conflict { key: "export.in_progress" }` when an export runs) and pauses the change feed. Called before anything
    /// else changes.
    fn pause(&self) -> RestoreFuture<'_, Paused>;

    /// Closes the app's own pools. The maintenance lock is already held: the operations that run now end, and later ones
    /// get `Maintenance`.
    fn close_pools(&self) -> RestoreFuture<'_, ()>;

    /// The live database now has the content of the backup, and answers again. Called before
    /// [`maintenance_changed(false)`](Self::maintenance_changed), so that a window drops what it holds of the old content
    /// before it may write again. Not after a commit that failed, nor when the maintenance could not be ended.
    fn restored(&self);

    /// `true` once the lock is taken; `false` once the database answers again.
    fn maintenance_changed(&self, active: bool);

    /// Instead of `maintenance_changed(false)`: the maintenance could not be ended, whether the content was replaced or
    /// not. Every command answers `Maintenance` until the next start, which recovers.
    fn restart_required(&self);
}

/// Logs the error of a hook with its name.
pub(super) fn log_failure(hook: &dyn RestoreHook, error: &CoreError) {
    tracing::error!(hook = hook.name(), %error, "restore hook failed");
}
