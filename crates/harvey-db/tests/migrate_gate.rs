//! Feature gates of `harvey-db`, read from each package's own graph (normal and build edges: what ships) with
//! `cargo tree`, because a workspace build unifies features:
//! - `migrate`: only Harvey.app may migrate, so it is in the graph of `harvey-app` and absent from those of
//!   `harvey-mcp`, `harvey-ffi` and `harvey-bench`;
//! - `test-util` (`FakeClock`, fixtures): in none of the four.

use std::process::Command;

fn enables(package: &str, feature: &str) -> bool {
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
    let out = Command::new(cargo)
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args([
            "tree",
            "--locked",
            "-p",
            package,
            "-e",
            "normal,build,features",
            "-i",
            "harvey-db",
            "--prefix",
            "none",
        ])
        .output()
        .expect("run cargo tree");
    assert!(
        out.status.success(),
        "cargo tree -p {package}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(
        text.contains("harvey-db"),
        "{package}: harvey-db not in its graph:\n{text}"
    );
    text.lines()
        .any(|l| l.contains(&format!("harvey-db feature \"{feature}\"")))
}

#[test]
fn only_the_app_enables_migrate() {
    assert!(
        enables("harvey-app", "migrate"),
        "harvey-app must enable harvey-db/migrate"
    );
    for package in ["harvey-mcp", "harvey-ffi", "harvey-bench"] {
        assert!(
            !enables(package, "migrate"),
            "{package} must not enable harvey-db/migrate"
        );
    }
}

#[test]
fn no_shipped_package_enables_test_util() {
    for package in ["harvey-app", "harvey-mcp", "harvey-ffi", "harvey-bench"] {
        assert!(
            !enables(package, "test-util"),
            "{package} must not enable harvey-db/test-util outside dev-dependencies"
        );
    }
}
