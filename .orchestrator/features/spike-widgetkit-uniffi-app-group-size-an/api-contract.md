# API contract — `harvey-ffi` spike surface (UniFFI, Swift)

The back ↔ front contract for spike #26. Everything here is spike code
(`// SPIKE(#26): replaced by #87`) and does not prefigure #87's names, except `FfiError`,
whose variants match #87's.

## Rust (proc-macro mode)

```rust
uniffi::setup_scaffolding!();

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum FfiError {
    /// The data directory (App Group sub-folder) does not exist: Harvey never launched.
    NotInitialized,
    /// `PRAGMA user_version` differs from the one this build expects.
    SchemaMismatch { found: i64, expected: i64 },
    /// A call was made before `spike_open`.
    NotOpen,
    /// SQLite / IO error. `key` is a stable short code, never user data or paths.
    Storage { key: String },
    /// Panic or invariant violation caught at the boundary.
    Internal,
}

#[derive(Debug, uniffi::Record)]
pub struct SpikeRuntimeInfo {
    /// "tokio-current-thread+sqlx" or "sync+rusqlite".
    pub variant: String,
    pub uniffi_version: String,
    /// `phys_footprint` of the current process in bytes (macOS), 0 elsewhere.
    pub phys_footprint_bytes: u64,
}

/// Opens (once per process) `<db_dir>/spike.sqlite`. Creates the file and the throwaway
/// table `spike_counter` if missing, but never creates `db_dir` itself: a missing dir →
/// `NotInitialized`. Idempotent: a second call with the same dir is a no-op; a call with
/// another dir → `Storage { key: "already_open_elsewhere" }`.
#[uniffi::export]
pub fn spike_open(db_dir: String) -> Result<(), FfiError>;

/// Current counter value (0 when the row is absent).
#[uniffi::export]
pub fn spike_counter_get() -> Result<i64, FfiError>;

/// `BEGIN IMMEDIATE`; upsert value + 1; `COMMIT`; returns the new value.
#[uniffi::export]
pub fn spike_counter_increment() -> Result<i64, FfiError>;

/// Compares `PRAGMA user_version` with `expected`.
#[uniffi::export]
pub fn spike_schema_check(expected: i64) -> Result<(), FfiError>;

#[uniffi::export]
pub fn spike_runtime_info() -> SpikeRuntimeInfo;
```

All functions are synchronous and short (no callbacks, no async exports). The Swift side
may call them from any thread. Rust serialises access internally (one connection or a pool
of 1, behind the runtime).

## Swift (generated, as used by the widget)

```swift
try spikeOpen(dbDir: groupURL.appendingPathComponent("Harvey-spike").path)
let value = try spikeCounterGet()
let next  = try spikeCounterIncrement()
try spikeSchemaCheck(expected: 0)
let info  = spikeRuntimeInfo()   // info.variant, info.physFootprintBytes
```

Swift creates the `Harvey-spike/` folder **only in the host app** (standing in for Harvey,
which owns the container layout). The extension never creates it, so the extension's
`NotInitialized` path can be tested by deleting the folder.

## Generated files

`scripts/build-ffi.sh` writes to `widget/Generated/` (git-ignored):
`harvey_ffi.swift`, `harvey_ffiFFI.h`, `harvey_ffiFFI.modulemap`, and copies
`libharvey_ffi.a` to `widget/Generated/lib/`. Xcode links the `.a` into **both** targets
(host app and extension); each process gets its own runtime.

## Identifiers

- App Group: `$(TeamID).com.fusily.harvey.dev` (`$(DEVELOPMENT_TEAM)` in Xcode,
  `HARVEY_TEAM_ID` for scripts and CLI).
- Bundle IDs: `com.fusily.harvey.dev.spikehost`, `com.fusily.harvey.dev.spikehost.widget`.
- Widget kind: `HarveySpikeWidget`. Log subsystem: `com.fusily.harvey.dev.spike`.
