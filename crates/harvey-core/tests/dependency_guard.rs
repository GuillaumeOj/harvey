//! Layering guard (SPEC §6.4): `harvey-core` must not reach Tauri, nor the Objective-C bindings except through the
//! crates that own the platform traits (`harvey-calendar`, `harvey-backup`). ADR-001 and ADR-007: only Harvey.app links
//! the backup encryption and the Keychain, and (#65) `rusqlite`, whose backup API writes a restore into the live
//! database. Read with `cargo tree` from each package's own graph, because a workspace
//! build unifies features.

use std::process::Command;

const OBJC_OWNERS: [&str; 2] = ["harvey-calendar", "harvey-backup"];

const APP_ONLY: [&str; 4] = ["harvey-backup", "age", "objc2-security", "rusqlite"];

fn cargo_tree(args: &[&str]) -> Option<String> {
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".to_owned());
    let out = Command::new(cargo)
        .args([
            "tree",
            // Every platform: this test runs on the ubuntu CI leg, where the default (host) filter would hide the
            // `cfg(target_os = "macos")` dependencies that carry the Objective-C bindings.
            "--target",
            "all",
            "--prefix",
            "depth",
            "--no-dedupe",
            "--locked",
        ])
        .args(args)
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .ok()?;
    assert!(
        out.status.success(),
        "cargo tree failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    Some(String::from_utf8(out.stdout).unwrap())
}

/// `(depth, crate name)` of every line of `cargo tree --prefix depth`.
fn parse(tree: &str) -> Vec<(usize, &str)> {
    tree.lines()
        .filter_map(|line| {
            let digits = line.bytes().take_while(u8::is_ascii_digit).count();
            let name = line[digits..].split_whitespace().next()?;
            Some((line[..digits].parse().ok()?, name))
        })
        .collect()
}

/// The offending crates: `(name, ancestors)`.
fn violations(tree: &str) -> Vec<String> {
    let mut path: Vec<&str> = Vec::new();
    let mut found = Vec::new();
    for (depth, name) in parse(tree) {
        path.truncate(depth);
        let objc = name.starts_with("objc2") || name.starts_with("block2");
        let owned = path.iter().any(|a| OBJC_OWNERS.contains(a));
        if name.starts_with("tauri") || (objc && !owned) {
            found.push(format!("{name} (via {})", path.join(" > ")));
        }
        path.push(name);
    }
    found
}

#[test]
fn core_does_not_depend_on_tauri_or_unowned_objc() {
    // `backup` is off by default, and it brings the Keychain bindings (through `harvey-backup`).
    let args = ["-p", "harvey-core", "--features", "backup", "-e", "normal"];
    let Some(tree) = cargo_tree(&args) else {
        eprintln!("skipped: cargo is not on PATH");
        return;
    };
    assert!(tree.starts_with("0harvey-core"), "unexpected tree: {tree}");
    let found = violations(&tree);
    assert!(found.is_empty(), "forbidden dependencies: {found:#?}");
}

#[test]
fn guard_flags_what_it_should() {
    let tree =
        "0harvey-core v0.1.0\n1harvey-calendar v0.1.0\n2objc2 v0.6.5\n2block2 v0.6.2\n1serde v1\n";
    assert!(violations(tree).is_empty());
    let bad = "0harvey-core v0.1.0\n1serde v1\n1objc2 v0.6.5\n1harvey-db v1\n2tauri-utils v2\n";
    assert_eq!(violations(bad).len(), 2);
    let sibling = "0harvey-core v0.1.0\n1harvey-calendar v0.1.0\n1block2 v0.6.2\n";
    assert_eq!(violations(sibling).len(), 1);
}

#[test]
fn only_the_app_links_the_backup_and_restore_crates() {
    for package in ["harvey-app", "harvey-mcp", "harvey-ffi", "harvey-bench"] {
        // Normal and build edges: what ships.
        let tree = cargo_tree(&["-p", package, "-e", "normal,build"]).expect("run cargo tree");
        let names: Vec<&str> = parse(&tree).into_iter().map(|(_, name)| name).collect();
        assert!(
            names[0] == package && names.contains(&"harvey-core"),
            "{package}: unexpected graph"
        );
        for name in APP_ONLY {
            assert_eq!(
                names.contains(&name),
                package == "harvey-app",
                "{name} in the graph of {package}"
            );
        }
    }
}

#[test]
fn no_feature_brings_the_backup_to_the_others() {
    for package in ["harvey-mcp", "harvey-ffi", "harvey-bench"] {
        let args = ["-p", package, "--all-features", "-e", "normal,build"];
        let tree = cargo_tree(&args).expect("run cargo tree");
        let names: Vec<&str> = parse(&tree).into_iter().map(|(_, name)| name).collect();
        assert_eq!(names[0], package, "unexpected graph");
        // Not `rusqlite`: the spike of harvey-ffi has it.
        assert!(!names.contains(&"harvey-backup"), "{package}");
    }
}

#[test]
fn the_widget_bridge_reaches_no_database_crate() {
    let args = [
        "-p",
        "harvey-swift-bridge",
        "--all-features",
        "-e",
        "normal,build",
    ];
    let tree = cargo_tree(&args).expect("run cargo tree");
    let names: Vec<&str> = parse(&tree).into_iter().map(|(_, name)| name).collect();
    assert_eq!(names[0], "harvey-swift-bridge", "unexpected graph");
    for name in APP_ONLY.iter().chain(&["harvey-db", "harvey-core"]) {
        assert!(
            !names.contains(name),
            "{name} in the graph of the widget bridge"
        );
    }
}
