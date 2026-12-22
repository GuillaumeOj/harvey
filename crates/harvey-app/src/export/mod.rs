//! The export of all the data, app side (#67): pick a destination, warn when iCloud syncs it, write to disk.
//!
//! The content of an export is `harvey_core::backup::export`'s job. [`Exporter`] is the flow, over three traits: the
//! panels ([`DestinationPicker`]), the iCloud probe ([`CloudProbe`]) and the Finder ([`Revealer`]). `macos.rs` has the
//! real ones; `fake.rs` has the fakes and documents their environment variables.
//!
//! A path never leaves this module: not in a result, an error, an event or a log line.

pub mod destination;
// Tests use it too.
#[cfg(any(test, not(target_os = "macos"), feature = "fake-platform"))]
pub mod fake;
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod macos;
pub mod picker;
pub mod target;

use std::fmt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use harvey_core::Ctx;
use harvey_core::backup::export::{ExportFormat, ExportService, ExportTarget};
use harvey_db::ManagedDb;
use serde::Serialize;
use tauri::{AppHandle, Runtime};

pub use self::destination::{CloudProbe, SyncReason};
pub use self::picker::{Destination, DestinationPicker, PanelRequest, PickFuture, Revealer};
use self::target::{DiskTarget, SharedTarget};
use crate::commands::maintenance_state;
use crate::error::AppError;
use crate::events::ExportProgress;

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
    pub ctx: Ctx,
    /// Tells whether maintenance holds the database.
    pub db: &'a ManagedDb,
    pub app_version: &'a str,
}

/// The export flow and its memory, as Tauri managed state. Nothing here outlives the process.
pub struct Exporter {
    picker: Arc<dyn DestinationPicker>,
    probe: Arc<dyn CloudProbe>,
    revealer: Arc<dyn Revealer>,
    /// A panel is open or an export runs.
    busy: AtomicBool,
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

/// Frees [`Exporter::busy`] when dropped, whatever ended the call.
struct Busy<'a>(&'a AtomicBool);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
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
            busy: AtomicBool::new(false),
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
        if self.busy.swap(true, Ordering::Acquire) {
            return Err(AppError::conflict("export.in_progress"));
        }
        let _busy = Busy(&self.busy);
        // Used once by a confirmation, replaced by a new pick.
        let pending = self.memory().pending.take();
        let destination = if confirm {
            let pending = pending.filter(|p| p.format == format);
            let pending = pending.ok_or(AppError::conflict("export.nothing_to_confirm"))?;
            refuse_maintenance(session.db).await?;
            pending
        } else {
            refuse_maintenance(session.db).await?;
            let Some((destination, warning)) = self.pick(&session.ctx, format).await? else {
                return Ok(ExportOutcome::Cancelled);
            };
            if let Some(reason) = warning {
                self.memory().pending = Some(destination);
                return Ok(ExportOutcome::NeedsConfirmation { reason });
            }
            // The panel may have been open for long.
            refuse_maintenance(session.db).await?;
            destination
        };
        self.write(session, destination, emit).await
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
        ctx: &Ctx,
        format: ExportFormat,
    ) -> Result<Option<(Destination, Option<SyncReason>)>, AppError> {
        let clock = ctx.clock();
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
        session: Session<'_>,
        destination: Destination,
        mut emit: E,
    ) -> Result<ExportOutcome, AppError>
    where
        E: FnMut(ExportProgress) + Send,
    {
        let format = destination.format;
        let (target, written) = DiskTarget::new(destination);
        let target = SharedTarget::new(target);
        self.memory().running = Some(target.clone());
        let mut throttle = Throttle::default();
        let summary = ExportService::new(session.ctx)
            .export_all(format, session.app_version, target, |progress| {
                if throttle.admits(Instant::now()) {
                    emit(progress.into());
                }
            })
            .await?;
        self.memory().last = written.get().cloned();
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

async fn refuse_maintenance(db: &ManagedDb) -> Result<(), AppError> {
    if maintenance_state(db).await?.active {
        return Err(AppError::Maintenance);
    }
    Ok(())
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
