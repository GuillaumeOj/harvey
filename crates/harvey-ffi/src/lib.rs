//! UniFFI surface for the widget (timer only).
//!
//! Built as `lib` and `staticlib`. Bindings are generated in proc-macro mode (no UDL) by the
//! pinned `uniffi-bindgen` binary (`--features bindgen`), see `scripts/build-ffi.sh`.
//!
//! Allowed workspace dependencies: `harvey-core`.

#![allow(unsafe_code)] // reason: UniFFI-generated scaffolding and FFI boundary code.

uniffi::setup_scaffolding!();

// SPIKE(#26): replaced by #87.
pub mod spike;

pub use spike::{
    FfiError, SpikeRuntimeInfo, spike_counter_get, spike_counter_increment, spike_open,
    spike_runtime_info, spike_schema_check,
};
