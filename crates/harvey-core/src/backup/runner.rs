//! [`BackupRunner`]: the backups to the folder that the user chose, by themselves or on demand (#63).

use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use harvey_backup::{
    BackupFailure, BackupLog, BackupLogEntry, BackupOutcome as LoggedOutcome, BackupTrigger,
    Destination, DestinationError, DestinationPlatform, FolderHealth, FolderKind, FolderProbe,
    ListedBackup, LiveDb, PROBE_LIMIT, WAKE_LIMIT, WrittenBackup,
};
use harvey_db::maintenance::read_state;
use harvey_db::{DataDir, LocalDir, MaintenanceStatus};
use jiff::SignedDuration;
use tokio::sync::{Mutex as AsyncMutex, OwnedSemaphorePermit, Semaphore};

use super::error::{folder_refused, snapshot_failure};
use super::scheduler::{BackupHistory, BackupScheduler};
use super::service::{BackupService, RESOURCE, blocking, task_failed};
use super::types::{
    BackupAttempt, BackupFile, BackupFolderInfo, BackupFolderState, BackupOutcome, BackupStatus,
    LiveDbIntegrity,
};
use crate::settings::{BACKUP_FOLDER, BACKUP_INTERVAL_HOURS, BACKUP_KEY_REF, BackupFolder};
use crate::{Actor, CoreError, Ctx};

const NOT_SET: CoreError = CoreError::Validation {
    field: "folder",
    key: "backup.folder_not_set",
};

const IN_PROGRESS: CoreError = CoreError::Conflict {
    key: "backup.in_progress",
};

/// Backs up to the user's folder: when it is due, on quit, and on demand. Cloning it shares the same runner; the app
/// needs one.
///
/// One attempt runs at a time, on its own task: it goes on to its end when the caller is dropped. Every attempt has an
/// entry in the backup log, and is announced to `on_finished`. Every call is for
/// [`Source::App`](crate::Source::App) only: anyone else gets `PermissionDenied { resource: "backup" }`. Needs a Tokio
/// runtime with its timer.
#[derive(Clone)]
pub struct BackupRunner(Arc<Inner>);

struct Inner {
    service: BackupService,
    platform: Arc<dyn DestinationPlatform>,
    local_dir: LocalDir,
    probe: FolderProbe,
    /// Never held across an `await`, as `scheduler`.
    log: Mutex<BackupLog>,
    scheduler: Mutex<BackupScheduler>,
    /// One permit, held by the running attempt.
    slot: Arc<Semaphore>,
    /// Held while the folder setting is replaced.
    folder_change: AsyncMutex<()>,
    on_finished: Box<dyn Fn(BackupOutcome) + Send + Sync>,
}

/// No path.
impl fmt::Debug for BackupRunner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BackupRunner").finish_non_exhaustive()
    }
}

impl BackupRunner {
    /// Reads the backup log, so call it once, at startup: the launch backup and the interval count from now.
    ///
    /// `on_finished` gets the outcome of every attempt, skipped ones included, once
    /// [`status`](Self::status) shows it.
    #[must_use]
    pub fn new(
        service: BackupService,
        platform: Arc<dyn DestinationPlatform>,
        local_dir: LocalDir,
        on_finished: impl Fn(BackupOutcome) + Send + Sync + 'static,
    ) -> Self {
        let now = service.now();
        Self(Arc::new(Inner {
            log: Mutex::new(BackupLog::load(service.data_dir(), now)),
            scheduler: Mutex::new(BackupScheduler::new(now)),
            service,
            platform,
            local_dir,
            probe: FolderProbe::new(),
            slot: Arc::new(Semaphore::new(1)),
            folder_change: AsyncMutex::new(()),
            on_finished: Box::new(on_finished),
        }))
    }

    /// Makes the backup that is due now, if any, and returns its outcome. Call it every minute. `None`: nothing is due,
    /// no folder is set, or another attempt is running.
    ///
    /// # Errors
    ///
    /// `Storage` when the settings cannot be read.
    pub async fn run_due(&self, ctx: &Ctx) -> Result<Option<BackupOutcome>, CoreError> {
        ctx.actor().require_app(RESOURCE)?;
        let inner = &self.0;
        // Before the scheduler, which decides about the launch once.
        let interval = inner.interval(ctx).await?;
        let folder = inner.folder().await?;
        let history = history(inner.log().entries());
        let due = inner
            .scheduler()
            .due(inner.service.now(), interval, history);
        let (Some(trigger), Some(folder)) = (due, folder) else {
            return Ok(None);
        };
        let Ok(slot) = Arc::clone(&inner.slot).try_acquire_owned() else {
            return Ok(None);
        };
        Ok(Some(self.attempt(ctx, trigger, folder, slot).await))
    }

    /// Makes a backup now, even if nothing changed. An attempt that failed is an outcome, not an error.
    ///
    /// # Errors
    ///
    /// Nothing was attempted: `Validation { field: "folder", key: "backup.folder_not_set" }`;
    /// `Conflict { key: "backup.in_progress" }`; `Storage`.
    pub async fn back_up_now(&self, ctx: &Ctx) -> Result<BackupOutcome, CoreError> {
        ctx.actor().require_app(RESOURCE)?;
        let folder = self.0.folder().await?.ok_or(NOT_SET)?;
        let slot = Arc::clone(&self.0.slot)
            .try_acquire_owned()
            .map_err(|_| IN_PROGRESS)?;
        Ok(self.attempt(ctx, BackupTrigger::Manual, folder, slot).await)
    }

    /// The backup of the on-quit hook: waits for the running attempt, then backs up what changed since. The caller sets
    /// the limit, by dropping the future. `None` when no folder is set.
    ///
    /// # Errors
    ///
    /// `Storage` when the settings cannot be read.
    pub async fn back_up_on_quit(&self, ctx: &Ctx) -> Result<Option<BackupOutcome>, CoreError> {
        ctx.actor().require_app(RESOURCE)?;
        let slot = Arc::clone(&self.0.slot)
            .acquire_owned()
            .await
            .map_err(|_| task_failed())?; // Never closed.
        let Some(folder) = self.0.folder().await? else {
            return Ok(None);
        };
        Ok(Some(
            self.attempt(ctx, BackupTrigger::Quit, folder, slot).await,
        ))
    }

    /// Makes `folder` the backup folder; the root of iCloud Drive means its subfolder `Harvey Backups`. A refusal keeps
    /// the previous one. It may wait for the user to answer the system's access prompt.
    ///
    /// # Errors
    ///
    /// `Validation { field: "folder", key }` with `backup.folder_in_container`, `backup.folder_in_trash` or
    /// `backup.folder_not_writable`; `Storage` when the settings cannot be written.
    pub async fn choose_folder(
        &self,
        actor: Actor,
        folder: impl Into<PathBuf>,
    ) -> Result<(), CoreError> {
        actor.require_app(RESOURCE)?;
        let inner = Arc::clone(&self.0);
        let folder = folder.into();
        // Its own task: the user chose, whatever happens to the window.
        let task = tokio::spawn(async move {
            let place = inner.place();
            let chosen = blocking(move || {
                let Place {
                    data_dir,
                    local_dir,
                    platform,
                } = place;
                let chosen = Destination::choose(folder, &data_dir, &local_dir, platform)
                    .map_err(folder_refused)?;
                Ok(BackupFolder {
                    path: chosen.path().to_owned(),
                    bookmark: chosen.bookmark(),
                })
            })
            .await?;
            let _alone = inner.folder_change.lock().await;
            inner.set_folder(chosen).await
        });
        task.await.unwrap_or_else(|_| Err(task_failed()))
    }

    /// What a screen shows about the backups. It writes nothing, and a folder that does not answer within 5 s is
    /// unreachable.
    ///
    /// # Errors
    ///
    /// `Storage` when the settings or the database cannot be read.
    pub async fn status(&self, ctx: &Ctx) -> Result<BackupStatus, CoreError> {
        ctx.actor().require_app(RESOURCE)?;
        let inner = &self.0;
        let folder = inner.folder().await?;
        let interval = inner.interval(ctx).await?;
        let recovery_key_saved_at = inner.service.recovery_key_saved_at(ctx.actor()).await?;
        let (_, generation) = maintenance(ctx).await?;
        let (folder_state, info) = match &folder {
            None => (BackupFolderState::NotSet, None),
            Some(folder) => {
                let (state, info) = inner.look_at(folder).await;
                (state, Some(info))
            }
        };

        // Read after the folder, which may take seconds.
        let in_progress = inner.slot.available_permits() == 0;
        let log = inner.log();
        let entries = log.entries();
        let history = history(entries);
        let next_scheduled_at = folder.is_some().then(|| {
            inner
                .scheduler()
                .next_scheduled_at(inner.service.now(), interval, history)
        });
        Ok(BackupStatus {
            folder_configured: folder.is_some(),
            folder_state,
            folder: info,
            in_progress,
            last_success_at: history.last_success_at,
            last_attempt: entries.iter().rev().find_map(|entry| {
                Some(BackupAttempt {
                    at: entry.ended_at(),
                    outcome: entry.outcome?.into(),
                })
            }),
            next_scheduled_at,
            encrypted: true,
            live_db_integrity: live_db_integrity(entries, generation),
            recovery_key_saved_at,
        })
    }

    /// The backups in the folder, newest first, also those of a lost log or of another Mac. Nothing is downloaded.
    /// Empty when no folder is set.
    ///
    /// # Errors
    ///
    /// `Validation { field: "folder", key: "backup.folder_unreachable" }`; `Storage` when the settings cannot be read.
    pub async fn list(&self, actor: Actor) -> Result<Vec<BackupFile>, CoreError> {
        actor.require_app(RESOURCE)?;
        let inner = &self.0;
        let Some(folder) = inner.folder().await? else {
            return Ok(Vec::new());
        };
        let place = inner.place();
        let listed = inner
            .probe
            .run(move || place.resolve(&folder)?.list())
            .await
            .unwrap_or(Err(DestinationError::FolderUnreachable))
            .map_err(folder_refused)?;

        let time_zone = inner.service.clock().time_zone();
        let log = inner.log();
        let mut files: Vec<BackupFile> = listed
            .into_iter()
            .map(|file| {
                let logged = log
                    .entries()
                    .iter()
                    .rev()
                    .filter_map(|entry| entry.file.as_ref())
                    .find(|logged| logged.name == file.name);
                BackupFile {
                    created_at: logged.map_or_else(
                        || file.name.created_at(&time_zone),
                        |logged| logged.created_at,
                    ),
                    verified: logged
                        .is_some_and(|logged| logged.verified && is_file(logged, &file)),
                    id: file.name.file_name(),
                    size: file.size,
                    download: file.download.into(),
                }
            })
            .collect();
        // Stable: two files of the same instant stay in the order of their names.
        files.sort_by_key(|file| std::cmp::Reverse(file.created_at));
        Ok(files)
    }

    async fn attempt(
        &self,
        ctx: &Ctx,
        trigger: BackupTrigger,
        folder: BackupFolder,
        slot: OwnedSemaphorePermit,
    ) -> BackupOutcome {
        let inner = Arc::clone(&self.0);
        tokio::spawn(inner.attempt(ctx.clone(), trigger, folder, slot))
            .await
            .unwrap_or(LoggedOutcome::Failed(BackupFailure::Unexpected))
            .into()
    }
}

/// What an attempt found out, for its log entry.
#[derive(Default)]
struct Facts {
    file: Option<WrittenBackup>,
    last_change_log_id: Option<i64>,
    generation: Option<i64>,
    live_db: Option<LiveDb>,
}

impl Inner {
    /// One attempt, from its log entry to its announcement.
    async fn attempt(
        self: Arc<Self>,
        ctx: Ctx,
        trigger: BackupTrigger,
        folder: BackupFolder,
        slot: OwnedSemaphorePermit,
    ) -> LoggedOutcome {
        let started = Instant::now();
        let open = self.log().start(trigger, self.service.now());
        // A task again: a panic must not leave the entry open.
        let work = tokio::spawn({
            let inner = Arc::clone(&self);
            async move {
                let mut facts = Facts::default();
                let result = inner.back_up(&ctx, trigger, folder, &mut facts).await;
                (result, facts)
            }
        });
        let (result, facts) = work
            .await
            .unwrap_or_else(|_| (Err(BackupFailure::Unexpected), Facts::default()));
        let outcome = result.unwrap_or_else(LoggedOutcome::Failed);
        self.log()
            .complete(open, outcome, self.service.now(), |entry| {
                entry.file = facts.file;
                entry.last_change_log_id = facts.last_change_log_id;
                entry.generation = facts.generation;
                entry.live_db = facts.live_db;
            });
        tracing::info!(?trigger, %outcome, duration = ?started.elapsed(), "backup attempt finished");
        // First, so that a screen that refreshes on the announcement does not see it running.
        drop(slot);
        (self.on_finished)(outcome.into());
        outcome
    }

    async fn back_up(
        &self,
        ctx: &Ctx,
        trigger: BackupTrigger,
        folder: BackupFolder,
        facts: &mut Facts,
    ) -> Result<LoggedOutcome, BackupFailure> {
        // Before the snapshot: a restore in between must look like a change to the next attempt.
        match maintenance(ctx).await {
            Ok((MaintenanceStatus::Idle, generation)) => facts.generation = Some(generation),
            Ok((MaintenanceStatus::Held(_), _)) => return Err(BackupFailure::SnapshotFailed),
            // A damaged database is backed up all the same, if it can be copied.
            Err(e) => tracing::warn!(error = %e, "backup: database generation unknown"),
        }
        // A quit has no time to wait for a disk that sleeps.
        let limit = match trigger {
            BackupTrigger::Quit => PROBE_LIMIT,
            BackupTrigger::Launch | BackupTrigger::Interval | BackupTrigger::Manual => WAKE_LIMIT,
        };
        let (destination, files) = self.open_folder(&folder, limit).await?;
        if trigger != BackupTrigger::Manual
            && let Some(id) = self.unchanged(ctx, facts.generation, &files).await
        {
            facts.last_change_log_id = id;
            return Ok(LoggedOutcome::SkippedNoChange);
        }

        let backup = self
            .service
            .snapshot_encrypted(ctx.actor(), ctx.db())
            .await
            .map_err(snapshot_failure)
            .inspect_err(|failure| {
                if *failure == BackupFailure::IntegrityFailed {
                    facts.live_db = Some(LiveDb::Failed);
                }
            })?;
        facts.live_db = Some(backup.live_db());
        facts.last_change_log_id = backup.manifest().last_change_log_id;
        let time_zone = self.service.clock().time_zone();
        let written =
            tokio::task::spawn_blocking(move || destination.write(&backup, &time_zone)).await;
        facts.file = Some(written.map_err(|_| BackupFailure::Unexpected)??);
        Ok(LoggedOutcome::Ok)
    }

    /// The folder and its backups. A new bookmark is stored when the folder has moved.
    async fn open_folder(
        &self,
        folder: &BackupFolder,
        limit: Duration,
    ) -> Result<(Destination, Vec<ListedBackup>), BackupFailure> {
        let place = self.place();
        let (destination, files, moved) = self
            .probe
            .run_within(limit, {
                let folder = folder.clone();
                move || {
                    let destination = place.resolve(&folder)?;
                    let files = destination.list()?;
                    let has_moved =
                        destination.bookmark_is_stale() || destination.path() != folder.path;
                    let moved =
                        has_moved
                            .then(|| destination.bookmark())
                            .flatten()
                            .map(|bookmark| BackupFolder {
                                path: destination.path().to_owned(),
                                bookmark: Some(bookmark),
                            });
                    Ok::<_, DestinationError>((destination, files, moved))
                }
            })
            .await
            .unwrap_or(Err(DestinationError::FolderUnreachable))?;
        if let Some(moved) = moved
            && let Err(e) = self.replace_folder(folder, moved).await
        {
            tracing::warn!(error = %e, "backup folder bookmark not refreshed");
        }
        Ok((destination, files))
    }

    /// Stores `new` unless the user chose another folder since `old` was read.
    async fn replace_folder(&self, old: &BackupFolder, new: BackupFolder) -> Result<(), CoreError> {
        let _alone = self.folder_change.lock().await;
        if self.folder().await?.as_ref() == Some(old) {
            self.set_folder(new).await?;
        }
        Ok(())
    }

    /// The last change, if the last good backup has it too, opens with the active key, and is still among `files`.
    async fn unchanged(
        &self,
        ctx: &Ctx,
        generation: Option<i64>,
        files: &[ListedBackup],
    ) -> Option<Option<i64>> {
        let generation = generation?;
        let current = ctx
            .read(|conn| {
                Box::pin(async move {
                    Ok(sqlx::query_scalar("SELECT max(id) FROM change_log")
                        .fetch_one(conn)
                        .await?)
                })
            })
            .await
            .ok()?;
        let active_key = self
            .service
            .settings()
            .device_get(BACKUP_KEY_REF, self.service.now())
            .await
            .ok()??;
        let log = self.log();
        let last = log.entries().iter().rev().find(|entry| is_success(entry))?;
        let written = last.file.as_ref()?;
        (last.generation == Some(generation)
            && last.last_change_log_id == current
            && written.key_id.to_string() == active_key
            && files.iter().any(|file| is_file(written, file)))
        .then_some(current)
    }

    async fn look_at(&self, folder: &BackupFolder) -> (BackupFolderState, BackupFolderInfo) {
        let place = self.place();
        let answer = self
            .probe
            .run({
                let folder = folder.clone();
                move || match place.resolve(&folder) {
                    Ok(found) => (found.health(), found.kind(), folder_name(found.path())),
                    Err(_) => (
                        FolderHealth::Unreachable,
                        place.platform.folder_kind(&folder.path),
                        folder_name(&folder.path),
                    ),
                }
            })
            .await;
        // Only a network volume never answers.
        let (health, kind, name) = answer.unwrap_or_else(|| {
            (
                FolderHealth::Unreachable,
                FolderKind::External,
                folder_name(&folder.path),
            )
        });
        let state = match health {
            FolderHealth::Ok => BackupFolderState::Ok,
            FolderHealth::Unreachable => BackupFolderState::Unreachable,
        };
        let kind = kind.into();
        (state, BackupFolderInfo { name, kind })
    }

    async fn folder(&self) -> Result<Option<BackupFolder>, CoreError> {
        self.service
            .settings()
            .device_get(BACKUP_FOLDER, self.service.now())
            .await
    }

    /// With `folder_change` held.
    async fn set_folder(&self, folder: BackupFolder) -> Result<(), CoreError> {
        self.service
            .settings()
            .device_set(BACKUP_FOLDER, &Some(folder), self.service.now())
            .await
    }

    async fn interval(&self, ctx: &Ctx) -> Result<SignedDuration, CoreError> {
        let hours = self
            .service
            .settings()
            .get(ctx, BACKUP_INTERVAL_HOURS)
            .await?;
        Ok(SignedDuration::from_hours(hours.into()))
    }

    fn place(&self) -> Place {
        Place {
            data_dir: self.service.data_dir().clone(),
            local_dir: self.local_dir.clone(),
            platform: Arc::clone(&self.platform),
        }
    }

    fn log(&self) -> MutexGuard<'_, BackupLog> {
        self.log.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn scheduler(&self) -> MutexGuard<'_, BackupScheduler> {
        self.scheduler
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

/// What it takes to find the folder, for a thread that may block.
struct Place {
    data_dir: DataDir,
    local_dir: LocalDir,
    platform: Arc<dyn DestinationPlatform>,
}

impl Place {
    fn resolve(&self, folder: &BackupFolder) -> Result<Destination, DestinationError> {
        Destination::resolve(
            &folder.path,
            folder.bookmark.as_deref(),
            &self.data_dir,
            &self.local_dir,
            Arc::clone(&self.platform),
        )
    }
}

/// What runs on the database, and its generation.
async fn maintenance(ctx: &Ctx) -> Result<(MaintenanceStatus, i64), CoreError> {
    ctx.read(|conn| {
        Box::pin(async move {
            let (status, generation) = read_state(conn).await?;
            Ok((status, generation.0))
        })
    })
    .await
}

fn history(entries: &[BackupLogEntry]) -> BackupHistory {
    let last_success = entries.iter().rev().find(|entry| is_success(entry));
    BackupHistory {
        last_attempt_at: entries.last().map(BackupLogEntry::ended_at),
        last_success_at: last_success.map(BackupLogEntry::ended_at),
    }
}

fn is_success(entry: &BackupLogEntry) -> bool {
    entry.outcome == Some(LoggedOutcome::Ok)
}

/// `file` is still the one that was `written`, as far as its size tells.
fn is_file(written: &WrittenBackup, file: &ListedBackup) -> bool {
    written.name == file.name && written.size == file.size
}

/// Another generation is another database file.
fn live_db_integrity(entries: &[BackupLogEntry], generation: i64) -> LiveDbIntegrity {
    let last = entries.iter().rev().find(|entry| entry.live_db.is_some());
    last.filter(|entry| entry.generation == Some(generation))
        .and_then(|entry| entry.live_db)
        .map_or(LiveDbIntegrity::Unknown, Into::into)
}

fn folder_name(folder: &Path) -> String {
    folder
        .file_name()
        .unwrap_or(folder.as_os_str())
        .to_string_lossy()
        .into_owned()
}
