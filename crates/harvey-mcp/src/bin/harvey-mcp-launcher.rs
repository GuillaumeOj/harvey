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

fn main() -> ExitCode {
    let err = launch();
    let message = match err {
        "no-server-binary" | "exec-failed" => MSG_LAUNCH_FAILED,
        _ => MSG_APP_NOT_FOUND,
    };
    eprintln!("{message}");
    log("launcher_error", Value::Word(err));
    ExitCode::FAILURE
}

/// Returns only on failure.
#[cfg(target_os = "macos")]
fn launch() -> &'static str {
    use std::os::unix::process::CommandExt;

    let apps = harvey_mcp::spike::launch::app_urls(BUNDLE_ID);
    // Several apps can match (a copy in ~/Downloads, a stale build, a deleted app still in the
    // Trash). Log only the counts, skip Trash copies, and take the first remaining one that has
    // the server binary, in LaunchServices' preference order.
    log(
        "launcher_apps_found",
        Value::Count(i64::try_from(apps.len()).unwrap_or(i64::MAX)),
    );
    let in_trash = |p: &std::path::Path| p.components().any(|c| c.as_os_str() == ".Trash");
    let trashed = apps.iter().filter(|a| in_trash(a)).count();
    log(
        "launcher_apps_in_trash",
        Value::Count(i64::try_from(trashed).unwrap_or(i64::MAX)),
    );
    if apps.len() == trashed {
        return "no-app";
    }
    let Some(server) = apps
        .iter()
        .filter(|a| !in_trash(a))
        .map(|a| a.join("Contents/MacOS/harvey-mcp"))
        .find(|s| s.is_file())
    else {
        return "no-server-binary";
    };
    log(
        "launcher_exec",
        Value::Path(harvey_mcp::spike::paths::redact(&server)),
    );
    let _ = std::process::Command::new(&server)
        .args(std::env::args_os().skip(1))
        .exec();
    "exec-failed"
}

#[cfg(not(target_os = "macos"))]
fn launch() -> &'static str {
    let _ = BUNDLE_ID;
    "not-macos"
}
