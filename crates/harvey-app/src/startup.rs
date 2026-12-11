//! The startup sequence (#36, `docs/architecture.md` › Startup).
//!
//! In `run()`, before any window: the panic hook, logging, [`DataDir::resolve`] and the app lock ([`take_app_lock`]).
//! Then `setup` manages a [`Startup`], opens the window at once and spawns [`boot`] on the Tauri async runtime: open
//! the database in the App role, migrate it, start the change feed. Commands wait for the result through
//! [`Startup::services`]; `app_ready` returns it to the UI.

use std::fs::{DirBuilder, File, OpenOptions, TryLockError};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use harvey_core::migrate::{self, NoopHooks};
use harvey_core::{Actor, Clock, Ctx, Db, SystemClock};
use harvey_db::{DataDir, DbConfig, DbError, LATEST_SCHEMA_VERSION, OpenRole};
use tokio::sync::watch;

use crate::change_feed::{ChangeFeed, PoolChangeLog};
use crate::error::AppError;
use crate::events::EntityChanged;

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

/// The services, once startup succeeded.
#[derive(Debug)]
pub struct AppState {
    // TODO(#35): `ManagedDb`, which reconnects around maintenance.
    db: Arc<Db>,
    clock: Arc<dyn Clock>,
    feed: ChangeFeed,
}

impl AppState {
    /// The context of a call made by the user through the app.
    pub fn ctx(&self) -> Ctx {
        Ctx::new(Arc::clone(&self.db), Arc::clone(&self.clock), Actor::app())
    }

    /// The change feed, to pause it during maintenance (#65).
    pub fn change_feed(&self) -> &ChangeFeed {
        &self.feed
    }
}

/// The startup result, as Tauri managed state. The app lock lives here rather than in [`AppState`], so it is held for
/// the whole process even when startup fails and the window shows the error.
#[derive(Debug)]
pub struct Startup {
    _lock: Option<AppLock>,
    result: OnceLock<Result<AppState, AppError>>,
    done: watch::Sender<bool>,
}

impl Startup {
    /// Startup in progress: [`boot`] runs, then [`Startup::finish`].
    pub fn pending(lock: AppLock) -> Self {
        Self {
            _lock: Some(lock),
            result: OnceLock::new(),
            done: watch::Sender::new(false),
        }
    }

    /// Startup that failed before [`boot`] could run (the data directory or the lock).
    pub fn failed(error: AppError) -> Self {
        let startup = Self {
            _lock: None,
            result: OnceLock::new(),
            done: watch::Sender::new(false),
        };
        startup.finish(Err(error));
        startup
    }

    /// Stores the result and wakes every waiter. Only the first result counts.
    pub fn finish(&self, result: Result<AppState, AppError>) {
        if self.result.set(result).is_err() {
            tracing::warn!("startup finished twice; the first result stands");
        }
        self.done.send_replace(true);
    }

    /// Waits for startup to finish, then returns the services or the error that stopped it. Every call returns the
    /// same result.
    pub async fn services(&self) -> Result<&AppState, AppError> {
        // The sender lives in `self`, so the channel cannot close while this waits.
        let _ = self.done.subscribe().wait_for(|&done| done).await;
        match self.result.get() {
            Some(result) => result.as_ref().map_err(Clone::clone),
            None => Err(AppError::Internal),
        }
    }
}

/// Opens the database in the App role, migrates it and starts the change feed, which polls every `period` and passes
/// its events to `emit`. A failure is logged by kind only.
pub async fn boot<E>(data_dir: DataDir, period: Duration, emit: E) -> Result<AppState, AppError>
where
    E: Fn(EntityChanged) + Send + 'static,
{
    boot_db(data_dir, period, emit).await.map_err(|e| {
        let error = AppError::from_startup(&e);
        tracing::error!(kind = %error, "startup failed");
        error
    })
}

async fn boot_db<E>(data_dir: DataDir, period: Duration, emit: E) -> Result<AppState, DbError>
where
    E: Fn(EntityChanged) + Send + 'static,
{
    let config = DbConfig::new(
        data_dir.clone(),
        OpenRole::App {
            latest_version: LATEST_SCHEMA_VERSION,
        },
    );
    let busy_timeout = config.busy_timeout;
    let db = Db::open(config).await?;
    // TODO(#35): `harvey_db::maintenance::MaintenanceHooks` once it exists. The snapshot hook stays a no-op (#64).
    migrate::run(&db, &NoopHooks).await?;
    let log = PoolChangeLog::open(&data_dir, busy_timeout).await?;
    let feed = ChangeFeed::start(log, period, emit).await?;
    Ok(AppState {
        db: Arc::new(db),
        clock: Arc::new(SystemClock),
        feed,
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Duration;

    use harvey_db::{DataDir, DbError, LATEST_SCHEMA_VERSION, OpenStatus};
    use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
    use sqlx::{AssertSqlSafe, ConnectOptions};

    use super::{LockError, Startup, boot, take_app_lock};
    use crate::error::AppError;

    fn data_dir(root: &std::path::Path) -> DataDir {
        DataDir::from_path(root.join("Harvey")).unwrap()
    }

    const PERIOD: Duration = Duration::from_millis(10);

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
        startup.finish(boot(dir, PERIOD, |_| {}).await);
        assert_eq!(waiter.await.unwrap(), Ok(()));

        let state = startup.services().await.unwrap();
        let ctx = state.ctx();
        assert_eq!(ctx.db().status(), OpenStatus::Ready);
        let paused = state.change_feed().pause().await;
        paused.resume();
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

        let result = boot(dir, PERIOD, |_| {}).await;
        assert_eq!(result.unwrap_err(), AppError::SchemaMismatch);
    }

    #[tokio::test]
    async fn an_unusable_directory_is_a_storage_error() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("Harvey"), b"").unwrap();
        let result = boot(data_dir(tmp.path()), PERIOD, |_| {}).await;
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
