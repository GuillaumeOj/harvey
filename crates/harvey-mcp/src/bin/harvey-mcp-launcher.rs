//! SPIKE(#27): strategy B prototype. A thin launcher shipped inside the `.mcpb`: it finds the host
//! app by bundle id with LaunchServices and `exec`s its `Contents/MacOS/harvey-mcp`, so stdin and
//! stdout go straight to the server. French errors on stderr only.
//!
//! The bundle id is compiled in (`HARVEY_LAUNCHER_BUNDLE_ID` at build time, default the dev spike
//! host `com.harvey.dev.mcp-spike`), so a prod launcher can never resolve a dev app.

use std::process::ExitCode;

use harvey_mcp::spike::log::{Value, log};
use harvey_mcp::spike::{MSG_APP_NOT_FOUND, MSG_LAUNCH_FAILED};

const BUNDLE_ID: &str = match option_env!("HARVEY_LAUNCHER_BUNDLE_ID") {
    Some(id) => id,
    None => "com.harvey.dev.mcp-spike",
};

/// Why the launcher could not hand over to the server.
#[derive(Debug, Clone, Copy)]
#[cfg_attr(
    not(target_os = "macos"),
    allow(dead_code, reason = "only `launch()` on macOS builds these")
)]
enum LaunchError {
    /// No app outside the Trash is registered for the bundle id.
    NoApp,
    /// Apps were found, but none has `Contents/MacOS/harvey-mcp`.
    NoServerBinary,
    /// `exec` of the server failed.
    ExecFailed,
    /// Not built for macOS.
    #[cfg(not(target_os = "macos"))]
    NotMacos,
}

impl LaunchError {
    fn word(self) -> &'static str {
        match self {
            Self::NoApp => "no-app",
            Self::NoServerBinary => "no-server-binary",
            Self::ExecFailed => "exec-failed",
            #[cfg(not(target_os = "macos"))]
            Self::NotMacos => "not-macos",
        }
    }

    fn message(self) -> &'static str {
        match self {
            Self::NoApp => MSG_APP_NOT_FOUND,
            #[cfg(not(target_os = "macos"))]
            Self::NotMacos => MSG_APP_NOT_FOUND,
            Self::NoServerBinary | Self::ExecFailed => MSG_LAUNCH_FAILED,
        }
    }
}

fn main() -> ExitCode {
    let err = launch();
    eprintln!("{}", err.message());
    log("launcher_error", Value::Word(err.word()));
    ExitCode::FAILURE
}

/// Returns only on failure.
#[cfg(target_os = "macos")]
fn launch() -> LaunchError {
    use std::os::unix::process::CommandExt;

    let apps = harvey_mcp::spike::launch::app_urls(BUNDLE_ID);
    // Several apps can match (a copy in ~/Downloads, a stale build, a deleted app still in the
    // Trash). Log only the counts, skip Trash copies, and take the first remaining one that has
    // the server binary, in LaunchServices' preference order.
    let in_trash = |p: &std::path::Path| {
        p.components()
            .any(|c| c.as_os_str() == ".Trash" || c.as_os_str() == ".Trashes")
    };
    let (trashed, live): (Vec<_>, Vec<_>) = apps.iter().partition(|a| in_trash(a));
    log("launcher_apps_found", Value::count(apps.len()));
    log("launcher_apps_in_trash", Value::count(trashed.len()));
    if live.is_empty() {
        return LaunchError::NoApp;
    }
    let Some(server) = live
        .iter()
        .map(|a| a.join("Contents/MacOS/harvey-mcp"))
        .find(|s| s.is_file())
    else {
        return LaunchError::NoServerBinary;
    };
    log(
        "launcher_exec",
        Value::Path(harvey_mcp::spike::paths::redact(&server)),
    );
    let _ = std::process::Command::new(&server)
        .args(std::env::args_os().skip(1))
        .exec();
    LaunchError::ExecFailed
}

#[cfg(not(target_os = "macos"))]
fn launch() -> LaunchError {
    let _ = BUNDLE_ID;
    LaunchError::NotMacos
}
