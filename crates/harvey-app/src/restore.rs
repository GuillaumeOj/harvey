//! The app's part of a restore (#65). The engine is `harvey_core::backup::restore`; this gives it the running app: the
//! export's lock, the change feed, the database pools, iCloud and the window events. See `docs/architecture.md` › Restore.

use std::fmt;
use std::sync::Arc;

use harvey_core::backup::restore::{
    CloudDownload, KeepRetention, Paused, RestoreFuture, RestoreHook, RestoreHost, RestoreParts,
    RestoreRegistry, RestoreService,
};
use harvey_core::backup::{BackupRunner, BackupService};
use harvey_core::reference::ReferenceService;
use harvey_core::{Actor, Ctx};
use harvey_db::DbConfig;
use tauri::{AppHandle, Manager, Runtime};
use tauri_specta::Event;

use crate::app_db::AppDb;
use crate::change_feed::ChangeFeed;
use crate::events::{BackupRestored, MaintenanceState, notify_maintenance};
use crate::export::Exporter;
use crate::icloud;
use crate::on_quit::{BUDGET, OnQuitHooks};
use crate::startup::Startup;

/// What a restore uses of the shell, beside the services of [`AppState`](crate::startup::AppState).
pub struct RestoreShell {
    /// The app's only one: a commit keeps the exports out.
    pub exporter: Arc<Exporter>,
    pub cloud: Arc<dyn CloudDownload>,
    /// Tells every window that the maintenance started, ended, or cannot end.
    pub maintenance_changed: Box<dyn Fn(MaintenanceState) + Send + Sync>,
    /// Tells every window that the content was replaced.
    pub restored: Box<dyn Fn() + Send + Sync>,
    /// Registered after those of [`registry`]: a test runs the real engine with a hook that its build does not have.
    #[cfg(test)]
    pub extra_hooks: Vec<Arc<dyn RestoreHook>>,
}

impl fmt::Debug for RestoreShell {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RestoreShell").finish_non_exhaustive()
    }
}

impl RestoreShell {
    /// The shell of `app`, over the [`Exporter`] it manages.
    pub fn new<R: Runtime>(app: &AppHandle<R>) -> Self {
        let exporter = Arc::clone(&app.state::<Arc<Exporter>>());
        let (for_maintenance, for_restored) = (app.clone(), app.clone());
        Self {
            exporter,
            #[cfg(test)]
            extra_hooks: Vec::new(),
            cloud: icloud::platform(),
            maintenance_changed: Box::new(move |state| notify_maintenance(&for_maintenance, state)),
            restored: Box::new(move || {
                if BackupRestored.emit(&for_restored).is_err() {
                    tracing::warn!("backup_restored could not be emitted");
                }
            }),
        }
    }
}

/// The restore hooks and impact providers. Each feature adds its line here: the numbering counters (#69), the invoices
/// (#99), the calendar (#108). See `docs/architecture.md` › Restore hooks.
fn registry() -> RestoreRegistry {
    let mut registry = RestoreRegistry::default();
    registry.register_hook(Arc::new(SeedLists));
    registry.register_hook(Arc::new(KeepRetention));
    // Last, and never in a release (40-verify check 6).
    #[cfg(feature = "e2e")]
    registry.register_hook(Arc::new(crate::e2e_counter::E2eCounter));
    registry
}

/// Fills the reference lists that the backup does not have, because it is older than them. Otherwise they would stay
/// empty until the next start, which seeds them the same way.
struct SeedLists;

impl RestoreHook for SeedLists {
    fn name(&self) -> &'static str {
        "reference_lists"
    }

    fn after_restore<'a>(&'a self, ctx: &'a Ctx) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            let lists = ReferenceService::new(ctx.clone());
            lists.seed_defaults_if_empty().await.map(drop)
        })
    }
}

/// The restore service of the app.
pub(crate) fn service(
    config: DbConfig,
    backup: BackupService,
    runner: BackupRunner,
    db: Arc<AppDb>,
    feed: Arc<ChangeFeed>,
    shell: RestoreShell,
) -> RestoreService {
    #[cfg_attr(not(test), expect(unused_mut))]
    let mut registry = registry();
    #[cfg(test)]
    for hook in &shell.extra_hooks {
        registry.register_hook(Arc::clone(hook));
    }
    RestoreService::new(RestoreParts {
        config,
        backup,
        clock: Arc::clone(db.clock()),
        cloud: Arc::clone(&shell.cloud),
        host: Arc::new(AppHost { db, feed, shell }),
        locator: Arc::new(runner),
        registry,
    })
}

struct AppHost {
    db: Arc<AppDb>,
    feed: Arc<ChangeFeed>,
    shell: RestoreShell,
}

impl RestoreHost for AppHost {
    fn pause(&self) -> RestoreFuture<'_, Paused> {
        Box::pin(async move {
            // First: it is the one that can refuse.
            let exports = self.shell.exporter.hold()?;
            let feed = self.feed.pause().await;
            Ok(Box::new((exports, feed)) as Paused)
        })
    }

    fn close_pools(&self) -> RestoreFuture<'_, ()> {
        Box::pin(async {
            self.db.managed().close().await;
            Ok(())
        })
    }

    fn restored(&self) {
        (self.shell.restored)();
    }

    fn maintenance_changed(&self, active: bool) {
        (self.shell.maintenance_changed)(MaintenanceState {
            active,
            restart_required: false,
        });
    }

    fn restart_required(&self) {
        self.db.require_restart();
        (self.shell.maintenance_changed)(MaintenanceState {
            active: true,
            restart_required: true,
        });
    }
}

/// `None` before startup succeeded.
fn running<R: Runtime>(app: &AppHandle<R>) -> Option<RestoreService> {
    Some(app.try_state::<Startup>()?.ready()?.restore().clone())
}

/// The settings window, where the restore wizard is, was closed: stops a running prepare and deletes the prepared copy, which
/// is not encrypted. A commit goes on. Returns at once.
pub(crate) fn on_settings_closed<R: Runtime>(app: &AppHandle<R>) {
    let Some(restore) = running(app) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        if let Err(error) = restore.cancel(Actor::app()).await {
            tracing::warn!(%error, "restore not cancelled");
        }
    });
}

/// The last chance to delete a prepared copy, which is not encrypted, when the process ends without the quit hooks (the
/// user insisted) or with no time left for ours. Nothing before startup succeeded.
pub(crate) fn on_exit<R: Runtime>(app: &AppHandle<R>) {
    let Some(restore) = running(app) else {
        return;
    };
    if let Err(error) = restore.cancel_now(Actor::app()) {
        tracing::warn!(%error, "restore not cancelled");
    }
}

/// Within the on-quit budget: see [`RestoreService::shut_down`].
pub(crate) fn register_quit_hook(hooks: &OnQuitHooks, restore: &RestoreService) {
    let restore = restore.clone();
    hooks.register("restore", BUDGET, move || {
        let restore = restore.clone();
        async move {
            restore.shut_down(Actor::app()).await;
        }
    });
}
