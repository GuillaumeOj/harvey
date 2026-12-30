//! The export of all the data, app side (#67): pick a destination, warn when iCloud syncs it, write to disk.
//!
//! The content of an export is `harvey_core::backup::export`'s job. [`Exporter`] is the flow, over three traits: the
//! panels ([`DestinationPicker`]), the iCloud probe ([`CloudProbe`]) and the Finder ([`Revealer`]). `macos.rs` has the
//! real ones; `fake.rs` has the fakes and documents their environment variables.
//!
//! A path never leaves this module: not in a result, an error, an event or a log line.

mod destination;
// Tests use it too.
#[cfg(any(test, not(target_os = "macos"), feature = "fake-platform"))]
mod fake;
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod macos;
mod picker;
mod target;

use std::fmt;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use harvey_core::backup::export::{ExportFormat, ExportService, ExportTarget};
use harvey_core::{Clock, CoreError, Ctx};
use serde::Serialize;
use tauri::{AppHandle, Runtime};
use tokio::sync::OwnedMutexGuard;

pub use self::destination::{CloudProbe, SyncReason};
use self::picker::Destination;
pub use self::picker::{DestinationPicker, PanelRequest, PickFuture, Revealer};
use self::target::{DiskTarget, SharedTarget};
use crate::app_db::AppDb;
use crate::error::AppError;
use crate::events::ExportProgress;

const IN_PROGRESS: CoreError = CoreError::Conflict {
    key: "export.in_progress",
};

/// The shortest time between two progress events.
const PROGRESS_PERIOD: Duration = Duration::from_millis(100);

/// How `export_all` ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ExportOutcome {
    /// The user closed the panel.
    Cancelled,
    /// iCloud syncs the destination: nothing is written until `export_all` is called with `confirm`.
    NeedsConfirmation { reason: SyncReason },
    /// The export is complete on disk.
    Done { tables: u32, rows: u32 },
}

/// What one export needs from the running app.
#[derive(Debug)]
pub struct Session<'a> {
    pub db: &'a AppDb,
    pub app_version: &'a str,
}

/// The export flow and its memory, as Tauri managed state. Nothing here outlives the process.
pub struct Exporter {
    picker: Arc<dyn DestinationPicker>,
    probe: Arc<dyn CloudProbe>,
    revealer: Arc<dyn Revealer>,
    /// Held while a panel is open or an export runs, and by [`Exporter::hold`].
    busy: Arc<tokio::sync::Mutex<()>>,
    memory: Mutex<Memory>,
}

#[derive(Default)]
struct Memory {
    /// The destination waiting for a confirmation.
    pending: Option<Destination>,
    /// The last complete export.
    last: Option<PathBuf>,
    /// The target of the export started last, for [`Exporter::abort_running`]. Once that export ended, aborting it does
    /// nothing.
    running: Option<SharedTarget>,
}

impl fmt::Debug for Exporter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Exporter").finish_non_exhaustive()
    }
}

impl Exporter {
    /// An exporter over `platform`.
    pub fn new<P>(platform: P) -> Self
    where
        P: DestinationPicker + CloudProbe + Revealer + 'static,
    {
        let platform = Arc::new(platform);
        Self {
            picker: platform.clone(),
            probe: platform.clone(),
            revealer: platform,
            busy: Arc::default(),
            memory: Mutex::default(),
        }
    }

    /// The exporter of this build: the real system on macOS, the fakes otherwise or with `fake-platform`.
    #[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
    pub fn platform<R: Runtime>(app: &AppHandle<R>) -> Self {
        Self::new(macos::MacPlatform::new(app.clone()))
    }

    /// The exporter of this build: the real system on macOS, the fakes otherwise or with `fake-platform`.
    #[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
    pub fn platform<R: Runtime>(_: &AppHandle<R>) -> Self {
        Self::new(fake::FakePlatform::from_env())
    }

    /// Keeps every export out for a restore (#65), until the result is dropped, and forgets the destination that waits for
    /// a confirmation: what the user agreed to export is about to be replaced.
    ///
    /// # Errors
    ///
    /// `Conflict { key: "export.in_progress" }`: a panel is open or an export runs. Nothing changed.
    pub fn hold(&self) -> Result<OwnedMutexGuard<()>, CoreError> {
        let held = Arc::clone(&self.busy)
            .try_lock_owned()
            .map_err(|_| IN_PROGRESS)?;
        self.memory().pending = None;
        Ok(held)
    }

    /// Runs `export_all`. `emit` gets the progress: at once when the export starts, then at most every 100 ms.
    ///
    /// # Errors
    ///
    /// - `Conflict`: `export.in_progress`, or `export.nothing_to_confirm` when `confirm` finds no destination kept for
    ///   `format`;
    /// - `Maintenance`;
    /// - `Validation` on `destination`: `export.no_space` or `export.not_writable`;
    /// - any other error of the export service.
    pub async fn export<E>(
        &self,
        session: Session<'_>,
        format: ExportFormat,
        confirm: bool,
        emit: E,
    ) -> Result<ExportOutcome, AppError>
    where
        E: FnMut(ExportProgress) + Send,
    {
        let _busy = self.busy.try_lock().map_err(|_| IN_PROGRESS)?;
        // Refuses during maintenance: before the panel, and before a confirmation uses up its destination. Only the
        // clock is kept, so that the panel holds no connection.
        let clock = Arc::clone(session.db.ctx().await?.clock());
        // Used once by a confirmation, replaced by a new pick.
        let pending = self.memory().pending.take();
        let destination = if confirm {
            pending
                .filter(|p| p.format == format)
                .ok_or(AppError::conflict("export.nothing_to_confirm"))?
        } else {
            let Some((destination, warning)) = self.pick(&*clock, format).await? else {
                return Ok(ExportOutcome::Cancelled);
            };
            if let Some(reason) = warning {
                self.memory().pending = Some(destination);
                return Ok(ExportOutcome::NeedsConfirmation { reason });
            }
            destination
        };
        // The panel may have been open for long: a restore may have run meanwhile, so this uses the database of now.
        let ctx = session.db.ctx().await?;
        self.write(ctx, session.app_version, destination, emit)
            .await
    }

    /// Selects the last export of this session in the Finder.
    ///
    /// # Errors
    ///
    /// `NotFound`: nothing was exported yet, or the export was moved or deleted.
    pub async fn reveal(&self) -> Result<(), AppError> {
        let last = self.memory().last.clone().ok_or(AppError::NotFound)?;
        let revealer = Arc::clone(&self.revealer);
        blocking(move || {
            // Not `exists`: any failure to see it is the same to the user.
            if std::fs::symlink_metadata(&last).is_err() {
                return Err(AppError::NotFound);
            }
            revealer.reveal(&last)
        })
        .await?
    }

    /// Stops the running export, if any, and deletes its partial, which is not encrypted. For the end of the process,
    /// which would kill the writing thread and leave the partial behind. It may wait for one write; an export that is
    /// being committed completes instead.
    pub fn abort_running(&self) {
        let running = self.memory().running.take();
        if let Some(mut target) = running {
            target.abort();
        }
    }

    /// Opens the panel, then checks the picked folder. `None` when the user cancelled.
    async fn pick(
        &self,
        clock: &dyn Clock,
        format: ExportFormat,
    ) -> Result<Option<(Destination, Option<SyncReason>)>, AppError> {
        let request = PanelRequest::new(format, clock.now(), &clock.time_zone());
        let default_name = request.name.clone();
        let Some(picked) = self.picker.pick(request).await? else {
            return Ok(None);
        };
        let (folder, name) = match format {
            ExportFormat::Csv => (picked, default_name),
            ExportFormat::Json => {
                let name = picked.file_name().and_then(|name| name.to_str());
                match (picked.parent(), name) {
                    (Some(folder), Some(name)) => (folder.to_owned(), name.to_owned()),
                    _ => return Err(not_writable()),
                }
            }
        };
        let probe = Arc::clone(&self.probe);
        blocking(move || {
            // What is checked is what is written to, so later changes to a symlink have no effect.
            let folder = probe.resolve(&folder).map_err(|_| not_writable())?;
            let warning = destination::check(&folder, &*probe);
            let replace = format == ExportFormat::Json
                && std::fs::symlink_metadata(folder.join(&name)).is_ok();
            let destination = Destination {
                folder,
                name,
                format,
                replace,
            };
            Ok(Some((destination, warning)))
        })
        .await?
    }

    async fn write<E>(
        &self,
        ctx: Ctx,
        app_version: &str,
        destination: Destination,
        mut emit: E,
    ) -> Result<ExportOutcome, AppError>
    where
        E: FnMut(ExportProgress) + Send,
    {
        let format = destination.format;
        let target = SharedTarget::new(DiskTarget::new(destination));
        self.memory().running = Some(target.clone());
        let mut throttle = Throttle::default();
        let summary = ExportService::new(ctx)
            .export_all(format, app_version, target.clone(), |progress| {
                if throttle.admits(Instant::now()) {
                    emit(progress.into());
                }
            })
            .await?;
        self.memory().last = target.written();
        Ok(ExportOutcome::Done {
            tables: summary.tables,
            rows: u32::try_from(summary.rows).unwrap_or(u32::MAX),
        })
    }

    /// Never held across an `await`.
    fn memory(&self) -> MutexGuard<'_, Memory> {
        self.memory.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Lets the first progress report through, then at most one per [`PROGRESS_PERIOD`].
#[derive(Default)]
struct Throttle(Option<Instant>);

impl Throttle {
    fn admits(&mut self, now: Instant) -> bool {
        let admitted = self
            .0
            .is_none_or(|last| now.saturating_duration_since(last) >= PROGRESS_PERIOD);
        if admitted {
            self.0 = Some(now);
        }
        admitted
    }
}

fn not_writable() -> AppError {
    AppError::validation("destination", "export.not_writable")
}

/// Runs `f` where it may block. A panic is `Internal`.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, AppError> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|_| AppError::Internal)
}

#[cfg(test)]
mod tests;
