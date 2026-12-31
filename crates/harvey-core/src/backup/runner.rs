//! [`BackupRunner`]: the backups to the folder that the user chose, by themselves or on demand (#63), the deletion of the
//! old ones after each, and the local copies (#64).

mod local;
mod prune;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use std::{env, fmt};

use harvey_backup::{
    BackupFailure, BackupLog, BackupLogEntry, BackupMeta, BackupOutcome as LoggedOutcome,
    BackupTrigger, Destination, DestinationError, DestinationPlatform, EncryptedBackup,
    FolderHealth, FolderKind, FolderProbe, KeyId, ListedBackup, LiveDb, PROBE_LIMIT, WAKE_LIMIT,
    WrittenBackup,
};
use harvey_db::maintenance::read_state;
use harvey_db::{DataDir, LocalDir, MaintenanceStatus};
use jiff::SignedDuration;
use jiff::tz::TimeZone;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use self::prune::JustWritten;
use super::alert::{AlertFacts, Awake, alert};
use super::error::{IN_PROGRESS, NOT_FOUND, folder_refused, snapshot_failure};
use super::restore::{BackupLocator, RestoreFuture};
use super::scheduler::{BackupHistory, BackupScheduler};
use super::service::{BackupService, RESOURCE, blocking, task_failed};
use super::types::{
    BackupAlert, BackupAttempt, BackupFile, BackupFolderInfo, BackupFolderLocation,
    BackupFolderState, BackupOutcome, BackupStatus, LiveDbIntegrity,
};
use crate::dashboard::{BackupSection, DashboardBackupAlert};
use crate::onboarding::BackupSetup;
use crate::settings::{BACKUP_FOLDER, BACKUP_INTERVAL_HOURS, BackupFolder};
use crate::{Actor, CoreError, Ctx, UtcInstant};

const NOT_SET: CoreError = CoreError::Validation {
    field: "folder",
    key: "backup.folder_not_set",
};

/// What a [`BackupRunner`] announces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackupEvent {
    /// [`status`](BackupRunner::status) shows something new: an attempt runs, or the folder or the key changed.
    Changed,
    /// An attempt ended, skipped or not, and [`status`](BackupRunner::status) shows how.
    Finished(BackupOutcome),
}

/// Backs up to the user's folder: when it is due, on quit, and on demand. Cloning it shares the same runner; the app
/// needs one.
///
/// One attempt runs at a time, on its own task: it goes on to its end when the caller is dropped. Every attempt has an
/// entry in the backup log, and is announced to `on_event`. Every call is for
/// [`Source::App`](crate::Source::App) only: anyone else gets `PermissionDenied { resource: "backup" }`. Needs a Tokio
/// runtime with its timer.
///
/// Whenever the data changed, a local copy is kept in `snapshots/` too, whatever happens to the folder, and also when none
/// is set. It is not a backup: alone, it has no log entry, no outcome and no announcement, and a failure is a warning.
///
/// An attempt that wrote a backup then deletes those that the retention settings no longer keep, before it is announced.
/// Whatever comes of that, the outcome stays `ok`.
///
/// Known limit: a write has no timeout, nor has a deletion. If a network volume stops answering in the middle of one,
/// that attempt goes on until macOS gives up on the volume or the app ends. Meanwhile `back_up_now` is a conflict,
/// nothing else runs, and the status says that the folder is unreachable. A second writer beside a blocked one would be worse. The blocked thread
/// does not hold up the end of the process, nor a restore: a commit and an attempt exclude each other only while the
/// attempt reads the live database.
#[derive(Clone)]
pub struct BackupRunner(Arc<Inner>);

struct Inner {
    service: BackupService,
    platform: Arc<dyn DestinationPlatform>,
    local_dir: LocalDir,
    /// With the folder it checks: a check stuck on one folder says nothing about another.
    probe: Mutex<(PathBuf, FolderProbe)>,
    /// The last read of the interval failed, and the warning is logged.
    interval_unreadable: AtomicBool,
    /// Never held across an `await`, as `scheduler`.
    log: Mutex<BackupLog>,
    scheduler: Mutex<BackupScheduler>,
    /// For the alert.
    awake: Mutex<Awake>,
    /// The end of the last run without a folder, whatever came of it: a copy that fails is not tried again every minute.
    last_local_run: Mutex<Option<UtcInstant>>,
    /// One permit, held by the attempt that runs, or that waits for `work`. Always taken before `work`.
    attempt: Arc<Semaphore>,
    /// One permit, held by what makes a copy of the database: an attempt, or a local copy without a folder. Also by a
    /// replacement of the key, which no copy may run beside.
    work: Arc<Semaphore>,
    on_event: Box<dyn Fn(BackupEvent) + Send + Sync>,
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
    /// `on_event` hears of the start and the end of every attempt, skipped ones included, and of the other changes.
    #[must_use]
    pub fn new(
        service: BackupService,
        platform: Arc<dyn DestinationPlatform>,
        local_dir: LocalDir,
        on_event: impl Fn(BackupEvent) + Send + Sync + 'static,
    ) -> Self {
        let now = service.now();
        Self(Arc::new(Inner {
            log: Mutex::new(BackupLog::load(service.data_dir(), now)),
            scheduler: Mutex::new(BackupScheduler::new(now)),
            awake: Mutex::new(Awake::new(now)),
            service,
            platform,
            local_dir,
            probe: Mutex::default(),
            interval_unreadable: AtomicBool::new(false),
            last_local_run: Mutex::default(),
            attempt: Arc::new(Semaphore::new(1)),
            work: Arc::new(Semaphore::new(1)),
            on_event: Box::new(on_event),
        }))
    }

    /// Announces [`BackupEvent::Changed`], after a change made through the [`BackupService`], which announces nothing.
    pub fn announce_change(&self) {
        (self.0.on_event)(BackupEvent::Changed);
    }

    /// Makes the backup that is due now, if any, and returns its outcome. Call it every minute. `None`: nothing is due,
    /// another attempt is running, or no folder is set. Then only a local copy is made, at the same times.
    ///
    /// An interval that cannot be read counts as the default one.
    ///
    /// # Errors
    ///
    /// `Maintenance` during a restore or a migration: nothing is attempted or logged, and the launch backup is still to
    /// come. `Storage` when the folder setting cannot be read.
    pub async fn run_due(&self, ctx: &Ctx) -> Result<Option<BackupOutcome>, CoreError> {
        ctx.actor().require_app(RESOURCE)?;
        let inner = &self.0;
        // First: whatever comes of this check, the Mac is awake.
        inner.awake().check(inner.service.now());
        // Before the scheduler, which decides about the launch once. A database that cannot say is backed up all the
        // same (see `back_up`).
        let _ = inner.state_if_idle(ctx).await?;
        let interval = inner.interval(ctx).await?;
        let folder = inner.folder().await?;
        let history = match &folder {
            Some(_) => history(inner.log().entries()),
            None => inner.local_history(),
        };
        // A copy, until it is sure that no maintenance has started meanwhile.
        let mut scheduler = *inner.scheduler();
        let due = scheduler.due(inner.service.now(), interval, history);
        let Some(trigger) = due else {
            *inner.scheduler() = scheduler;
            return Ok(None);
        };
        let target = match folder {
            Some(folder) => {
                let Some(attempt) = try_acquire(&inner.attempt) else {
                    return Ok(None);
                };
                Some((folder, attempt))
            }
            None => None,
        };
        let Some(work) = try_acquire(&inner.work) else {
            return Ok(None);
        };
        // Again: a restore may have ended since the first look.
        let state = inner.state_if_idle(ctx).await?;
        *inner.scheduler() = scheduler;
        let Some((folder, attempt)) = target else {
            Arc::clone(inner).run_local(ctx, work, state).await;
            return Ok(None);
        };
        let slot = Slot { work, attempt };
        let outcome = self.attempt(ctx, trigger, folder, slot, state).await;
        Ok(Some(outcome))
    }

    /// Makes a backup now, even if nothing changed. An attempt that failed is an outcome, not an error. It waits for a
    /// local copy made without a folder, which the user knows nothing about.
    ///
    /// # Errors
    ///
    /// Nothing was attempted: `Validation { field: "folder", key: "backup.folder_not_set" }`;
    /// `Conflict { key: "backup.in_progress" }`; `Maintenance` during the commit of a restore; `Storage`.
    pub async fn back_up_now(&self, ctx: &Ctx) -> Result<BackupOutcome, CoreError> {
        ctx.actor().require_app(RESOURCE)?;
        let inner = &self.0;
        inner.folder().await?.ok_or(NOT_SET)?;
        let attempt = try_acquire(&inner.attempt).ok_or(IN_PROGRESS)?;
        let work = acquire(&inner.work).await?;
        // Both after the wait, during which the user may have chosen another folder, or restored a backup.
        let folder = inner.folder().await?.ok_or(NOT_SET)?;
        let state = {
            let _reading = inner.service.try_read_live_db()?;
            maintenance(ctx).await
        };
        let slot = Slot { work, attempt };
        Ok(self
            .attempt(ctx, BackupTrigger::Manual, folder, slot, state)
            .await)
    }

    /// The backup of the on-quit hook: waits for what is running and for the commit of a restore, then backs up what
    /// changed since. The caller sets the limit, by dropping the future. `None` when no folder is set: a local copy only.
    ///
    /// # Errors
    ///
    /// `Storage` when the settings cannot be read.
    pub async fn back_up_on_quit(&self, ctx: &Ctx) -> Result<Option<BackupOutcome>, CoreError> {
        ctx.actor().require_app(RESOURCE)?;
        let inner = &self.0;
        let attempt = acquire(&inner.attempt).await?;
        let work = acquire(&inner.work).await?;
        let folder = inner.folder().await?;
        let state = {
            let _reading = inner.service.read_live_db().await;
            maintenance(ctx).await
        };
        let Some(folder) = folder else {
            drop(attempt);
            Arc::clone(inner).run_local(ctx, work, state).await;
            return Ok(None);
        };
        let slot = Slot { work, attempt };
        Ok(Some(
            self.attempt(ctx, BackupTrigger::Quit, folder, slot, state)
                .await,
        ))
    }

    /// Where the folder panel should open for `location`: the current folder if it is there and answers, else the one to
    /// suggest in iCloud Drive, or the home folder. `None`: where macOS decides. For the panel only: never log it, and
    /// never send it to a webview.
    ///
    /// # Errors
    ///
    /// `Storage` when the settings cannot be read.
    pub async fn panel_folder(
        &self,
        actor: Actor,
        location: BackupFolderLocation,
    ) -> Result<Option<PathBuf>, CoreError> {
        actor.require_app(RESOURCE)?;
        let inner = &self.0;
        if let Some(folder) = inner.folder().await? {
            let place = inner.place();
            let current = inner
                .probe_for(&folder)
                .run(move || {
                    let found = place.resolve(&folder).ok()?;
                    let is_there = (found.kind() == FolderKind::ICloudDrive)
                        == (location == BackupFolderLocation::ICloud);
                    (is_there && found.health() == FolderHealth::Ok)
                        .then(|| found.path().to_owned())
                })
                .await
                .flatten();
            if current.is_some() {
                return Ok(current);
            }
        }
        match location {
            BackupFolderLocation::ICloud => {
                let platform = Arc::clone(&inner.platform);
                blocking(move || Ok(Destination::suggested(platform.as_ref()))).await
            }
            BackupFolderLocation::Other => Ok(env::home_dir()),
        }
    }

    /// Makes `folder` the backup folder; the root of iCloud Drive means its subfolder `Harvey Backups`. A refusal keeps
    /// the previous one. It may wait for the user to answer the system's access prompt.
    ///
    /// `true`: it left another folder, where the earlier backups stay. `false` for the first choice, and for the folder
    /// that was already chosen, also under another name. A previous folder that does not answer within 5 s is compared by
    /// its stored path.
    ///
    /// # Errors
    ///
    /// `Validation { field: "folder", key }` with `backup.folder_in_container`, `backup.folder_in_trash` or
    /// `backup.folder_not_writable`; `Storage` when the settings cannot be written.
    pub async fn choose_folder(
        &self,
        actor: Actor,
        folder: impl Into<PathBuf>,
    ) -> Result<bool, CoreError> {
        actor.require_app(RESOURCE)?;
        let inner = Arc::clone(&self.0);
        let folder = folder.into();
        // Its own task: the user chose, whatever happens to the window.
        let task = tokio::spawn(async move {
            let place = inner.place();
            let chosen = blocking(move || {
                let chosen = place.choose(folder).map_err(folder_refused)?;
                Ok(BackupFolder {
                    path: chosen.path().to_owned(),
                    bookmark: chosen.bookmark(),
                })
            })
            .await?;
            // A setting that cannot be read is no reason to refuse the choice that replaces it.
            let moved = match inner.folder().await.ok().flatten() {
                Some(previous) => inner.is_elsewhere(previous, chosen.path.clone()).await,
                None => false,
            };
            inner
                .service
                .settings()
                .device_set(BACKUP_FOLDER, &Some(chosen), inner.service.now())
                .await?;
            (inner.on_event)(BackupEvent::Changed);
            Ok(moved)
        });
        task.await.unwrap_or_else(|_| Err(task_failed()))
    }

    /// Makes a new active key when the key store has none that can be used, as
    /// [`BackupService::replace_missing_key`] says. Like [`back_up_now`](Self::back_up_now), it waits for a local copy, and
    /// not for an attempt.
    ///
    /// # Errors
    ///
    /// Those of [`BackupService::replace_missing_key`]; `Conflict { key: "backup.in_progress" }`; `Maintenance` during the
    /// commit of a restore.
    pub async fn replace_missing_key(&self, actor: Actor) -> Result<(), CoreError> {
        actor.require_app(RESOURCE)?;
        let inner = &self.0;
        let attempt = try_acquire(&inner.attempt).ok_or(IN_PROGRESS)?;
        // Enough to keep the backups out. Not `attempt` too: the status would show a backup while a Keychain prompt is
        // open, and no event would correct it after a refusal.
        let _work = acquire(&inner.work).await?;
        drop(attempt);
        // Not held: a Keychain prompt must not keep a restore waiting.
        drop(inner.service.try_read_live_db()?);
        inner.service.replace_missing_key(actor).await?;
        self.announce_change();
        Ok(())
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

        let platform = Arc::clone(&inner.platform);
        let icloud_available = blocking(move || Ok(platform.icloud_drive().is_some())).await?;

        // Read after the folder, which may take seconds.
        let now = inner.service.now();
        let in_progress = folder.is_some() && inner.attempt.available_permits() == 0;
        let logged = inner.logged(now, generation);
        let next_scheduled_at = folder.is_some().then(|| {
            inner
                .scheduler()
                .next_scheduled_at(now, interval, logged.history)
        });
        let alert = alert(&logged.facts(folder_state, inner.awake().since(now)), now);
        Ok(BackupStatus {
            folder_configured: folder.is_some(),
            folder_state,
            folder: info,
            in_progress,
            last_success_at: logged.history.last_success_at,
            last_attempt: logged.last_attempt,
            next_scheduled_at,
            encrypted: true,
            live_db_integrity: logged.integrity,
            recovery_key_saved_at,
            covered_at: logged.covered_at,
            alert,
            icloud_available,
        })
    }

    /// What the backups have to set up, for the onboarding. Neither the folder nor the key store is looked at.
    ///
    /// # Errors
    ///
    /// `Storage` when the settings cannot be read.
    pub async fn setup(&self, actor: Actor) -> Result<BackupSetup, CoreError> {
        actor.require_app(RESOURCE)?;
        let key_saved = self.0.service.recovery_key_saved_at(actor).await?.is_some();
        Ok(BackupSetup {
            folder_set: self.0.folder().await?.is_some(),
            key_saved,
        })
    }

    /// The backup section of the dashboard: [`status`](Self::status) from the log and the settings alone. The folder is not
    /// looked at, so it never is `folder_unreachable`.
    ///
    /// # Errors
    ///
    /// As [`status`](Self::status).
    pub async fn dashboard_section(&self, ctx: &Ctx) -> Result<BackupSection, CoreError> {
        ctx.actor().require_app(RESOURCE)?;
        let inner = &self.0;
        let setup = self.setup(ctx.actor()).await?;
        let (_, generation) = maintenance(ctx).await?;
        let now = inner.service.now();
        let logged = inner.logged(now, generation);
        let folder_state = if setup.folder_set {
            BackupFolderState::Ok
        } else {
            BackupFolderState::NotSet
        };
        let facts = logged.facts(folder_state, inner.awake().since(now));
        let alert = alert(&facts, now).and_then(|alert| match alert {
            BackupAlert::IntegrityFailed => Some(DashboardBackupAlert::IntegrityFailed),
            BackupAlert::FolderNotSet => Some(DashboardBackupAlert::FolderNotSet),
            BackupAlert::Stale => Some(DashboardBackupAlert::Stale),
            // Not looked at.
            BackupAlert::FolderUnreachable => None,
        });
        Ok(BackupSection {
            alert,
            last_success_at: logged.history.last_success_at,
            last_attempt_failed: facts.last_attempt_failed,
            recovery_key_saved: setup.key_saved,
            encrypted: true,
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
        let listed = inner.ask(folder, |found| found.list()).await?;

        let time_zone = inner.service.clock().time_zone();
        let log = inner.log();
        let mut files: Vec<BackupFile> = listed
            .iter()
            .map(|file| backup_file(file, log.entries(), &time_zone))
            .collect();
        // Stable: two files of the same instant stay in the order of their names.
        files.sort_by_key(|file| std::cmp::Reverse(file.created_at));
        Ok(files)
    }

    /// The file of the listed backup `id`, looked for in the folder as [`list`](Self::list) does.
    async fn find(&self, id: &str) -> Result<PathBuf, CoreError> {
        let name = BackupFile::parse_id(id)?;
        let folder = self.0.folder().await?.ok_or(NOT_FOUND)?;
        let found = self.0.ask(folder, move |found| found.find(&name)).await?;
        found.ok_or(NOT_FOUND)
    }

    async fn attempt(
        &self,
        ctx: &Ctx,
        trigger: BackupTrigger,
        folder: BackupFolder,
        slot: Slot,
        state: MaintenanceState,
    ) -> BackupOutcome {
        let inner = Arc::clone(&self.0);
        tokio::spawn(inner.attempt(ctx.clone(), trigger, folder, slot, state))
            .await
            .unwrap_or(LoggedOutcome::Failed(BackupFailure::Unexpected))
            .into()
    }
}

impl BackupLocator for BackupRunner {
    fn locate<'a>(&'a self, id: &'a str) -> RestoreFuture<'a, PathBuf> {
        Box::pin(self.find(id))
    }
}

/// What an attempt holds until its end. Dropped in this order: the next attempt finds `work` free.
struct Slot {
    #[expect(dead_code, reason = "held")]
    work: OwnedSemaphorePermit,
    #[expect(dead_code, reason = "held")]
    attempt: OwnedSemaphorePermit,
}

fn try_acquire(semaphore: &Arc<Semaphore>) -> Option<OwnedSemaphorePermit> {
    Arc::clone(semaphore).try_acquire_owned().ok()
}

async fn acquire(semaphore: &Arc<Semaphore>) -> Result<OwnedSemaphorePermit, CoreError> {
    let permit = Arc::clone(semaphore).acquire_owned().await;
    permit.map_err(|_| task_failed()) // Never closed.
}

/// The database now, or as a copy recorded it: nothing changed when both are the same. A copy whose generation is unknown
/// has none.
#[derive(PartialEq, Eq)]
struct Current {
    generation: i64,
    last_change_log_id: Option<i64>,
    key_id: KeyId,
}

/// What an attempt found out, for its log entry.
#[derive(Default)]
struct Facts {
    last_change_log_id: Option<i64>,
    generation: Option<i64>,
    live_db: Option<LiveDb>,
}

impl Facts {
    /// What a snapshot, or its failure, says about the live database.
    fn note(&mut self, snapshot: &Result<Arc<EncryptedBackup>, BackupFailure>) {
        match snapshot {
            Ok(backup) => {
                self.live_db = Some(backup.live_db());
                self.last_change_log_id = backup.manifest().last_change_log_id;
            }
            Err(BackupFailure::IntegrityFailed) => self.live_db = Some(LiveDb::Failed),
            Err(_) => {}
        }
    }
}

impl Inner {
    /// One attempt, from its log entry to its announcement.
    async fn attempt(
        self: Arc<Self>,
        ctx: Ctx,
        trigger: BackupTrigger,
        folder: BackupFolder,
        slot: Slot,
        state: MaintenanceState,
    ) -> LoggedOutcome {
        let started = Instant::now();
        let open = self.log().start(trigger, self.service.now());
        (self.on_event)(BackupEvent::Changed);
        // A task again: a panic must not leave the entry open.
        let work = tokio::spawn({
            let inner = Arc::clone(&self);
            let ctx = ctx.clone();
            async move {
                let mut facts = Facts::default();
                let result = inner
                    .back_up(&ctx, trigger, folder, state, &mut facts)
                    .await;
                (result, facts)
            }
        });
        let (result, facts) = work
            .await
            .unwrap_or_else(|_| (Err(BackupFailure::Unexpected), Facts::default()));
        let (outcome, just_written) = match result {
            Ok(Some(new)) => (LoggedOutcome::Ok, Some(new)),
            Ok(None) => (LoggedOutcome::SkippedNoChange, None),
            Err(failure) => (LoggedOutcome::Failed(failure), None),
        };
        self.log()
            .complete(open, outcome, self.service.now(), |entry| {
                entry.file = just_written.as_ref().map(|new| new.file.clone());
                entry.last_change_log_id = facts.last_change_log_id;
                entry.generation = facts.generation;
                entry.live_db = facts.live_db;
            });
        tracing::info!(?trigger, %outcome, duration = ?started.elapsed(), "backup attempt finished");
        if let Some(new) = just_written {
            Arc::clone(&self).prune_and_report(ctx, new).await;
        }
        // First, so that a screen that refreshes on the announcement does not see it running.
        drop(slot);
        (self.on_event)(BackupEvent::Finished(outcome.into()));
        outcome
    }

    /// Only the logs say how it went: the backup itself is good.
    async fn prune_and_report(self: Arc<Self>, ctx: Ctx, new: JustWritten) {
        // A task again: a panic must not change the outcome.
        let pruning = tokio::spawn(async move { self.prune(&ctx, new).await });
        match pruning.await {
            Ok(Ok(done)) if done.left > 0 => tracing::warn!(
                deleted = done.deleted,
                left = done.left,
                "some old backups not deleted"
            ),
            Ok(Ok(done)) => tracing::info!(deleted = done.deleted, "old backups pruned"),
            Ok(Err(reason)) => tracing::warn!(%reason, "old backups not pruned"),
            Err(_) => tracing::warn!("old backups not pruned: the task failed"),
        }
    }

    /// `None`: nothing changed since the last backup, which is still there.
    ///
    /// The local copy comes first, and does not wait for the folder, which may take long to answer or never do.
    async fn back_up(
        self: &Arc<Self>,
        ctx: &Ctx,
        trigger: BackupTrigger,
        folder: BackupFolder,
        state: MaintenanceState,
        facts: &mut Facts,
    ) -> Result<Option<JustWritten>, BackupFailure> {
        // Read before the snapshot: a restore in between must look like a change to the next attempt. None is held up
        // meanwhile: the folder may take long to answer, and its write may never end.
        facts.generation = usable_generation(state)?;
        // A quit has no time to wait for a disk that sleeps.
        let limit = match trigger {
            BackupTrigger::Quit => PROBE_LIMIT,
            BackupTrigger::Launch | BackupTrigger::Interval | BackupTrigger::Manual => WAKE_LIMIT,
        };
        let current = self.current(ctx, facts.generation).await;
        let opening = self.open_folder(&folder, limit);
        let (opened, copied) = if self.is_local_copy_current(current.as_ref()).await {
            // No snapshot for a folder that does not answer.
            (opening.await, None)
        } else {
            // To the end of both, whatever becomes of the other.
            let copying = self.snapshot_and_keep(ctx, facts.generation);
            let (opened, copied) = tokio::join!(opening, copying);
            facts.note(&copied);
            (opened, Some(copied))
        };
        let (destination, files) = opened?;
        if trigger != BackupTrigger::Manual
            && let Some(current) = current
            && self.is_in_folder(&current, &files)
        {
            facts.last_change_log_id = current.last_change_log_id;
            return Ok(None);
        }

        let made = if let Some(copied) = copied {
            copied
        } else {
            let made = self.snapshot(ctx).await;
            facts.note(&made);
            made
        };
        let backup = made?;
        let live_db = backup.live_db();
        let time_zone = self.service.clock().time_zone();
        let written = tokio::task::spawn_blocking({
            let destination = destination.clone();
            move || destination.write(&backup, &time_zone)
        })
        .await;
        Ok(Some(JustWritten {
            folder,
            destination,
            file: written.map_err(|_| BackupFailure::Unexpected)??,
            live_db,
            limit,
        }))
    }

    /// An encrypted snapshot of the live database. A restore's commit waits for its first part only.
    async fn snapshot(&self, ctx: &Ctx) -> Result<Arc<EncryptedBackup>, BackupFailure> {
        let made = self.service.snapshot_encrypted(ctx.actor(), ctx.db()).await;
        made.map(Arc::new).map_err(snapshot_failure)
    }

    /// What `question` finds in the folder, for a screen that waits: no answer within 5 s is an unreachable folder.
    async fn ask<T: Send + 'static>(
        &self,
        folder: BackupFolder,
        question: impl FnOnce(Destination) -> Result<T, DestinationError> + Send + 'static,
    ) -> Result<T, CoreError> {
        let place = self.place();
        self.probe_for(&folder)
            .run(move || question(place.resolve(&folder)?))
            .await
            .unwrap_or(Err(DestinationError::FolderUnreachable))
            .map_err(folder_refused)
    }

    /// The folder and its backups. A new bookmark is stored when the folder has moved.
    async fn open_folder(
        &self,
        folder: &BackupFolder,
        limit: Duration,
    ) -> Result<(Destination, Vec<ListedBackup>), BackupFailure> {
        let place = self.place();
        let (destination, files, moved) = self
            .probe_for(folder)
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
        let (old, new) = (Some(old.clone()), Some(new));
        self.service
            .settings()
            .device_replace(BACKUP_FOLDER, &old, &new, self.service.now())
            .await
    }

    /// `None`: the database, its `generation` or the settings cannot say, which counts as a change.
    async fn current(&self, ctx: &Ctx, generation: Option<i64>) -> Option<Current> {
        let generation = generation?;
        let last_change = ctx
            .read(|conn| {
                Box::pin(async move {
                    Ok(sqlx::query_scalar("SELECT max(id) FROM change_log")
                        .fetch_one(conn)
                        .await?)
                })
            })
            .await;
        Some(Current {
            generation,
            last_change_log_id: last_change.ok()?,
            key_id: self.service.active_key_id().await.ok()??,
        })
    }

    /// Whether the last good backup has everything that `current` has, and is still among `files`.
    fn is_in_folder(&self, current: &Current, files: &[ListedBackup]) -> bool {
        let log = self.log();
        let last_good = log.entries().iter().rev().find(|entry| is_success(entry));
        let copied = last_good.and_then(|last| Some((last, last.unpruned_file()?)));
        copied.is_some_and(|(last, written)| {
            let state = last.generation.map(|generation| Current {
                generation,
                last_change_log_id: last.last_change_log_id,
                key_id: written.key_id.clone(),
            });
            state.as_ref() == Some(current) && files.iter().any(|file| is_file(written, file))
        })
    }

    /// What runs on the database and its generation, when backups may start.
    async fn state_if_idle(&self, ctx: &Ctx) -> Result<MaintenanceState, CoreError> {
        let _reading = self.service.try_read_live_db()?;
        let state = maintenance(ctx).await;
        if let Ok((MaintenanceStatus::Held(_), _)) = state {
            return Err(CoreError::Maintenance);
        }
        Ok(state)
    }

    /// Whether `chosen` is another folder than `previous`, wherever that one is now.
    async fn is_elsewhere(&self, previous: BackupFolder, chosen: PathBuf) -> bool {
        let place = self.place();
        let by_stored_path = previous.path != chosen;
        self.probe_for(&previous)
            .run(move || Some(!place.resolve(&previous).ok()?.is_at(&chosen)))
            .await
            .flatten()
            .unwrap_or(by_stored_path)
    }

    async fn look_at(&self, folder: &BackupFolder) -> (BackupFolderState, BackupFolderInfo) {
        let place = self.place();
        let answer = self
            .probe_for(folder)
            .run({
                let folder = folder.clone();
                move || match place.resolve(&folder) {
                    Ok(found) => (
                        found.health().into(),
                        folder_info(found.path(), found.kind()),
                    ),
                    Err(_) => {
                        let kind = place.platform.folder_kind(&folder.path);
                        (
                            BackupFolderState::Unreachable,
                            folder_info(&folder.path, kind),
                        )
                    }
                }
            })
            .await;
        // Only a network volume never answers.
        answer.unwrap_or_else(|| {
            (
                BackupFolderState::Unreachable,
                folder_info(&folder.path, FolderKind::External),
            )
        })
    }

    fn logged(&self, now: UtcInstant, generation: i64) -> Logged {
        let log = self.log();
        let entries = log.entries();
        let last_attempt = entries.iter().rev().find_map(|entry| {
            Some(BackupAttempt {
                at: entry.ended_at(),
                outcome: entry.outcome?.into(),
            })
        });
        Logged {
            history: history(entries),
            last_attempt,
            integrity: live_db_integrity(entries, generation),
            covered_at: covered_at(entries, now),
        }
    }

    async fn folder(&self) -> Result<Option<BackupFolder>, CoreError> {
        self.service
            .settings()
            .device_get(BACKUP_FOLDER, self.service.now())
            .await
    }

    async fn interval(&self, ctx: &Ctx) -> Result<SignedDuration, CoreError> {
        let read = self
            .service
            .settings()
            .get(ctx, BACKUP_INTERVAL_HOURS)
            .await;
        let hours = match read {
            Ok(hours) => {
                self.interval_unreadable.store(false, Ordering::Relaxed);
                hours
            }
            // A damaged database is `Internal` (`From<DbError>`), and it is when a backup matters most.
            Err(e @ (CoreError::Storage | CoreError::Internal)) => {
                if !self.interval_unreadable.swap(true, Ordering::Relaxed) {
                    tracing::warn!(error = %e, "backup interval unreadable; using default");
                }
                BACKUP_INTERVAL_HOURS.default_value()
            }
            Err(e) => return Err(e),
        };
        Ok(SignedDuration::from_hours(hours.into()))
    }

    fn place(&self) -> Place {
        Place {
            data_dir: self.service.data_dir().clone(),
            local_dir: self.local_dir.clone(),
            platform: Arc::clone(&self.platform),
        }
    }

    /// The probe of `folder`: a new one when the last question was about another folder.
    fn probe_for(&self, folder: &BackupFolder) -> FolderProbe {
        let mut current = self.probe.lock().unwrap_or_else(PoisonError::into_inner);
        if current.0 != folder.path {
            *current = (folder.path.clone(), FolderProbe::new());
        }
        current.1.clone()
    }

    fn log(&self) -> MutexGuard<'_, BackupLog> {
        self.log.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn scheduler(&self) -> MutexGuard<'_, BackupScheduler> {
        self.scheduler
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn awake(&self) -> MutexGuard<'_, Awake> {
        self.awake.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// What it takes to find the folder, for a thread that may block.
struct Place {
    data_dir: DataDir,
    local_dir: LocalDir,
    platform: Arc<dyn DestinationPlatform>,
}

impl Place {
    fn choose(self, folder: PathBuf) -> Result<Destination, DestinationError> {
        Destination::choose(folder, &self.data_dir, &self.local_dir, self.platform)
    }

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

/// What runs on the database, and its generation. An error: the database cannot say.
type MaintenanceState = Result<(MaintenanceStatus, i64), CoreError>;

/// Before an attempt, read it under the guard of [`BackupService::read_live_db`]: a commit is then not halfway.
async fn maintenance(ctx: &Ctx) -> MaintenanceState {
    ctx.read(|conn| {
        Box::pin(async move {
            let (status, generation) = read_state(conn).await?;
            Ok((status, generation.0))
        })
    })
    .await
}

/// The generation to record with a copy; `None` when the database cannot say. It is copied all the same, if it can be.
fn usable_generation(state: MaintenanceState) -> Result<Option<i64>, BackupFailure> {
    match state {
        Ok((MaintenanceStatus::Idle, generation)) => Ok(Some(generation)),
        Ok((MaintenanceStatus::Held(_), _)) => Err(BackupFailure::SnapshotFailed),
        Err(e) => {
            tracing::warn!(error = %e, "backup: database generation unknown");
            Ok(None)
        }
    }
}

/// What the backup log says.
struct Logged {
    history: BackupHistory,
    last_attempt: Option<BackupAttempt>,
    integrity: LiveDbIntegrity,
    covered_at: Option<UtcInstant>,
}

impl Logged {
    fn facts(&self, folder: BackupFolderState, awake_since: UtcInstant) -> AlertFacts {
        AlertFacts {
            integrity: self.integrity,
            folder,
            covered_at: self.covered_at,
            last_attempt_failed: self
                .last_attempt
                .is_some_and(|last| matches!(last.outcome, BackupOutcome::Failed { .. })),
            awake_since,
        }
    }
}

/// A backup that was pruned since still counts: it was made, and that is what says when the next one is due.
fn history(entries: &[BackupLogEntry]) -> BackupHistory {
    let last_success = entries.iter().rev().find(|entry| is_success(entry));
    BackupHistory {
        last_attempt_at: entries.last().map(BackupLogEntry::ended_at),
        last_success_at: last_success.map(BackupLogEntry::ended_at),
    }
}

/// When the data was last known to be in a backup. An attempt that ended in the future, before the clock was set back,
/// says nothing about its age.
fn covered_at(entries: &[BackupLogEntry], now: UtcInstant) -> Option<UtcInstant> {
    let covers = |entry: &&BackupLogEntry| {
        is_success(entry) || entry.outcome == Some(LoggedOutcome::SkippedNoChange)
    };
    let ends = entries.iter().rev().filter(covers);
    ends.map(BackupLogEntry::ended_at).find(|at| *at <= now)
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

fn folder_info(folder: &Path, kind: FolderKind) -> BackupFolderInfo {
    let name = folder.file_name().unwrap_or(folder.as_os_str());
    BackupFolderInfo {
        name: name.to_string_lossy().into_owned(),
        kind: kind.into(),
    }
}

/// `file`, with what the log knows about it. The screens and the retention both read this, so what is shown as verified
/// is exactly what may be deleted.
fn backup_meta(
    file: &ListedBackup,
    entries: &[BackupLogEntry],
    time_zone: &TimeZone,
) -> BackupMeta {
    let found = entries.iter().rev().find_map(|entry| {
        let logged = entry.unpruned_file()?;
        (logged.name == file.name).then_some((entry, logged))
    });
    let logged = found.map(|(_, logged)| logged);
    BackupMeta {
        name: file.name.clone(),
        created_at: logged.map_or_else(
            || file.name.created_at(time_zone),
            |logged| logged.created_at,
        ),
        verified: logged.is_some_and(|logged| logged.verified && is_file(logged, file)),
        doubtful: found.is_some_and(|(entry, _)| entry.live_db == Some(LiveDb::Failed)),
    }
}

/// `file`, as a screen shows it.
fn backup_file(
    file: &ListedBackup,
    entries: &[BackupLogEntry],
    time_zone: &TimeZone,
) -> BackupFile {
    let meta = backup_meta(file, entries, time_zone);
    BackupFile {
        id: meta.name.file_name(),
        created_at: meta.created_at,
        size: file.size,
        verified: meta.verified,
        download: file.download.into(),
    }
}
