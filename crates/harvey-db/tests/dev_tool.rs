//! `harvey-db-dev create <dir>`: the development database `scripts/sqlx-prepare.sh` prepares queries against.

use std::process::{Command, Output};

use harvey_db::LATEST_SCHEMA_VERSION;

fn dev(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_harvey-db-dev"))
        .args(args)
        .output()
        .unwrap()
}

#[test]
fn create_makes_a_database_at_the_latest_version() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("dev");
    let out = dev(&["create", dir.to_str().unwrap()]);
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        LATEST_SCHEMA_VERSION.to_string()
    );
    assert!(dir.join("harvey.sqlite").is_file());

    // Idempotent: a second run finds it up to date.
    let again = dev(&["create", dir.to_str().unwrap()]);
    assert!(again.status.success(), "{again:?}");
    assert_eq!(again.stdout, out.stdout);
}

#[test]
fn bad_usage_exits_2_and_a_refused_dir_exits_1() {
    for args in [&[][..], &["create"], &["drop", "/x"], &["create", "a", "b"]] {
        let out = dev(args);
        assert_eq!(out.status.code(), Some(2), "{args:?}");
        assert!(String::from_utf8_lossy(&out.stderr).contains("usage:"));
    }
    // A file where the directory should be.
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("file");
    std::fs::write(&file, b"x").unwrap();
    let out = dev(&["create", file.to_str().unwrap()]);
    assert_eq!(out.status.code(), Some(1), "{out:?}");
    assert!(String::from_utf8_lossy(&out.stderr).starts_with("harvey-db-dev:"));
}
