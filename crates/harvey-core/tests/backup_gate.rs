//! ADR-001 and ADR-007: only Harvey.app links the backup encryption and the Keychain. Read from each package's own
//! graph (normal and build edges: what ships) with `cargo tree`, because a workspace build unifies features.

use std::collections::BTreeSet;
use std::process::Command;

const APP_ONLY: [&str; 3] = ["harvey-backup", "age", "objc2-security"];

/// The crate names in the graph of `package`.
fn graph(package: &str) -> BTreeSet<String> {
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
    let out = Command::new(cargo)
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args([
            "tree",
            "--locked",
            "-p",
            package,
            "-e",
            "normal,build",
            // The Keychain bindings are macOS only, and this test also runs on Linux.
            "--target",
            "all",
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
    let names: BTreeSet<String> = String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .filter_map(|line| line.split_whitespace().next())
        .map(str::to_owned)
        .collect();
    assert!(
        names.contains(package) && names.contains("harvey-core"),
        "{package}: unexpected graph {names:?}"
    );
    names
}

#[test]
fn only_the_app_links_the_backup_crates() {
    let app = graph("harvey-app");
    for name in APP_ONLY {
        assert!(app.contains(name), "harvey-app must link {name}");
    }
    for package in ["harvey-mcp", "harvey-ffi", "harvey-bench"] {
        let names = graph(package);
        for name in APP_ONLY {
            assert!(!names.contains(name), "{package} must not link {name}");
        }
    }
}
