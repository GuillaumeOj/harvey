//! The restore engine (FR-136, FR-137, #65): replaces the content of the live database with a backup, while `harvey-mcp`
//! and the widget may have it open.
//!
//! Two steps, over one [`RestoreService`]:
//! - [`prepare`](RestoreService::prepare) decrypts, checks and migrates a private copy, and shows what it holds;
//! - [`commit`](RestoreService::commit) makes a safety copy, then puts the prepared copy in place of the live content,
//!   under the maintenance lock. The numbering counters never go down.
//!
//! The rest of Harvey plugs in through [`RestoreHook`] and [`RestoreImpactProvider`]; the app gives its own part as a
//! [`RestoreHost`]. See `docs/database.md` § Restore.
//!
//! No path, key, file name or row value is in an error, a `Debug` or a log (NFR-02).

mod commit;
mod hooks;
mod prepare;
mod retention;
mod source;
mod types;

use std::fmt;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use harvey_backup::{PreparedCopy, StopFlag, StopOnDrop};
use harvey_db::time::SignedDuration;
use harvey_db::{DbConfig, LATEST_SCHEMA_VERSION, OpenRole};
use tokio::sync::{Notify, watch};

pub use self::commit::AFTER_RESTORE_LIMIT;
pub use self::hooks::{Paused, RestoreHook, RestoreHost, RestoreImpactProvider, RestoreRegistry};
pub use self::retention::KeepRetention;
#[cfg(feature = "test-util")]
pub use self::source::FakeCloudDownload;
pub use self::source::{AlwaysLocal, BackupLocator, CloudDownload};
pub use self::types::{
    RecordCount, RestorePhase, RestorePreview, RestoreProgress, RestoreSource, RestoreWarning,
    RestoreWarningItem, RestoreWarningKind,
};
use super::BackupService;
use super::service::{RESOURCE, blocking, task_failed};
use crate::{Actor, Clock, CoreError, Id, UtcInstant};

/// The boxed future of the restore traits.
pub type RestoreFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, CoreError>> + Send + 'a>>;

/// How long a prepared copy is kept.
const LIFETIME: SignedDuration = SignedDuration::from_mins(30);
/// How often its age is looked at. Not one long sleep: the timers stop while the Mac sleeps, the clock does not.
const EXPIRY_CHECK: Duration = Duration::from_secs(30);

const IN_PROGRESS: CoreError = CoreError::Conflict {
    key: "backup.restore_in_progress",
};
const CANCELLED: CoreError = CoreError::Conflict {
    key: "backup.restore_cancelled",
};
const EXPIRED: CoreError = CoreError::Conflict {
    key: "backup.restore_expired",
};

/// What a [`RestoreService`] is made of.
pub struct RestoreParts {
    /// The live database. Its `role` is not used: a restore never creates nor migrates it.
    pub config: DbConfig,
    /// The app's only one.
    pub backup: BackupService,
    /// For the expiry, the name of the safety copy and the maintenance row.
    pub clock: Arc<dyn Clock>,
    /// The running app.
    pub host: Arc<dyn RestoreHost>,
    /// The backup folder.
    pub locator: Arc<dyn BackupLocator>,
    /// iCloud.
    pub cloud: Arc<dyn CloudDownload>,
    /// The hooks and impact providers.
    pub registry: RestoreRegistry,
}

impl fmt::Debug for RestoreParts {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RestoreParts")
            .field("registry", &self.registry)
            .finish_non_exhaustive()
    }
}

/// How long a quit waits for a cancelled prepare to delete its plaintext. It takes milliseconds, unless a Keychain prompt
/// is open (there is no plaintext yet) or the disk does not answer. Past that, the next start deletes what is left.
const PREPARE_LIMIT: Duration = Duration::from_secs(2);

/// Restores a backup. Cloning it shares the same service.
///
/// One thing at a time: an open panel, a prepare or a commit refuses the others with
/// `Conflict { key: "backup.restore_in_progress" }`. Anyone but [`Source::App`](crate::Source::App) gets
/// `PermissionDenied { resource: "backup" }`. Needs a Tokio runtime.
#[derive(Clone)]
pub struct RestoreService(Arc<Inner>);

struct Inner {
    parts: RestoreParts,
    state: Mutex<State>,
    /// Each receiver is a running commit.
    committing: watch::Sender<()>,
    /// Each receiver is a running prepare, or the task that has its plaintext in hand, which a cancel leaves behind for a
    /// moment.
    preparing: watch::Sender<()>,
}

#[derive(Default)]
struct State {
    running: Option<Running>,
    /// The last picked file, under its token.
    picked: Option<(Id, PathBuf)>,
    prepared: Option<Prepared>,
    /// The process is ending: no new pick or prepare. The other quit hooks still run, and the process would then end before
    /// the plaintext is deleted. A commit has nothing to use.
    closed: bool,
}

enum Running {
    Pick,
    Prepare(Arc<Cancel>),
    /// `forget`: the user cancelled meanwhile, so a failure does not keep the prepared copy.
    Commit {
        forget: bool,
    },
}

/// Stops a prepare: the waiting side at once, the threads at their next look.
#[derive(Default)]
struct Cancel {
    stop: StopFlag,
    now: Notify,
}

struct Prepared {
    id: Id,
    expires_at: UtcInstant,
    copy: PreparedCopy,
}

/// Counters only.
impl fmt::Debug for RestoreService {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let state = self.0.state();
        f.debug_struct("RestoreService")
            .field("registry", &self.0.parts.registry)
            .field("running", &state.running.is_some())
            .field("prepared", &state.prepared.is_some())
            .finish()
    }
}

/// Held while the open panel is shown ([`RestoreService::begin_pick`]).
pub struct PickSlot(Run);

impl fmt::Debug for PickSlot {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PickSlot").finish_non_exhaustive()
    }
}

impl PickSlot {
    /// Keeps the picked file and returns the token of [`RestoreSource::Picked`], valid until the next pick or the end of
    /// the process.
    #[must_use]
    pub fn picked(self, path: PathBuf) -> String {
        let id = Id::new();
        self.0.0.state().picked = Some((id, path));
        id.to_string()
    }
}

/// The one thing that runs; it ends when this is dropped.
struct Run(Arc<Inner>);

impl Drop for Run {
    fn drop(&mut self) {
        self.0.state().running = None;
    }
}

impl RestoreService {
    /// Nothing is read or written until the first call.
    #[must_use]
    pub fn new(mut parts: RestoreParts) -> Self {
        // Never creates a database that disappeared, never migrates.
        parts.config.role = OpenRole::Client {
            expected_version: LATEST_SCHEMA_VERSION,
        };
        Self(Arc::new(Inner {
            parts,
            state: Mutex::default(),
            committing: watch::Sender::new(()),
            preparing: watch::Sender::new(()),
        }))
    }

    /// Call it before the open panel, and keep the result while the panel is open.
    ///
    /// # Errors
    ///
    /// `Conflict { key: "backup.restore_in_progress" }`; `PermissionDenied`.
    pub fn begin_pick(&self, actor: Actor) -> Result<PickSlot, CoreError> {
        actor.require_app(RESOURCE)?;
        Ok(PickSlot(self.0.start(Running::Pick)?))
    }

    /// Decrypts `source` into a private copy, checks it, migrates it when its schema is older, and keeps it for 30
    /// minutes. The one prepared before is deleted first. `progress` runs on any thread and must not block.
    ///
    /// Dropping the future stops the work and deletes the copy.
    ///
    /// # Errors
    ///
    /// - `NotFound { entity: "backup" }`: unknown id or token, or the file is gone;
    /// - `Validation { field: "folder", key: "backup.folder_unreachable" }`: the backup folder of a listed one;
    /// - `PermissionDenied { resource: "backup_key" }`, or `Validation { field: "backup" }` with
    ///   `backup.wrong_key_or_damaged`: ask for the recovery key, import it, prepare again;
    /// - `Validation { field: "backup", key: "backup.damaged" }`;
    /// - `SchemaMismatch`: the backup comes from a newer Harvey;
    /// - `Conflict`: `backup.restore_in_progress`, or `backup.restore_cancelled` after a [`cancel`](Self::cancel);
    /// - `Maintenance`, `Storage`, or the error of an impact provider.
    pub async fn prepare(
        &self,
        actor: Actor,
        source: RestoreSource,
        progress: impl Fn(RestoreProgress) + Send + Sync + 'static,
    ) -> Result<RestorePreview, CoreError> {
        actor.require_app(RESOURCE)?;
        let cancel = Arc::new(Cancel::default());
        let _run = self.0.start(Running::Prepare(Arc::clone(&cancel)))?;
        // Dropped after everything below that holds a copy.
        let _preparing = self.0.preparing.subscribe();
        // The threads must stop too when the caller goes away.
        let _stop = StopOnDrop(cancel.stop.clone());
        let old = self.0.state().prepared.take();
        discard(old).await;

        let id = Id::new();
        let result = tokio::select! {
            biased;
            () = cancel.now.notified() => Err(CANCELLED),
            result = prepare::run(&self.0, actor, source, id, &cancel.stop, Arc::new(progress)) => result,
        };
        // A stopped thread fails with an error of its own, which can come before the cancel is seen.
        let result = result.map_err(|e| {
            if cancel.stop.is_stopped() {
                CANCELLED
            } else {
                e
            }
        });
        let (copy, preview) = result.inspect_err(|error| {
            tracing::warn!(%error, "restore not prepared");
        })?;
        let prepared = Prepared {
            id,
            expires_at: preview.expires_at,
            copy,
        };
        let refused = {
            let mut state = self.0.state();
            // Cancelled since the last look.
            if cancel.stop.is_stopped() {
                Some(prepared)
            } else {
                state.prepared = Some(prepared);
                None
            }
        };
        if refused.is_some() {
            discard(refused).await;
            return Err(CANCELLED);
        }
        tokio::spawn(expire(Arc::downgrade(&self.0), id));
        tracing::info!(migrated = preview.will_migrate, "restore prepared");
        Ok(preview)
    }

    /// Replaces the content of the live database with the prepared copy `prepared_id`. It runs on its own task, to its
    /// end, even when the caller goes away. A failure leaves the live database unchanged and, until it expires, keeps the
    /// prepared copy for another try. The safety copy is in `snapshots/`; a failed try can leave one too.
    ///
    /// It returns before the [`after_restore`](RestoreHook::after_restore) hooks end.
    ///
    /// # Errors
    ///
    /// - `Conflict`: `backup.restore_expired` (unknown, replaced or expired id: prepare again),
    ///   `backup.restore_in_progress`, `backup.in_progress` (a backup is still copying the live database after 10 s: try
    ///   again), or the refusal of [`RestoreHost::pause`];
    /// - `PermissionDenied { resource: "backup_key" }`: the safety copy needs the key;
    /// - `Validation { field: "backup", key: "backup.safety_copy_failed" }`;
    /// - `Maintenance`, `Storage`, or the error of a hook.
    pub async fn commit(&self, actor: Actor, prepared_id: &str) -> Result<(), CoreError> {
        actor.require_app(RESOURCE)?;
        // Before the start, and dropped after `run`: a quit misses no commit, and the next one can start once it is over.
        let committing = self.0.committing.subscribe();
        let run = self.0.start(Running::Commit { forget: false })?;
        let now = self.0.parts.clock.now();
        let (prepared, expired) = {
            // One lock: a cancel must not miss a copy that is out for a moment and then put back.
            let mut state = self.0.state();
            match state.prepared.take() {
                Some(p) if p.expires_at <= now => (None, Some(p)),
                Some(p) if p.id.to_string() == prepared_id => (Some(p), None),
                other => {
                    state.prepared = other;
                    (None, None)
                }
            }
        };
        discard(expired).await;
        let prepared = prepared.ok_or(EXPIRED)?;

        let inner = Arc::clone(&self.0);
        let task = tokio::spawn(async move {
            // Until the end: the next prepare or commit waits for this one, and so does a quit.
            let _committing = committing;
            let _run = run;
            let result = commit::run(&inner.parts, actor, &prepared.copy).await;
            let done = if result.is_ok() {
                Some(prepared)
            } else {
                inner.keep(prepared)
            };
            discard(done).await;
            result
        });
        task.await.unwrap_or_else(|_| Err(task_failed()))
    }

    /// Stops a running prepare and deletes the prepared copy. Nothing to cancel is fine. It never stops a commit.
    ///
    /// # Errors
    ///
    /// `PermissionDenied`.
    pub async fn cancel(&self, actor: Actor) -> Result<(), CoreError> {
        actor.require_app(RESOURCE)?;
        discard(self.0.stop_and_take()).await;
        Ok(())
    }

    /// [`cancel`](Self::cancel) on this thread, for an end of the process that cannot wait: the quit hooks did not run.
    /// The plaintext of a prepare still running is left to the next start. Nothing can be prepared after it.
    ///
    /// # Errors
    ///
    /// `PermissionDenied`.
    pub fn cancel_now(&self, actor: Actor) -> Result<(), CoreError> {
        actor.require_app(RESOURCE)?;
        // The drop deletes the copy.
        drop(self.0.close());
        Ok(())
    }

    /// Returns once no commit runs. A quit uses [`shut_down`](Self::shut_down).
    pub async fn wait_for_commit(&self) {
        self.0.committing.closed().await;
    }

    /// Returns once no prepare runs and the plaintext of a cancelled one is deleted. [`cancel`](Self::cancel) does not
    /// wait for that: a quit does, or the process would end before the threads delete it.
    pub async fn wait_for_prepare(&self) {
        self.0.preparing.closed().await;
    }

    /// For a quit: stops a running prepare, deletes what is prepared or being prepared, since it is not encrypted, then
    /// waits for a running commit. The caller sets the limit: a commit killed after that is a crash, which the next start
    /// recovers from. From the call on, a pick or a prepare is refused as if another ran
    /// (`backup.restore_in_progress`).
    pub async fn shut_down(&self, actor: Actor) {
        match actor.require_app(RESOURCE) {
            Ok(()) => discard(self.0.close()).await,
            Err(error) => tracing::warn!(%error, "restore not cancelled"),
        }
        let deleted = tokio::time::timeout(PREPARE_LIMIT, self.wait_for_prepare());
        if deleted.await.is_err() {
            tracing::warn!("a cancelled prepare is still running at the quit");
        }
        self.wait_for_commit().await;
    }
}

impl Inner {
    /// Never held across an `await`.
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn start(self: &Arc<Self>, what: Running) -> Result<Run, CoreError> {
        let mut state = self.state();
        let refused = state.closed && !matches!(what, Running::Commit { .. });
        if refused || state.running.is_some() {
            return Err(IN_PROGRESS);
        }
        state.running = Some(what);
        Ok(Run(Arc::clone(self)))
    }

    /// [`stop_and_take`](Self::stop_and_take), and nothing can be picked or prepared any more.
    fn close(&self) -> Option<Prepared> {
        self.state().closed = true;
        self.stop_and_take()
    }

    /// Stops a running prepare, marks a running commit as cancelled, and returns the prepared copy to delete.
    fn stop_and_take(&self) -> Option<Prepared> {
        let mut state = self.state();
        match &mut state.running {
            Some(Running::Prepare(cancel)) => {
                cancel.stop.stop();
                cancel.now.notify_one();
            }
            Some(Running::Commit { forget }) => *forget = true,
            Some(Running::Pick) | None => {}
        }
        state.prepared.take()
    }

    /// Puts the copy of a failed commit back, unless the user cancelled meanwhile: then it is returned.
    fn keep(&self, prepared: Prepared) -> Option<Prepared> {
        let mut state = self.state();
        if matches!(state.running, Some(Running::Commit { forget: true })) {
            return Some(prepared);
        }
        state.prepared.replace(prepared)
    }
}

/// Deletes the prepared copy `id` when it expires. It ends with the copy, or with the service.
async fn expire(inner: Weak<Inner>, id: Id) {
    loop {
        tokio::time::sleep(EXPIRY_CHECK).await;
        let Some(inner) = inner.upgrade() else {
            return;
        };
        let expired = {
            let mut state = inner.state();
            match &state.prepared {
                Some(p) if p.id == id => {
                    if p.expires_at > inner.parts.clock.now() {
                        continue;
                    }
                    state.prepared.take()
                }
                // A commit has it, and may give it back.
                None if matches!(state.running, Some(Running::Commit { .. })) => continue,
                _ => return,
            }
        };
        tracing::info!("prepared restore expired");
        return discard(expired).await;
    }
}

/// Deletes a prepared copy off the async threads. A failure is logged: the next start deletes the rest.
async fn discard(prepared: Option<Prepared>) {
    let Some(Prepared { copy, .. }) = prepared else {
        return;
    };
    if let Err(error) = blocking(move || Ok(copy.delete()?)).await {
        tracing::warn!(%error, "prepared restore not deleted");
    }
}
