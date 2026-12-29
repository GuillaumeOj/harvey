//! The startup sequence (#36, `docs/architecture.md` › Startup).
//!
//! In `run()`, before any window: the panic hook, logging, [`DataDir::resolve`] and the app lock ([`take_app_lock`]).
//! Then `setup` manages a [`Startup`], opens the window at once and spawns [`boot`] on the Tauri async runtime: open
//! the database in the App role (after emptying the backup temp directory), migrate it, start the change feed. Commands
//! wait for the result through [`Startup::services`]; `app_ready` returns it to the UI.

use std::fs::{DirBuilder, File, OpenOptions, TryLockError};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::sync::Arc;
use std::time::Duration;

use harvey_core::backup::{
    BackupOutcome, BackupRunner, BackupService, DestinationPlatform, KeyStore,
};
use harvey_core::contacts::{CompanyMentionSource, PersonMentionSource};
use harvey_core::migrate::{self, NoopHooks};
use harvey_core::onboarding::OnboardingService;
use harvey_core::reference::ReferenceService;
use harvey_core::richtext::MentionRegistry;
use harvey_core::settings::{REGISTRY, SettingsService};
use harvey_core::{Actor, Clock, Ctx, Db, SystemClock};
use harvey_db::{
    DataDir, DbConfig, DbError, LATEST_SCHEMA_VERSION, LocalDir, LocalSettingsFile, ManagedDb,
    OpenRole,
};
use tokio::sync::SetOnce;

use crate::change_feed::{ChangeFeed, PoolChangeLog};
use crate::error::AppError;
use crate::events::EntityChanged;
use crate::filevault::FileVaultCheck;
use crate::native_panel::PanelSlot;

/// The exclusive `flock` on `harvey-app.lock`: one Harvey.app per data directory. Released when dropped (or when the
/// process exits).
#[derive(Debug)]
pub struct AppLock {
    _file: File,
}

/// Why [`take_app_lock`] failed.
#[derive(Debug, PartialEq, Eq)]
pub enum LockError {
    /// Another Harvey.app holds the lock: this process must quit.
    Held,
    /// The directory or the lock file cannot be created or locked.
    Failed(DbError),
}

/// Creates the data directory (0700) and the lock file (0600) if needed, and takes the non-blocking exclusive lock.
pub fn take_app_lock(data_dir: &DataDir) -> Result<AppLock, LockError> {
    let file = DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(data_dir.dir())
        .and_then(|()| {
            OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .open(data_dir.app_lock())
        })
        .map_err(|e| LockError::Failed(e.into()))?;
    match file.try_lock() {
        Ok(()) => Ok(AppLock { _file: file }),
        Err(TryLockError::WouldBlock) => Err(LockError::Held),
        Err(TryLockError::Error(e)) => Err(LockError::Failed(e.into())),
    }
}

/// What the backups need from the system.
#[derive(Debug, Clone)]
pub struct Platform {
    pub keys: Arc<dyn KeyStore>,
    pub folders: Arc<dyn DestinationPlatform>,
}

impl Platform {
    /// The real one: the login keychain, under the channel's own service name, and Foundation. Building it reads
    /// nothing, so no system prompt appears at launch.
    #[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
    #[must_use]
    pub fn current() -> Self {
        use harvey_core::backup::{KeychainKeyStore, MacPlatform};
        Self {
            keys: Arc::new(KeychainKeyStore::new(harvey_db::Channel::current())),
            folders: Arc::new(MacPlatform::new()),
        }
    }

    /// In memory (`fake-platform`, every other OS).
    #[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
    #[must_use]
    pub fn current() -> Self {
        use harvey_core::backup::{FakeKeyStore, FakePlatform};
        Self {
            keys: Arc::new(FakeKeyStore::new()),
            folders: Arc::new(FakePlatform::new()),
        }
    }
}

/// The services, once startup succeeded.
#[derive(Debug)]
pub struct AppState {
    // TODO(#35): the services still run on this `Db`; only `maintenance_status` uses `managed`.
    db: Arc<Db>,
    /// Reads the maintenance state. It never migrates and reconnects after a restore.
    managed: ManagedDb,
    clock: Arc<dyn Clock>,
    feed: ChangeFeed,
    settings: Arc<SettingsService>,
    backup: BackupService,
    backup_runner: BackupRunner,
    panel_slot: PanelSlot,
    mentions: Arc<MentionRegistry>,
    onboarding: OnboardingService,
    filevault: FileVaultCheck,
}

impl AppState {
    /// The context of a call made by the user through the app.
    pub fn ctx(&self) -> Ctx {
        Ctx::new(Arc::clone(&self.db), Arc::clone(&self.clock), Actor::app())
    }

    /// The database as the maintenance client sees it (`maintenance_status`).
    pub fn managed_db(&self) -> &ManagedDb {
        &self.managed
    }

    /// The change feed, to pause it during maintenance (#65).
    pub fn change_feed(&self) -> &ChangeFeed {
        &self.feed
    }

    /// The typed settings: `Shared` ones in the database, `Device` ones in `local.json`.
    pub fn settings(&self) -> &SettingsService {
        &self.settings
    }

    /// Backups and their key (#62). Built over [`AppState::settings`], the only settings service.
    pub fn backup(&self) -> &BackupService {
        &self.backup
    }

    /// The backups to the user's folder (#63), over [`AppState::backup`].
    pub fn backup_runner(&self) -> &BackupRunner {
        &self.backup_runner
    }

    /// Held while a native panel is open.
    pub fn panel_slot(&self) -> &PanelSlot {
        &self.panel_slot
    }

    /// The onboarding (#46), over the production step registry.
    pub fn onboarding(&self) -> &OnboardingService {
        &self.onboarding
    }

    /// The FileVault status, cached (#46).
    pub fn filevault(&self) -> &FileVaultCheck {
        &self.filevault
    }

    /// The mention sources (#51): the entities registered in [`mention_registry`]; the others resolve to `unknown`.
    pub fn mentions(&self) -> &Arc<MentionRegistry> {
        &self.mentions
    }
}

/// The startup result, as Tauri managed state. The app lock lives here rather than in [`AppState`], so it is held for
/// the whole process even when startup fails and the window shows the error.
#[derive(Debug)]
pub struct Startup {
    _lock: Option<AppLock>,
    result: SetOnce<Result<AppState, AppError>>,
}

impl Startup {
    /// Startup in progress: [`boot`] runs, then [`Startup::finish`].
    pub fn pending(lock: AppLock) -> Self {
        Self {
            _lock: Some(lock),
            result: SetOnce::new(),
        }
    }

    /// Startup that failed before [`boot`] could run (the data directory or the lock).
    pub fn failed(error: AppError) -> Self {
        Self {
            _lock: None,
            result: SetOnce::new_with(Some(Err(error))),
        }
    }

    /// Stores the result and wakes every waiter. Only the first result counts.
    pub fn finish(&self, result: Result<AppState, AppError>) {
        if self.result.set(result).is_err() {
            tracing::warn!("startup finished twice; the first result stands");
        }
    }

    /// Whether startup finished with an error: the window shows it and there are no services. `false` while it runs.
    pub fn has_failed(&self) -> bool {
        matches!(self.result.get(), Some(Err(_)))
    }

    /// Waits for startup to finish, then returns the services or the error that stopped it. Every call returns the
    /// same result.
    pub async fn services(&self) -> Result<&AppState, AppError> {
        self.result.wait().await.as_ref().map_err(Clone::clone)
    }
}

/// The mention sources (#51). Each entity issue adds one line here (a second source for one entity panics at
/// startup).
fn mention_registry() -> Arc<MentionRegistry> {
    let mut registry = MentionRegistry::default();
    registry.register(Arc::new(PersonMentionSource));
    registry.register(Arc::new(CompanyMentionSource));
    Arc::new(registry)
}

/// Builds the settings service over the `local.json` of `local_dir` and the backup services over `platform`, empties the
/// backup temp directory (the caller holds the app lock), opens the database in the App role, migrates it and starts the
/// change feed, which polls every `period` and passes its events to `emit`. `on_backup` gets the outcome of every backup
/// attempt; none starts here. A failure is logged by kind only.
pub async fn boot<E, B>(
    data_dir: DataDir,
    local_dir: LocalDir,
    platform: Platform,
    period: Duration,
    emit: E,
    on_backup: B,
) -> Result<AppState, AppError>
where
    E: Fn(EntityChanged) + Send + 'static,
    B: Fn(BackupOutcome) + Send + Sync + 'static,
{
    boot_db(data_dir, local_dir, platform, period, emit, on_backup)
        .await
        .inspect_err(|error| {
            tracing::error!(kind = %error, "startup failed");
        })
}

async fn boot_db<E, B>(
    data_dir: DataDir,
    local_dir: LocalDir,
    platform: Platform,
    period: Duration,
    emit: E,
    on_backup: B,
) -> Result<AppState, AppError>
where
    E: Fn(EntityChanged) + Send + 'static,
    B: Fn(BackupOutcome) + Send + Sync + 'static,
{
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    let settings = Arc::new(SettingsService::new(
        &REGISTRY,
        Arc::new(LocalSettingsFile::new(local_dir.local_settings())),
    ));
    let backup = BackupService::new(
        data_dir.clone(),
        platform.keys,
        Arc::clone(&settings),
        Arc::clone(&clock),
        env!("CARGO_PKG_VERSION"),
    );
    // What a crash left, plaintext included. Before the migrations, and a failure does not stop them.
    if let Err(e) = backup.clean_temp_files(Actor::app()).await {
        tracing::warn!(kind = %AppError::from(e), "backup temp files not cleaned");
    }
    let config = DbConfig::new(
        data_dir.clone(),
        OpenRole::App {
            latest_version: LATEST_SCHEMA_VERSION,
        },
    );
    let busy_timeout = config.busy_timeout;
    let startup = |e: DbError| AppError::from_startup(&e);
    let db = Db::open(config).await.map_err(startup)?;
    // TODO(#35): `harvey_db::maintenance::MaintenanceHooks` once it exists. The snapshot hook stays a no-op (#64).
    migrate::run(&db, &NoopHooks).await.map_err(startup)?;
    let db = Arc::new(db);
    // After the migration: a `ManagedDb` is opened on a current schema and never migrates.
    let managed = ManagedDb::open(DbConfig::new(
        data_dir.clone(),
        OpenRole::App {
            latest_version: LATEST_SCHEMA_VERSION,
        },
    ))
    .await
    .map_err(startup)?;
    // Before the change feed starts, so the seed emits no event.
    ReferenceService::new(Ctx::new(Arc::clone(&db), Arc::clone(&clock), Actor::app()))
        .seed_defaults_if_empty()
        .await
        .map_err(|e| match AppError::from(e) {
            // The startup screen knows these kinds only; a rule error (`Validation`, `Conflict`, …) is a bug here.
            kind @ (AppError::SchemaMismatch | AppError::Maintenance | AppError::Storage) => kind,
            _ => AppError::Internal,
        })?;
    let log = PoolChangeLog::open(&data_dir, busy_timeout)
        .await
        .map_err(startup)?;
    let feed = ChangeFeed::start(log, period, emit)
        .await
        .map_err(startup)?;
    // Last: the launch backup and the interval count from here.
    let backup_runner = BackupRunner::new(backup.clone(), platform.folders, local_dir, on_backup);
    Ok(AppState {
        mentions: mention_registry(),
        db,
        managed,
        clock,
        feed,
        settings,
        backup,
        backup_runner,
        panel_slot: PanelSlot::default(),
        onboarding: OnboardingService::default(),
        filevault: FileVaultCheck::platform(),
    })
}

/// Startup on fakes, for the tests of the crate.
#[cfg(test)]
pub(crate) mod testing {
    use std::path::Path;
    use std::sync::Arc;
    use std::time::Duration;

    use harvey_core::backup::{BackupOutcome, FakeKeyStore, FakePlatform};
    use harvey_db::{DataDir, LocalDir};
    use tauri::test::{MockRuntime, mock_app};
    use tauri::{App, Manager};

    use super::{AppState, Platform, Startup, boot, take_app_lock};
    use crate::error::AppError;
    use crate::events::EntityChanged;

    pub(crate) fn data_dir(root: &Path) -> DataDir {
        DataDir::from_path(root.join("Harvey")).unwrap()
    }

    pub(crate) fn fake_platform() -> Platform {
        Platform {
            keys: Arc::new(FakeKeyStore::new()),
            folders: Arc::new(FakePlatform::new()),
        }
    }

    /// Boots in `root`.
    pub(crate) async fn boot_in(
        root: &Path,
        platform: Platform,
        emit: impl Fn(EntityChanged) + Send + 'static,
        on_backup: impl Fn(BackupOutcome) + Send + Sync + 'static,
    ) -> Result<AppState, AppError> {
        boot(
            data_dir(root),
            LocalDir::from_path(root.join("Local")).unwrap(),
            platform,
            Duration::from_millis(10),
            emit,
            on_backup,
        )
        .await
    }

    /// A mock app over a [`Startup`] that booted in `root`, so that the commands are called as they are.
    pub(crate) async fn booted_app(
        root: &Path,
        platform: Platform,
        emit: impl Fn(EntityChanged) + Send + 'static,
    ) -> App<MockRuntime> {
        let startup = Startup::pending(take_app_lock(&data_dir(root)).unwrap());
        startup.finish(boot_in(root, platform, emit, |_| {}).await);
        let app = mock_app();
        app.manage(startup);
        app
    }

    /// Boots in `root`, and nobody listens.
    pub(crate) async fn boot_quietly(root: &Path) -> Result<AppState, AppError> {
        boot_in(root, fake_platform(), |_| {}, |_| {}).await
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use harvey_core::Actor;
    use harvey_core::backup::{FakeKeyStore, KeyStore, KeyStoreError};
    use harvey_db::{DataDir, DbError, LATEST_SCHEMA_VERSION, OpenStatus};
    use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
    use sqlx::{AssertSqlSafe, ConnectOptions};

    use super::testing::{boot_in, boot_quietly, data_dir, fake_platform};
    use super::{LockError, Platform, Startup, take_app_lock};
    use crate::error::AppError;

    /// What a crash during a backup leaves in `tmp/`: a plaintext copy of the database.
    fn leftover(dir: &DataDir) -> std::path::PathBuf {
        std::fs::create_dir_all(dir.tmp_dir()).unwrap();
        let path = dir.tmp_dir().join("backup-crash.tmp");
        std::fs::write(&path, "plaintext").unwrap();
        path
    }

    #[tokio::test]
    async fn boot_removes_the_leftovers_of_a_backup() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = data_dir(tmp.path());
        let left = leftover(&dir);
        boot_quietly(tmp.path()).await.unwrap();
        assert!(!left.exists());
    }

    #[tokio::test]
    async fn boot_goes_on_when_the_cleanup_fails() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = data_dir(tmp.path());
        std::fs::create_dir_all(dir.dir()).unwrap();
        // A file where the directory should be: it cannot be emptied.
        std::fs::write(dir.tmp_dir(), "x").unwrap();
        boot_quietly(tmp.path()).await.unwrap();
    }

    #[tokio::test]
    async fn boot_never_touches_the_key_store() {
        let tmp = tempfile::tempdir().unwrap();
        let keys = Arc::new(FakeKeyStore::new());
        // Any call would fail, and be logged: none may be made, so nothing can prompt at launch.
        keys.set_failure(Some(KeyStoreError::AccessDenied));
        let platform = Platform {
            keys: Arc::clone(&keys) as Arc<dyn KeyStore>,
            ..fake_platform()
        };
        let state = boot_in(tmp.path(), platform, |_| {}, |_| {}).await.unwrap();
        keys.set_failure(None);
        assert!(keys.list().unwrap().is_empty());
        assert_eq!(
            state.backup().recovery_key_saved_at(Actor::app()).await,
            Ok(None)
        );
    }

    #[test]
    fn the_app_lock_is_exclusive() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = data_dir(tmp.path());
        let held = take_app_lock(&dir).unwrap();
        assert_eq!(take_app_lock(&dir).unwrap_err(), LockError::Held);
        drop(held);
        let again = take_app_lock(&dir).unwrap();
        drop(again);
        assert!(dir.app_lock().is_file());
    }

    #[test]
    fn a_lock_file_that_cannot_be_created_fails() {
        let tmp = tempfile::tempdir().unwrap();
        // A file where the directory should be.
        std::fs::write(tmp.path().join("Harvey"), b"").unwrap();
        assert!(matches!(
            take_app_lock(&data_dir(tmp.path())),
            Err(LockError::Failed(DbError::Io(_)))
        ));
    }

    #[tokio::test]
    async fn boot_opens_migrates_and_serves() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = data_dir(tmp.path());
        let lock = take_app_lock(&dir).unwrap();
        let startup = Arc::new(Startup::pending(lock));

        let waiter = {
            let startup = Arc::clone(&startup);
            tokio::spawn(async move { startup.services().await.map(|_| ()) })
        };
        startup.finish(boot_quietly(tmp.path()).await);
        assert_eq!(waiter.await.unwrap(), Ok(()));

        let state = startup.services().await.unwrap();
        let ctx = state.ctx();
        assert_eq!(ctx.db().status(), OpenStatus::Ready);
        let paused = state.change_feed().pause().await;
        paused.resume();
    }

    #[tokio::test]
    async fn boot_seeds_the_lists_once() {
        let tmp = tempfile::tempdir().unwrap();
        let count = || {
            let root = tmp.path();
            async move {
                let state = boot_quietly(root).await.unwrap();
                let n: i64 = state
                    .ctx()
                    .read(|c| {
                        Box::pin(async move {
                            Ok(
                                sqlx::query_scalar("SELECT count(DISTINCT list) FROM ref_value")
                                    .fetch_one(c)
                                    .await?,
                            )
                        })
                    })
                    .await
                    .unwrap();
                let rows: i64 = state
                    .ctx()
                    .read(|c| {
                        Box::pin(async move {
                            Ok(sqlx::query_scalar("SELECT count(*) FROM ref_value")
                                .fetch_one(c)
                                .await?)
                        })
                    })
                    .await
                    .unwrap();
                (n, rows)
            }
        };
        let (lists, rows) = count().await;
        assert_eq!(lists, 13);
        // A second boot on the same data directory adds nothing.
        assert_eq!(count().await, (13, rows));
    }

    #[tokio::test]
    async fn a_newer_database_is_a_schema_mismatch() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = data_dir(tmp.path());
        std::fs::create_dir_all(dir.dir()).unwrap();
        let mut conn = SqliteConnectOptions::new()
            .filename(dir.database())
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .connect()
            .await
            .unwrap();
        sqlx::query(AssertSqlSafe(format!(
            "PRAGMA user_version = {}",
            LATEST_SCHEMA_VERSION + 1
        )))
        .execute(&mut conn)
        .await
        .unwrap();
        drop(conn);

        let result = boot_quietly(tmp.path()).await;
        assert_eq!(result.unwrap_err(), AppError::SchemaMismatch);
    }

    #[tokio::test]
    async fn an_unusable_directory_is_a_storage_error() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("Harvey"), b"").unwrap();
        let result = boot_quietly(tmp.path()).await;
        assert_eq!(result.unwrap_err(), AppError::Storage);
    }

    #[tokio::test]
    async fn a_failed_startup_is_returned_to_every_caller() {
        let startup = Startup::failed(AppError::Storage);
        assert_eq!(startup.services().await.unwrap_err(), AppError::Storage);
        assert_eq!(startup.services().await.unwrap_err(), AppError::Storage);
        // A second result does not replace the first.
        startup.finish(Err(AppError::Internal));
        assert_eq!(startup.services().await.unwrap_err(), AppError::Storage);
    }
}
