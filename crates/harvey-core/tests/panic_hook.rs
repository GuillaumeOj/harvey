//! The panic hook logs where a panic happened and never what it said (NFR-02).
//!
//! The test binary re-executes itself as a child that installs the hook and panics with a personal value in the
//! message; the parent checks the child's stderr.

use std::process::Command;

const CHILD_ENV: &str = "HARVEY_PANIC_HOOK_CHILD";
const SECRET: &str = "Jeanne Dupont";

/// Runs only in the child: parent tests start it with `HARVEY_PANIC_HOOK_CHILD` set.
#[test]
fn child_panics() {
    let Ok(mode) = std::env::var(CHILD_ENV) else {
        return;
    };
    harvey_core::telemetry::install_panic_hook();
    if mode == "with-logging" {
        harvey_core::telemetry::init("panic-test");
        // A second call is a no-op.
        harvey_core::telemetry::init("panic-test");
    }
    let secret = harvey_core::privacy::Redacted(SECRET);
    eprintln!("{secret:?} {secret}");
    panic!("client {SECRET} {}", 42);
}

fn child_stderr(mode: &str) -> String {
    let out = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "child_panics", "--nocapture", "--test-threads=1"])
        .env(CHILD_ENV, mode)
        .env_remove("HARVEY_LOG")
        .output()
        .unwrap();
    assert!(!out.status.success(), "the child must fail by panicking");
    String::from_utf8_lossy(&out.stderr).into_owned()
}

#[test]
fn hook_names_the_location_and_hides_the_payload() {
    for mode in ["plain", "with-logging"] {
        let stderr = child_stderr(mode);
        assert!(stderr.contains("panicked at"), "{mode}: {stderr}");
        assert!(stderr.contains("panic_hook.rs"), "{mode}: {stderr}");
        assert!(
            stderr.contains("child_panics"),
            "{mode}: thread name: {stderr}"
        );
        assert!(!stderr.contains("Jeanne"), "{mode}: {stderr}");
        assert!(!stderr.contains("Dupont"), "{mode}: {stderr}");
        assert!(stderr.contains("[redacted] [redacted]"), "{mode}: {stderr}");
    }
}

#[test]
fn logging_goes_to_one_line_per_panic() {
    let stderr = child_stderr("with-logging");
    assert_eq!(stderr.matches("panicked at").count(), 1, "{stderr}");
}
