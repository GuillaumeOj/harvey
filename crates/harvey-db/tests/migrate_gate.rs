//! Only Harvey.app may migrate: `harvey-db/migrate` is in the feature graph of `harvey-app` and absent from those of
//! `harvey-mcp`, `harvey-ffi` and `harvey-bench`. A workspace build unifies features, so this reads each package's
//! own graph (normal and build edges: what ships) with `cargo tree`.

use std::process::Command;

fn enables_migrate(package: &str) -> bool {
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
        .any(|l| l.contains("harvey-db feature \"migrate\""))
}

#[test]
fn only_the_app_enables_migrate() {
    assert!(
        enables_migrate("harvey-app"),
        "harvey-app must enable harvey-db/migrate"
    );
    for package in ["harvey-mcp", "harvey-ffi", "harvey-bench"] {
        assert!(
            !enables_migrate(package),
            "{package} must not enable harvey-db/migrate"
        );
    }
}
