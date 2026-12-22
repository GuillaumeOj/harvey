//! swift-rs bridge for the app (WidgetCenter, SMAppService, `applicationShouldTerminate:`).
//!
//! Only `harvey-app` may depend on this crate. The Swift side is the package under `swift/`, built by `build.rs`; its
//! C ABI carries integers, and one function pointer that Swift calls back ([`terminate`]).
//!
//! Allowed workspace dependencies: none.

#![allow(unsafe_code)] // reason: swift-rs calls cross the Swift/Rust FFI boundary.

pub mod login_item;
pub mod terminate;

// Fake implementation, also used by tests.
#[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
mod fake;
// Real implementation; gated by `target_os`, never by the feature alone.
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod macos;

#[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
use fake as platform;
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
use macos as platform;
