//! The startup sequence (#36, `docs/architecture.md` › Startup).
//!
//! In `run()`, before any window: the panic hook, logging, [`DataDir::resolve`] and the app lock ([`take_app_lock`]).
//! Then `setup` manages a [`Startup`], opens the window at once and spawns [`boot`] on the Tauri async runtime: open
//! the database in the App role (after emptying the backup temp directory), migrate it under the maintenance lock,
//! recover from an operation that crashed, seed the lists, start the change feed. Commands wait for the result through
//! [`Startup::services`]; `app_ready` returns it to the UI.

use std::fs::{DirBuilder, File, OpenOptions, TryLockError};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::sync::Arc;
use std::time::Duration;

use harvey_core::backup::restore::RestoreService;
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
    DataDir, DbConfig, DbError, LATEST_SCHEMA_VERSION, LocalDir, LocalSettingsFile,
    MaintenanceHooks, ManagedDb, OpenRole, recover,
};
use tokio::sync::SetOnce;

use crate::app_db::AppDb;
use crate::change_feed::{ChangeFeed, PoolChangeLog};
use crate::error::AppError;
use crate::events::EntityChanged;
use crate::filevault::FileVaultCheck;
use crate::native_panel::PanelSlot;
use crate::restore::{self, RestoreShell};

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

/// What the services need from the system.
#[derive(Debug, Clone)]
pub struct Platform {
    pub keys: Arc<dyn KeyStore>,
    pub folders: Arc<dyn DestinationPlatform>,
    pub clock: Arc<dyn Clock>,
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
            clock: Arc::new(SystemClock),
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
            clock: Arc::new(SystemClock),
        }
    }
}

/// The services, once startup succeeded.
#[derive(Debug)]
pub struct AppState {
    db: Arc<AppDb>,
    feed: Arc<ChangeFeed>,
    settings: Arc<SettingsService>,
    backup: BackupService,
    backup_runner: BackupRunner,
    restore: RestoreService,
    panel_slot: PanelSlot,
    mentions: Arc<MentionRegistry>,
    onboarding: OnboardingService,
    filevault: FileVaultCheck,
}

impl AppState {
    /// The context of one call: see [`AppDb::ctx`].
    ///
    /// # Errors
    ///
    /// `Maintenance` while a migration or a restore holds the database; see [`AppDb::ctx`].
    pub async fn ctx(&self) -> Result<Ctx, AppError> {
        self.db.ctx().await
    }

    /// The only handle on the database.
    pub fn db(&self) -> &Arc<AppDb> {
        &self.db
    }

    /// The change feed.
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

    /// The restore of a backup (#65).
    pub fn restore(&self) -> &RestoreService {
        &self.restore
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

    /// The services, without waiting: `None` while startup runs or when it failed.
    pub fn ready(&self) -> Option<&AppState> {
        self.result.get()?.as_ref().ok()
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
/// backup temp directory (the caller holds the app lock), opens the database in the App role, migrates it, recovers from
/// a maintenance operation that crashed, seeds the lists and starts the change feed, which polls every `period` and
/// passes its events to `emit`. `on_backup` gets the outcome of every backup attempt; none starts here. `shell`
/// is for the restores. A failure is logged by kind only.
pub async fn boot<E, B>(
    data_dir: DataDir,
    local_dir: LocalDir,
    platform: Platform,
    period: Duration,
    emit: E,
    on_backup: B,
    shell: RestoreShell,
) -> Result<AppState, AppError>
where
    E: Fn(EntityChanged) + Send + 'static,
    B: Fn(BackupOutcome) + Send + Sync + 'static,
{
    boot_db(
        data_dir, local_dir, platform, period, emit, on_backup, shell,
    )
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
    shell: RestoreShell,
) -> Result<AppState, AppError>
where
    E: Fn(EntityChanged) + Send + 'static,
    B: Fn(BackupOutcome) + Send + Sync + 'static,
{
    let clock = platform.clock;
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
    migrate_and_recover(&config, &clock)
        .await
        .map_err(startup)?;
    // After the migration (a `ManagedDb` never migrates) and the recovery (it refuses a row that is not idle).
    let managed = ManagedDb::open(config.clone()).await.map_err(startup)?;
    let db = Arc::new(AppDb::new(managed, clock));
    // Before the change feed starts, so the seed emits no event.
    ReferenceService::new(db.ctx().await?)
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
    let feed = Arc::new(feed);
    // As late as possible: the launch backup and the interval count from here.
    let backup_runner = BackupRunner::new(backup.clone(), platform.folders, local_dir, on_backup);
    let restore = restore::service(
        config,
        backup.clone(),
        backup_runner.clone(),
        Arc::clone(&db),
        Arc::clone(&feed),
        shell,
    );
    Ok(AppState {
        mentions: mention_registry(),
        db,
        feed,
        settings,
        backup,
        backup_runner,
        restore,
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

    use harvey_core::SystemClock;
    use harvey_core::backup::{BackupOutcome, FakeKeyStore, FakePlatform};
    use harvey_db::{DataDir, LocalDir};
    use tauri::test::{MockRuntime, mock_app};
    use tauri::{App, Manager};

    use super::{AppState, Platform, Startup, boot, take_app_lock};
    use crate::error::AppError;
    use crate::events::EntityChanged;
    use crate::export::Exporter;
    use crate::navigator::Navigator;
    use crate::restore::RestoreShell;

    pub(crate) fn data_dir(root: &Path) -> DataDir {
        DataDir::from_path(root.join("Harvey")).unwrap()
    }

    pub(crate) fn fake_platform() -> Platform {
        Platform {
            keys: Arc::new(FakeKeyStore::new()),
            folders: Arc::new(FakePlatform::new()),
            clock: Arc::new(SystemClock),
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
            shell(),
        )
        .await
    }

    /// The shell of an app of its own, which nobody listens to.
    pub(crate) fn shell() -> RestoreShell {
        let app = mock_app();
        manage_shell(&app);
        RestoreShell::new(app.handle())
    }

    /// The states that [`RestoreShell::new`] and its events use.
    pub(crate) fn manage_shell(app: &App<MockRuntime>) {
        app.manage(Navigator::default());
        app.manage(Arc::new(Exporter::platform(app.handle())));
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

/// Brings the schema to this build's version under the maintenance lock, then resets the `maintenance` row if a
/// migration or a restore crashed: until then every client, this app included, is refused. On a plain `Db`, closed at
/// the end.
async fn migrate_and_recover(config: &DbConfig, clock: &Arc<dyn Clock>) -> Result<(), DbError> {
    let db = Db::open(config.clone()).await?;
    // No snapshot before a migration until #64.
    let hooks = MaintenanceHooks::new(&db, Arc::clone(clock), &NoopHooks);
    let result = match migrate::run(&db, &hooks).await {
        Ok(_) => recover(&db, Arc::clone(clock)).await.map(drop),
        Err(e) => Err(e),
    };
    db.close().await;
    result
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use harvey_core::backup::{FakeKeyStore, KeyStore, KeyStoreError};
    use harvey_core::migrate::testing::migrated_to;
    use harvey_core::reference::{RefColor, RefCreate, RefList, ReferenceService};
    use harvey_core::{Actor, CoreError, Ctx};
    use harvey_db::{DataDir, DbError, Generation, LATEST_SCHEMA_VERSION, MIGRATIONS, OpenStatus};
    use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
    use sqlx::{AssertSqlSafe, ConnectOptions};

    use super::testing::{boot_in, boot_quietly, data_dir, fake_platform};
    use super::{LockError, Platform, Startup, take_app_lock};
    use crate::error::AppError;
    use crate::test_support::restore_guard;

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
        let ctx = state.ctx().await.unwrap();
        assert_eq!(ctx.db().status(), OpenStatus::Ready);
        let paused = state.change_feed().pause().await;
        paused.resume();
    }

    #[tokio::test]
    async fn boot_seeds_the_lists_once() {
        let tmp = tempfile::tempdir().unwrap();
        let count = || async {
            let state = boot_quietly(tmp.path()).await.unwrap();
            let n: i64 = state
                .ctx()
                .await
                .unwrap()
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
                .await
                .unwrap()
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

    /// A database at `version`, as the last run left it, after `sql`.
    async fn left_by_last_run(dir: &DataDir, version: u32, sql: &'static str) {
        let db = migrated_to(dir.clone(), version, MIGRATIONS).await.unwrap();
        harvey_db::write::<_, DbError, _>(&db, |c| {
            Box::pin(async move {
                sqlx::raw_sql(sql).execute(c).await?;
                Ok(())
            })
        })
        .await
        .unwrap();
        db.close().await;
    }

    /// `(state, generation)`, read outside the app.
    async fn maintenance_row(dir: &DataDir) -> (String, i64) {
        let mut conn = SqliteConnectOptions::new()
            .filename(dir.database())
            .connect()
            .await
            .unwrap();
        sqlx::query_as("SELECT state, generation FROM maintenance")
            .fetch_one(&mut conn)
            .await
            .unwrap()
    }

    /// One write through the services.
    async fn create(ctx: Ctx, label: &str) -> Result<(), CoreError> {
        let input = RefCreate {
            list: RefList::NoteType,
            label: label.into(),
            color: RefColor::Ocre,
            semantic: None,
            code: None,
        };
        ReferenceService::new(ctx).create(&input).await.map(drop)
    }

    #[tokio::test]
    async fn a_start_after_a_crashed_operation_recovers() {
        for (version, sql) in [
            (
                LATEST_SCHEMA_VERSION,
                "UPDATE maintenance SET state = 'restoring', generation = 6",
            ),
            (
                LATEST_SCHEMA_VERSION,
                "UPDATE maintenance SET state = 'migrating', generation = 6",
            ),
            // With a migration to run too: its own release resets the row, once.
            (
                LATEST_SCHEMA_VERSION - 1,
                "UPDATE maintenance SET state = 'restoring', generation = 6",
            ),
        ] {
            let tmp = tempfile::tempdir().unwrap();
            let dir = data_dir(tmp.path());
            left_by_last_run(&dir, version, sql).await;
            let state = boot_quietly(tmp.path()).await.unwrap();
            assert_eq!(maintenance_row(&dir).await, ("idle".into(), 7), "{sql}");
            assert_eq!(state.db().managed().generation(), Generation(7));
            create(state.ctx().await.unwrap(), "Fax").await.unwrap();
        }
    }

    #[tokio::test]
    async fn an_ordinary_start_leaves_the_generation() {
        let tmp = tempfile::tempdir().unwrap();
        drop(boot_quietly(tmp.path()).await.unwrap());
        let before = maintenance_row(&data_dir(tmp.path())).await;
        assert_eq!(before.0, "idle");
        drop(boot_quietly(tmp.path()).await.unwrap());
        assert_eq!(maintenance_row(&data_dir(tmp.path())).await, before);
    }

    #[tokio::test]
    async fn a_failed_migration_is_migration_failed() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = data_dir(tmp.path());
        // A table in the way of `0004_contacts.sql`.
        left_by_last_run(&dir, 3, "CREATE TABLE person (id TEXT)").await;
        let error = boot_quietly(tmp.path()).await.unwrap_err();
        assert_eq!(error, AppError::MigrationFailed);
        // Not left in maintenance: MCP and the widget say what is wrong instead.
        assert_eq!(maintenance_row(&dir).await, ("idle".into(), 1));
    }

    #[tokio::test]
    async fn the_context_is_refused_during_maintenance_and_reconnects_after() {
        let tmp = tempfile::tempdir().unwrap();
        let state = boot_quietly(tmp.path()).await.unwrap();
        let before = state.ctx().await.unwrap();
        let guard = restore_guard(before.db()).await;
        assert_eq!(state.ctx().await.unwrap_err(), AppError::Maintenance);
        // Checked before the lock: it cannot commit during the operation.
        assert_eq!(
            create(before.clone(), "Fax").await,
            Err(CoreError::Maintenance)
        );

        let generation = guard.finish().await.unwrap();
        let after = state.ctx().await.unwrap();
        assert!(!Arc::ptr_eq(before.db(), after.db()));
        assert_eq!(state.db().managed().generation(), generation);
        create(after, "Fax").await.unwrap();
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
