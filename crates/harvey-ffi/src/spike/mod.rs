// SPIKE(#26): replaced by #87.
//
// Coverage: this module is spike code and is excluded from the future coverage gate (#21)
// until #87 replaces it with the real timer surface.

//! Spike surface (see `.orchestrator/features/spike-widgetkit-uniffi-app-group-size-an/api-contract.md`).
//!
//! A throwaway counter in `<db_dir>/spike.sqlite`, used to measure the size and memory cost
//! of UniFFI + SQLite inside a WidgetKit extension. Two runtime variants:
//! - A (`spike-async`, default): `sqlx` + a `tokio` `current_thread` runtime built once per
//!   process; every call is synchronous through `block_on`.
//! - B (`spike-sync`): synchronous `rusqlite`, no async runtime.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

mod footprint;
// With both variants enabled, B is exported and A is compiled only for its tests.
#[cfg(all(feature = "spike-async", any(test, not(feature = "spike-sync"))))]
pub(crate) mod store_async;
#[cfg(feature = "spike-sync")]
pub(crate) mod store_sync;

#[cfg(not(any(feature = "spike-async", feature = "spike-sync")))]
compile_error!("harvey-ffi needs one of the `spike-async` or `spike-sync` features");

#[cfg(all(feature = "spike-async", not(feature = "spike-sync")))]
use store_async as backend;
#[cfg(feature = "spike-sync")]
use store_sync as backend;

/// Version of the pinned `uniffi` crate (checked against `Cargo.lock` by a test).
pub const UNIFFI_VERSION: &str = "0.33.0";

pub(crate) const DB_FILE: &str = "spike.sqlite";
pub(crate) const BUSY_TIMEOUT: Duration = Duration::from_millis(5000);
pub(crate) const CREATE_TABLE: &str = "CREATE TABLE IF NOT EXISTS spike_counter (\
     id INTEGER PRIMARY KEY CHECK (id = 1), value INTEGER NOT NULL)";
pub(crate) const SELECT_VALUE: &str = "SELECT value FROM spike_counter WHERE id = 1";
pub(crate) const UPSERT_INCREMENT: &str = "INSERT INTO spike_counter (id, value) VALUES (1, 1) \
     ON CONFLICT (id) DO UPDATE SET value = value + 1 RETURNING value";
pub(crate) const USER_VERSION: &str = "PRAGMA user_version";

#[derive(Debug, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum FfiError {
    /// The data directory (App Group sub-folder) does not exist: Harvey never launched.
    #[error("not initialized")]
    NotInitialized,
    /// `PRAGMA user_version` differs from the one this build expects.
    #[error("schema mismatch: found {found}, expected {expected}")]
    SchemaMismatch { found: i64, expected: i64 },
    /// A call was made before `spike_open`, or the database file was deleted or replaced
    /// since the open (call `spike_open` again).
    #[error("not open")]
    NotOpen,
    /// SQLite / IO error. `key` is a stable short code, never user data or paths.
    #[error("storage error: {key}")]
    Storage { key: String },
    /// Reserved for #87: nothing returns it yet. With `panic = "unwind"`, UniFFI reports a Rust
    /// panic to Swift as its own internal error (not this variant), and `abort` kills the process.
    #[error("internal error")]
    Internal,
}

pub(crate) fn storage(key: &str) -> FfiError {
    FfiError::Storage {
        key: key.to_owned(),
    }
}

#[derive(Debug, uniffi::Record)]
pub struct SpikeRuntimeInfo {
    /// "tokio-current-thread+sqlx" or "sync+rusqlite".
    pub variant: String,
    pub uniffi_version: String,
    /// `phys_footprint` of the current process in bytes (macOS), 0 elsewhere.
    pub phys_footprint_bytes: u64,
}

/// Returns the canonical data directory, or `NotInitialized` when it is missing.
/// The spike never creates it: Harvey (the host app) owns the container layout.
/// Any other error (e.g. the sandbox denies the App Group container) is a storage error, so
/// the widget does not tell the user to launch Harvey when the real cause is an entitlement.
fn existing_dir(dir: &Path) -> Result<PathBuf, FfiError> {
    use std::io::ErrorKind;
    match dir.canonicalize() {
        Ok(path) if path.is_dir() => Ok(path),
        Ok(_) => Err(FfiError::NotInitialized),
        Err(error) if matches!(error.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
            Err(FfiError::NotInitialized)
        }
        Err(_) => Err(storage("data_dir")),
    }
}

/// Identity of the database file (device and inode on Unix), or `None` when it is missing.
fn db_file_id(db_path: &Path) -> Option<(u64, u64)> {
    let meta = std::fs::metadata(db_path).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some((meta.dev(), meta.ino()))
    }
    #[cfg(not(unix))]
    {
        meta.is_file().then_some((0, 0))
    }
}

#[derive(Debug)]
struct Opened {
    dir: PathBuf,
    db_path: PathBuf,
    /// `db_file_id` at open time: an open connection keeps using a deleted or replaced file.
    file_id: (u64, u64),
    store: backend::Store,
}

/// One store per process, opened by `spike_open`. The mutex also serialises FFI calls.
static STATE: Mutex<Option<Opened>> = Mutex::new(None);

/// A panic while the lock was held leaves `Option<Opened>` consistent (the stores roll back
/// an unfinished transaction on drop), so a poisoned lock is recovered instead of turning
/// every later call into `Internal` for the rest of the process.
fn lock_state() -> MutexGuard<'static, Option<Opened>> {
    STATE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Drops the opened store when its data dir or database file was deleted or replaced since
/// the open, and returns the error a call on it reports (`NotInitialized` if the dir is gone).
fn drop_if_stale(state: &mut Option<Opened>) -> Option<FfiError> {
    let opened = state.as_ref()?;
    if db_file_id(&opened.db_path) == Some(opened.file_id) {
        return None;
    }
    let error = if opened.dir.is_dir() {
        FfiError::NotOpen
    } else {
        FfiError::NotInitialized
    };
    *state = None;
    Some(error)
}

fn with_store<T>(
    f: impl FnOnce(&mut backend::Store) -> Result<T, FfiError>,
) -> Result<T, FfiError> {
    let mut state = lock_state();
    if let Some(error) = drop_if_stale(&mut state) {
        return Err(error);
    }
    let opened = state.as_mut().ok_or(FfiError::NotOpen)?;
    f(&mut opened.store)
}

/// Opens (once per process) `<db_dir>/spike.sqlite`. Creates the file and the throwaway
/// table `spike_counter` if missing, but never creates `db_dir` itself: a missing dir →
/// `NotInitialized`. Idempotent: a second call with the same dir is a no-op; a call with
/// another dir → `Storage { key: "already_open_elsewhere" }`.
#[uniffi::export]
#[allow(
    clippy::needless_pass_by_value,
    reason = "UniFFI API takes an owned String (contract)"
)]
pub fn spike_open(db_dir: String) -> Result<(), FfiError> {
    let dir = existing_dir(Path::new(&db_dir))?;
    let mut state = lock_state();
    // The dir or file was deleted (or recreated) under us: reopen the live file.
    drop_if_stale(&mut state);
    if let Some(opened) = state.as_ref() {
        return if opened.dir == dir {
            Ok(())
        } else {
            Err(storage("already_open_elsewhere"))
        };
    }
    let db_path = dir.join(DB_FILE);
    let store = backend::Store::open(&db_path)?;
    let file_id = db_file_id(&db_path).ok_or_else(|| storage("open"))?;
    *state = Some(Opened {
        dir,
        db_path,
        file_id,
        store,
    });
    Ok(())
}

/// Current counter value (0 when the row is absent).
#[uniffi::export]
pub fn spike_counter_get() -> Result<i64, FfiError> {
    with_store(backend::Store::get)
}

/// `BEGIN IMMEDIATE`; upsert value + 1; `COMMIT`; returns the new value.
#[uniffi::export]
pub fn spike_counter_increment() -> Result<i64, FfiError> {
    with_store(backend::Store::increment)
}

/// Compares `PRAGMA user_version` with `expected`.
#[uniffi::export]
pub fn spike_schema_check(expected: i64) -> Result<(), FfiError> {
    let found = with_store(backend::Store::user_version)?;
    if found == expected {
        Ok(())
    } else {
        Err(FfiError::SchemaMismatch { found, expected })
    }
}

#[uniffi::export]
pub fn spike_runtime_info() -> SpikeRuntimeInfo {
    SpikeRuntimeInfo {
        variant: backend::VARIANT.to_owned(),
        uniffi_version: UNIFFI_VERSION.to_owned(),
        phys_footprint_bytes: footprint::phys_footprint_bytes(),
    }
}

#[cfg(test)]
mod tests;
