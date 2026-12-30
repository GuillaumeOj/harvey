//! Feature gates of `harvey-db`, read from each package's own graph (normal and build edges: what ships) with
//! `cargo tree`, because a workspace build unifies features:
//! - `migrate`: only Harvey.app may migrate, so it is in the graph of `harvey-app` and absent from those of
//!   `harvey-mcp`, `harvey-ffi` and `harvey-bench`;
//! - `maintenance-holder` (`MaintenanceGuard`, `recover`): only Harvey.app holds the maintenance lock, same graphs;
//! - `restore` (the copy over the live database): same graphs, through `harvey-core/backup`. Out of reach of the others,
//!   as are the two above, even with every feature on;
//! - `test-util` (`FakeClock`, fixtures): in none of the four.

use std::collections::HashMap;
use std::process::Command;
use std::sync::{LazyLock, Mutex};

/// The `cargo tree` text of each package, run once per package for all the gates of this file.
static TREES: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);

fn enables(package: &str, feature: &str) -> bool {
    let mut trees = TREES.lock().unwrap();
    let text = trees
        .entry(package.to_owned())
        .or_insert_with(|| tree(package, &[]));
    has_feature(text, feature)
}

fn has_feature(tree: &str, feature: &str) -> bool {
    tree.lines()
        .any(|l| l.contains(&format!("harvey-db feature \"{feature}\"")))
}

fn tree(package: &str, extra: &[&str]) -> String {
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
        .args(extra)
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
    text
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
fn only_the_app_enables_maintenance_holder() {
    assert!(
        enables("harvey-app", "maintenance-holder"),
        "harvey-app must enable harvey-db/maintenance-holder"
    );
    for package in ["harvey-mcp", "harvey-ffi", "harvey-bench"] {
        assert!(
            !enables(package, "maintenance-holder"),
            "{package} must not enable harvey-db/maintenance-holder"
        );
    }
}

#[test]
fn only_the_app_enables_restore() {
    assert!(
        enables("harvey-app", "restore"),
        "harvey-app must enable harvey-db/restore"
    );
    for package in ["harvey-mcp", "harvey-ffi", "harvey-bench"] {
        // Not even behind one of their own features. `harvey-core/backup` brings all three at once.
        let every_feature = tree(package, &["--all-features"]);
        for feature in ["restore", "migrate", "maintenance-holder"] {
            assert!(
                !has_feature(&every_feature, feature),
                "{package} must not be able to enable harvey-db/{feature}"
            );
        }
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
