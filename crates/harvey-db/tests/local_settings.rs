//! `LocalSettingsFile` (#37): format, atomic write, permissions, corrupt file, unknown fields, missing file.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use harvey_db::time::UtcInstant;
use harvey_db::{DbError, LocalSettingsFile};
use serde_json::{Map, Value, json};

const NOW: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_123);

fn map(v: Value) -> Map<String, Value> {
    let Value::Object(m) = v else {
        panic!("not an object")
    };
    m
}

fn read_json(path: &Path) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}

fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn missing_file_is_an_empty_map_and_creates_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("Harvey");
    let file = LocalSettingsFile::new(dir.join("local.json"));
    assert_eq!(file.path(), dir.join("local.json"));
    assert!(file.load(NOW).unwrap().is_empty());
    assert!(!dir.exists());
}

#[test]
fn save_then_load_round_trips_with_the_documented_format() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    let file = LocalSettingsFile::new(&path);
    let values = map(json!({ "ui.window_state": { "sidebar_collapsed": true }, "a.b": 3 }));
    file.save(&values).unwrap();
    assert_eq!(read_json(&path), json!({ "version": 1, "values": values }));
    assert_eq!(file.load(NOW).unwrap(), values);
}

#[test]
fn write_is_atomic_and_leaves_no_temp_file() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    let file = LocalSettingsFile::new(&path);
    for i in 0..5 {
        file.save(&map(json!({ "k.n": i, "k.text": "x".repeat(10_000) })))
            .unwrap();
        // Complete JSON every time, and only the file itself in the directory.
        assert_eq!(read_json(&path)["values"]["k.n"], json!(i));
        assert_eq!(names(tmp.path()), ["local.json"]);
    }
}

#[test]
fn file_is_0600_and_a_created_dir_is_0700() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("nested").join("Harvey");
    let path = dir.join("local.json");
    LocalSettingsFile::new(&path)
        .save(&map(json!({ "a.b": true })))
        .unwrap();
    assert_eq!(mode(&path), 0o600);
    assert_eq!(mode(&dir), 0o700);
    assert_eq!(mode(dir.parent().unwrap()), 0o700);
}

#[test]
fn corrupt_file_is_moved_aside_and_read_as_empty() {
    for bad in [
        &b"{ not json"[..],
        b"[1, 2]",
        b"{\"version\": 1, \"values\": [1]}",
        b"\xff\xfe",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("local.json");
        fs::write(&path, bad).unwrap();
        let file = LocalSettingsFile::new(&path);
        assert!(file.load(NOW).unwrap().is_empty());
        let aside = tmp.path().join("local.json.corrupt-20260528T202640.123Z");
        assert_eq!(NOW.to_string(), "2026-05-28T20:26:40.123Z");
        assert_eq!(fs::read(&aside).unwrap(), bad, "original bytes kept");
        assert!(!path.exists());
        // The next save starts a fresh file next to the kept one.
        file.save(&map(json!({ "a.b": 1 }))).unwrap();
        assert_eq!(
            read_json(&path),
            json!({ "version": 1, "values": { "a.b": 1 } })
        );
        assert!(aside.exists());
    }
}

#[test]
fn a_file_without_values_is_empty_but_not_corrupt() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    fs::write(&path, br#"{ "version": 1, "note": "kept" }"#).unwrap();
    let file = LocalSettingsFile::new(&path);
    assert!(file.load(NOW).unwrap().is_empty());
    assert_eq!(names(tmp.path()), ["local.json"]);
    file.save(&map(json!({ "a.b": 2 }))).unwrap();
    assert_eq!(
        read_json(&path),
        json!({ "version": 1, "note": "kept", "values": { "a.b": 2 } })
    );
}

#[test]
fn unknown_keys_top_level_fields_and_a_higher_version_are_kept() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    fs::write(
        &path,
        serde_json::to_vec(&json!({
            "version": 2,
            "written_by": "a newer Harvey",
            "values": { "future.key": [1, 2], "a.b": false },
        }))
        .unwrap(),
    )
    .unwrap();
    let file = LocalSettingsFile::new(&path);
    let mut values = file.load(NOW).unwrap();
    assert_eq!(values, map(json!({ "future.key": [1, 2], "a.b": false })));
    values.insert("a.b".to_owned(), json!(true));
    file.save(&values).unwrap();
    assert_eq!(
        read_json(&path),
        json!({
            "version": 2,
            "written_by": "a newer Harvey",
            "values": { "future.key": [1, 2], "a.b": true },
        })
    );
}

#[test]
fn an_invalid_version_is_rewritten_as_1() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    fs::write(&path, br#"{ "version": "x", "values": {} }"#).unwrap();
    LocalSettingsFile::new(&path).save(&Map::new()).unwrap();
    assert_eq!(read_json(&path), json!({ "version": 1, "values": {} }));
}

#[test]
fn a_leftover_temp_file_never_breaks_load() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    let file = LocalSettingsFile::new(&path);
    file.save(&map(json!({ "a.b": 1 }))).unwrap();
    // A crashed save from another run: a truncated temp file.
    fs::write(tmp.path().join("local.json.tmp-1-0"), b"{ \"vers").unwrap();
    assert_eq!(file.load(NOW).unwrap(), map(json!({ "a.b": 1 })));
    file.save(&map(json!({ "a.b": 2 }))).unwrap();
    assert_eq!(file.load(NOW).unwrap(), map(json!({ "a.b": 2 })));
}

#[test]
fn a_leftover_temp_file_with_this_pid_never_breaks_save() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    let file = LocalSettingsFile::new(&path);
    // A crashed run that had this pid (pid reuse) left temp files with every low counter.
    for n in 0..64 {
        fs::write(
            tmp.path()
                .join(format!("local.json.tmp-{}-{n}", std::process::id())),
            b"{ \"vers",
        )
        .unwrap();
    }
    file.save(&map(json!({ "a.b": 1 }))).unwrap();
    assert_eq!(file.load(NOW).unwrap(), map(json!({ "a.b": 1 })));
}

#[test]
fn save_into_a_read_only_dir_fails_and_keeps_the_previous_file() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    let file = LocalSettingsFile::new(&path);
    file.save(&map(json!({ "a.b": 1 }))).unwrap();
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o500)).unwrap();
    let err = file.save(&map(json!({ "a.b": 2 })));
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o700)).unwrap();
    assert!(matches!(err, Err(DbError::Io(_))), "{err:?}");
    assert_eq!(file.load(NOW).unwrap(), map(json!({ "a.b": 1 })));
    assert_eq!(names(tmp.path()), ["local.json"]);
}

#[test]
fn a_corrupt_file_that_cannot_be_moved_aside_is_an_io_error() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    fs::write(&path, b"garbage").unwrap();
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o500)).unwrap();
    let err = LocalSettingsFile::new(&path).load(NOW);
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o700)).unwrap();
    assert!(matches!(err, Err(DbError::Io(_))), "{err:?}");
    assert!(path.exists());
}

#[test]
fn an_unreadable_file_is_moved_aside_too() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("local.json");
    fs::write(&path, br#"{ "version": 1, "values": {} }"#).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
    assert!(LocalSettingsFile::new(&path).load(NOW).unwrap().is_empty());
    assert_eq!(
        names(tmp.path()),
        ["local.json.corrupt-20260528T202640.123Z"]
    );
}
