//! SPIKE(#27): start-up diagnostics on stderr, for the ADR evidence (§5 Q4). No personal data:
//! paths are redacted, the team ID and signing identity are never printed.

use std::process::{Command, Stdio};
use std::time::Instant;

use crate::spike::log::{Value, log};
use crate::spike::paths::{self, DbPath, PathError};

/// Logs cwd, `HOME` vs the `getpwuid` home, `PATH`, parent process, code signature, and the
/// resolved DB path.
pub fn log_startup(resolved: &Result<DbPath, PathError>) {
    let user = paths::real_user();
    match std::env::current_dir() {
        Ok(cwd) => log("cwd", Value::Path(paths::redact(&cwd))),
        Err(_) => log("cwd", Value::Word("unreadable")),
    }
    let home_env = std::env::var_os("HOME");
    log(
        "home_env",
        Value::Word(match (&home_env, &user) {
            (None, _) => "unset",
            (Some(_), None) => "no-getpwuid",
            (Some(h), Some(u)) if *h == *u.home.as_os_str() => "matches-getpwuid",
            (Some(_), Some(_)) => "differs-from-getpwuid",
        }),
    );
    match std::env::var_os("PATH") {
        Some(p) => log("path_env", Value::Path(paths::redact_path_list(&p))),
        None => log("path_env", Value::Word("unset")),
    }
    log("parent_process", Value::Word(parent_kind()));
    log_signature();
    log("team_id_compiled", Value::Flag(paths::team_id().is_some()));
    match resolved {
        Ok(db) => {
            log("db_source", Value::Word(db.source.word()));
            log("db_path", Value::Path(db.redacted()));
            log("db_exists", Value::Flag(db.db.is_file()));
            #[cfg(target_os = "macos")]
            if let (paths::Source::GroupContainer, Some(group)) = (db.source, paths::group_id())
                && let Some(group_dir) = db.dir().parent()
            {
                log(
                    "container_api",
                    Value::Word(crate::spike::container::compare(group_dir, &group)),
                );
            }
        }
        Err(e) => log("db_path_error", Value::Word(e.word())),
    }
}

/// Classifies the parent process into a fixed set of words (its raw name is not logged, in case a
/// renamed app carries personal data).
fn parent_kind() -> &'static str {
    let Some(name) = parent_name() else {
        return "unknown";
    };
    let lower = name.to_lowercase();
    if lower.contains("claude") {
        "claude"
    } else if ["zsh", "bash", "sh", "fish", "login"].contains(&lower.as_str()) {
        "shell"
    } else if lower.contains("harvey-mcp")
        || lower.contains("cargo")
        || lower.contains("spike_stdio")
    {
        "test-or-launcher"
    } else if lower == "launchd" {
        "launchd"
    } else if lower.contains("node") || lower.contains("electron") {
        "node"
    } else {
        "other"
    }
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
fn parent_name() -> Option<String> {
    let mut buf = [0u8; 256];
    // SAFETY: `buf` is valid for `buf.len()` bytes; `proc_name` writes at most that many and
    // returns the number of bytes written.
    let len = unsafe {
        libc::proc_name(
            libc::getppid(),
            buf.as_mut_ptr().cast(),
            u32::try_from(buf.len()).unwrap_or(0),
        )
    };
    let len = usize::try_from(len).ok().filter(|&l| l > 0)?;
    Some(String::from_utf8_lossy(&buf[..len.min(buf.len())]).into_owned())
}

#[cfg(not(target_os = "macos"))]
#[allow(unsafe_code)]
fn parent_name() -> Option<String> {
    // SAFETY: `getppid` has no preconditions and cannot fail.
    let ppid = unsafe { libc::getppid() };
    std::fs::read_to_string(format!("/proc/{ppid}/comm"))
        .ok()
        .map(|s| s.trim().to_owned())
}

/// Logs the code signature kind of the running binary (macOS), never the team ID or identity.
/// `codesign` runs with stdin null and stdout and stderr piped, so it can never write to fd 1.
fn log_signature() {
    if !cfg!(target_os = "macos") {
        log("signature", Value::Word("not-macos"));
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        log("signature", Value::Word("no-exe-path"));
        return;
    };
    let started = Instant::now();
    let info = Command::new("/usr/bin/codesign")
        .arg("-dv")
        .arg(&exe)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output();
    let entitlements = Command::new("/usr/bin/codesign")
        .args(["-d", "--entitlements", "-", "--xml"])
        .arg(&exe)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output();
    log(
        "signature_probe",
        Value::Millis(started.elapsed().as_millis()),
    );
    let Ok(info) = info else {
        log("signature", Value::Word("codesign-failed"));
        return;
    };
    let text = String::from_utf8_lossy(&info.stderr);
    let signature = if text.contains("not signed at all") {
        "unsigned"
    } else if text.contains("Signature=adhoc") {
        "adhoc"
    } else if text.contains("Authority=Developer ID Application") {
        "developer-id"
    } else if text.contains("Authority=Apple Development") {
        "apple-development"
    } else {
        "other"
    };
    log("signature", Value::Word(signature));
    log(
        "signature_linker_signed",
        Value::Flag(text.contains("linker-signed")),
    );
    let team = text
        .lines()
        .find_map(|l| l.strip_prefix("TeamIdentifier="))
        .filter(|t| *t != "not set");
    log(
        "signature_team_identifier",
        Value::Word(match (team, paths::team_id()) {
            (None, _) => "not-set",
            (Some(t), Some(compiled)) if t == compiled => "set-matches-compiled",
            (Some(_), _) => "set-differs-from-compiled",
        }),
    );
    let groups = entitlements.ok().is_some_and(|o| {
        String::from_utf8_lossy(&o.stdout).contains("com.apple.security.application-groups")
    });
    log("entitlement_application_groups", Value::Flag(groups));
}
