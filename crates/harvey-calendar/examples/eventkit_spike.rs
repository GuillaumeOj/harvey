//! EventKit actor spike (#25). Throwaway prototype, see
//! `examples/eventkit_spike/README.md` and ADR-002.
//!
//! macOS only: on other platforms `main` does nothing. The pure modules
//! (CLI, debounce, heartbeat, redaction, mappings, report) build everywhere
//! so their unit tests run on Linux CI too.

// The spike calls Objective-C through objc2; every `unsafe` block has a
// `// SAFETY:` comment. This allow is for this example only: the workspace
// keeps `unsafe_code = "deny"`.
#![allow(unsafe_code)]
// Off macOS only the unit tests use the pure modules.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

#[path = "eventkit_spike/cli.rs"]
mod cli;
#[path = "eventkit_spike/debounce.rs"]
mod debounce;
#[path = "eventkit_spike/heartbeat.rs"]
mod heartbeat;
#[path = "eventkit_spike/mapping.rs"]
mod mapping;
#[path = "eventkit_spike/redact.rs"]
mod redact;
#[path = "eventkit_spike/report.rs"]
mod report;

#[cfg(target_os = "macos")]
#[path = "eventkit_spike/actor.rs"]
mod actor;
#[cfg(target_os = "macos")]
#[path = "eventkit_spike/app.rs"]
mod app;
#[cfg(target_os = "macos")]
#[path = "eventkit_spike/ek.rs"]
mod ek;

#[cfg(target_os = "macos")]
fn main() -> std::process::ExitCode {
    app::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {}
