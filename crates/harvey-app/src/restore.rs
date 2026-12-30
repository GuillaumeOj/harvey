//! The app's part of a restore (#65). The engine is `harvey_core::backup::restore`; this gives it the running app: the
//! export's lock, the change feed, the database pools, iCloud and the window events. See `docs/architecture.md` › Restore.

use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use harvey_core::Actor;
use harvey_core::backup::BackupService;
use harvey_core::backup::restore::{
    CloudDownload, NoBackupList, Paused, RestoreFuture, RestoreHost, RestoreParts, RestoreRegistry,
    RestoreService,
};
use harvey_db::DbConfig;
use tauri::{AppHandle, Manager, Runtime};

use crate::app_db::AppDb;
use crate::change_feed::ChangeFeed;
use crate::events::notify_maintenance;
use crate::export::Exporter;
use crate::icloud;
use crate::on_quit::{BUDGET, OnQuitHooks};

/// What a restore uses of the shell, beside the services of [`AppState`](crate::startup::AppState).
pub struct RestoreShell {
    /// The app's only one: a commit keeps the exports out.
    pub exporter: Arc<Exporter>,
    pub cloud: Arc<dyn CloudDownload>,
    /// Tells every window that the maintenance started or ended.
    pub maintenance_changed: Box<dyn Fn(bool) + Send + Sync>,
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
        let app = app.clone();
        Self {
            exporter,
            cloud: icloud::platform(),
            maintenance_changed: Box::new(move |active| notify_maintenance(&app, active)),
        }
    }
}

/// The restore hooks and impact providers. Each feature adds its line here: the numbering counters (#69), the invoices
/// (#99), the calendar (#108). See `docs/architecture.md` › Restore hooks.
fn registry() -> RestoreRegistry {
    RestoreRegistry::default()
}

/// The restore service of the app.
pub(crate) fn service(
    config: DbConfig,
    backup: BackupService,
    db: Arc<AppDb>,
    feed: Arc<ChangeFeed>,
    shell: RestoreShell,
) -> RestoreService {
    let RestoreShell {
        exporter,
        cloud,
        maintenance_changed,
    } = shell;
    RestoreService::new(RestoreParts {
        config,
        backup,
        clock: Arc::clone(db.clock()),
        host: Arc::new(AppHost {
            db,
            feed,
            exporter,
            maintenance_changed,
        }),
        // Until the backup folder exists (#63).
        locator: Arc::new(NoBackupList),
        cloud,
        registry: registry(),
    })
}

struct AppHost {
    db: Arc<AppDb>,
    feed: Arc<ChangeFeed>,
    exporter: Arc<Exporter>,
    maintenance_changed: Box<dyn Fn(bool) + Send + Sync>,
}

impl RestoreHost for AppHost {
    fn pause(&self) -> RestoreFuture<'_, Paused> {
        Box::pin(async move {
            // First: it is the one that can refuse.
            let exports = self.exporter.hold()?;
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

    fn maintenance_changed(&self, active: bool) {
        (self.maintenance_changed)(active);
    }
}

/// How long a quit waits for a cancelled prepare to delete its plaintext. It takes milliseconds, unless a Keychain prompt
/// is open (there is no plaintext yet) or the disk does not answer. Past that, the next start deletes what is left.
const PREPARE_LIMIT: Duration = Duration::from_secs(2);

/// A quit waits for a running commit, for as long as the on-quit budget lets it: past that, a killed commit is a crash,
/// which the next start recovers from. What is prepared, or being prepared, is deleted, since it is not encrypted.
pub(crate) fn register_quit_hook(hooks: &OnQuitHooks, restore: &RestoreService) {
    let restore = restore.clone();
    hooks.register("restore", BUDGET, move || {
        let restore = restore.clone();
        async move {
            if let Err(error) = restore.cancel(Actor::app()).await {
                tracing::warn!(%error, "restore not cancelled");
            }
            let deleted = tokio::time::timeout(PREPARE_LIMIT, restore.wait_for_prepare());
            if deleted.await.is_err() {
                tracing::warn!("a cancelled prepare is still running at the quit");
            }
            restore.wait_for_commit().await;
        }
    });
}
