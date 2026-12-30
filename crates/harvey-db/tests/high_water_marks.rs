//! `HighWaterMarks` (#65): format, never lowered, concurrent raises, corrupt file, permissions.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use harvey_db::time::UtcInstant;
use harvey_db::{DataDir, DbError, HighWaterMarks};
use serde_json::{Value, json};

const NOW: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_123);
const ASIDE: &str = "high-water-mark.json.corrupt-20260528T202640.123Z";

struct Env {
    tmp: tempfile::TempDir,
    marks: HighWaterMarks,
}

impl Env {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let marks = open(tmp.path());
        Self { tmp, marks }
    }

    fn dir(&self) -> PathBuf {
        self.tmp.path().join("Harvey")
    }

    fn file(&self) -> PathBuf {
        self.dir().join("high-water-mark.json")
    }

    fn put(&self, bytes: &[u8]) {
        fs::create_dir_all(self.dir()).unwrap();
        fs::write(self.file(), bytes).unwrap();
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&fs::read(self.file()).unwrap()).unwrap()
    }

    fn read(&self) -> Vec<(String, i64)> {
        self.marks.read(NOW).unwrap().into_iter().collect()
    }

    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.dir())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }
}

fn open(root: &Path) -> HighWaterMarks {
    HighWaterMarks::new(DataDir::from_path(root.join("Harvey")).unwrap())
}

fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

fn pairs(of: &[(&str, i64)]) -> Vec<(String, i64)> {
    of.iter().map(|(k, v)| ((*k).to_owned(), *v)).collect()
}

#[test]
fn a_missing_file_has_no_marks_and_is_not_created() {
    let env = Env::new();
    assert!(env.read().is_empty());
    assert!(!env.dir().exists());
}

#[test]
fn raise_writes_the_documented_format_owner_only() {
    let env = Env::new();
    let all = env
        .marks
        .raise(&[("matter/2026", 12), ("invoice:a-b_c.d", 0)], NOW);
    let expected = pairs(&[("invoice:a-b_c.d", 0), ("matter/2026", 12)]);
    assert_eq!(all.unwrap().into_iter().collect::<Vec<_>>(), expected);
    assert_eq!(env.read(), expected);
    assert_eq!(
        env.json(),
        json!({ "version": 1, "marks": { "matter/2026": 12, "invoice:a-b_c.d": 0 } })
    );
    assert_eq!(mode(&env.dir()), 0o700);
    assert_eq!(mode(&env.file()), 0o600);
    assert_eq!(mode(&env.dir().join("high-water-mark.lock")), 0o600);
    assert_eq!(
        env.names(),
        ["high-water-mark.json", "high-water-mark.lock"]
    );
}

#[test]
fn a_mark_never_goes_down() {
    let env = Env::new();
    env.marks.raise(&[("a", 5), ("b", 5)], NOW).unwrap();
    let all = env
        .marks
        .raise(&[("a", 4), ("b", 6), ("b", 2), ("c", 1)], NOW);
    let expected = pairs(&[("a", 5), ("b", 6), ("c", 1)]);
    assert_eq!(all.unwrap().into_iter().collect::<Vec<_>>(), expected);
    assert_eq!(env.read(), expected);
}

#[test]
fn a_raise_that_moves_nothing_does_not_write() {
    let env = Env::new();
    env.marks.raise(&[], NOW).unwrap();
    assert!(!env.file().exists());
    env.put(br#"{"version":1,"marks":{"a":5}}"#);
    env.marks.raise(&[("a", 5), ("a", 3)], NOW).unwrap();
    assert_eq!(
        fs::read(env.file()).unwrap(),
        br#"{"version":1,"marks":{"a":5}}"#
    );
}

#[test]
fn bad_keys_and_values_are_refused_whole_and_not_repeated() {
    let env = Env::new();
    for key in ["", "Jeanne", "a b", "é", "a\n", "a\\b"] {
        let e = env.marks.raise(&[("ok", 1), (key, 1)], NOW).unwrap_err();
        assert_eq!(e, DbError::Other("hwm.key"), "{key:?}");
    }
    let e = env.marks.raise(&[("ok", 1), ("a", -7)], NOW).unwrap_err();
    assert_eq!(e, DbError::Other("hwm.value"));
    assert!(!env.dir().exists());
    let debug = format!("{:?}", env.marks);
    assert!(!debug.contains(env.tmp.path().to_str().unwrap()), "{debug}");
}

#[test]
fn unknown_fields_and_a_higher_version_are_kept() {
    let env = Env::new();
    env.put(br#"{ "version": 2, "note": [1], "marks": { "a": 1 } }"#);
    env.marks.raise(&[("a", 2)], NOW).unwrap();
    assert_eq!(
        env.json(),
        json!({ "version": 2, "note": [1], "marks": { "a": 2 } })
    );
}

#[test]
fn a_corrupt_file_is_moved_aside_and_the_marks_restart() {
    let bad: [&[u8]; 9] = [
        b"",
        b"{ not json",
        b"[1]",
        b"{\"version\": 1}",
        b"{\"marks\": [1]}",
        b"{\"marks\": {\"a\": \"5\"}}",
        b"{\"marks\": {\"a\": -5}}",
        b"{\"marks\": {\"a\": 9223372036854775808}}",
        b"{\"marks\": {\"Jeanne Dupont\": 5}}",
    ];
    for bytes in bad {
        for raise in [false, true] {
            let env = Env::new();
            env.put(bytes);
            if raise {
                let all = env.marks.raise(&[("b", 3)], NOW).unwrap();
                assert_eq!(all.into_iter().collect::<Vec<_>>(), pairs(&[("b", 3)]));
                assert_eq!(env.read(), pairs(&[("b", 3)]));
            } else {
                assert!(env.read().is_empty());
                assert!(!env.file().exists());
            }
            assert_eq!(fs::read(env.dir().join(ASIDE)).unwrap(), bytes);
        }
    }
}

#[test]
fn an_unreadable_file_is_an_error_and_stays() {
    let env = Env::new();
    env.marks.raise(&[("a", 5)], NOW).unwrap();
    fs::set_permissions(env.file(), fs::Permissions::from_mode(0o000)).unwrap();
    let read = env.marks.read(NOW);
    let raise = env.marks.raise(&[("a", 6)], NOW);
    fs::set_permissions(env.file(), fs::Permissions::from_mode(0o600)).unwrap();
    assert!(matches!(read, Err(DbError::Io(_))), "{read:?}");
    assert!(matches!(raise, Err(DbError::Io(_))), "{raise:?}");
    assert_eq!(env.read(), pairs(&[("a", 5)]));
}

#[test]
fn a_failed_write_keeps_the_previous_file() {
    let env = Env::new();
    env.marks.raise(&[("a", 5)], NOW).unwrap();
    fs::set_permissions(env.dir(), fs::Permissions::from_mode(0o500)).unwrap();
    let raise = env.marks.raise(&[("a", 6)], NOW);
    fs::set_permissions(env.dir(), fs::Permissions::from_mode(0o700)).unwrap();
    assert!(matches!(raise, Err(DbError::Io(_))), "{raise:?}");
    assert_eq!(env.read(), pairs(&[("a", 5)]));
}

#[test]
fn a_lock_that_stays_taken_ends_in_busy() {
    let env = Env::new();
    env.marks.raise(&[("a", 5)], NOW).unwrap();
    let lock = fs::File::open(env.dir().join("high-water-mark.lock")).unwrap();
    lock.lock().unwrap();
    assert_eq!(env.marks.raise(&[("a", 6)], NOW), Err(DbError::Busy));
    // A read of a good file does not need the lock.
    assert_eq!(env.read(), pairs(&[("a", 5)]));
    lock.unlock().unwrap();
    env.marks.raise(&[("a", 6)], NOW).unwrap();
}

// ---- Raising together ----

const CHILD_ROOT: &str = "HARVEY_DB_TEST_HWM_ROOT";
const CHILD_ID: &str = "HARVEY_DB_TEST_HWM_ID";
const ROUNDS: i64 = 25;

/// Raises a key of its own and a shared one, `ROUNDS` times: a lost update of either is seen at once by the owner, or
/// at the end.
fn raise_rounds(root: &Path, id: i64) {
    let marks = open(root);
    let own = format!("own/{id}");
    let mut shared = 0;
    for n in 1..=ROUNDS {
        // The writers' shared values interleave, so many of these raises are below the mark.
        let all = marks
            .raise(&[(&own, n), ("shared", n * 10 + id)], NOW)
            .unwrap();
        assert_eq!(all[&own], n);
        assert!(all["shared"] >= shared.max(n * 10 + id));
        shared = all["shared"];
    }
}

fn assert_all_raised(env: &Env, ids: std::ops::Range<i64>) {
    let marks = env.marks.read(NOW).unwrap();
    assert_eq!(marks["shared"], ROUNDS * 10 + ids.end - 1);
    for id in ids {
        assert_eq!(marks[&format!("own/{id}")], ROUNDS);
    }
}

#[test]
fn threads_raising_together_lose_nothing() {
    let env = Env::new();
    std::thread::scope(|s| {
        for id in 0..4 {
            let root = env.tmp.path();
            s.spawn(move || raise_rounds(root, id));
        }
    });
    assert_all_raised(&env, 0..4);
    assert_eq!(
        env.names(),
        ["high-water-mark.json", "high-water-mark.lock"]
    );
}

#[test]
#[ignore = "run by processes_raising_together_lose_nothing, in a child process"]
fn child_raises() {
    let (Some(root), Ok(id)) = (std::env::var_os(CHILD_ROOT), std::env::var(CHILD_ID)) else {
        return;
    };
    raise_rounds(Path::new(&root), id.parse().unwrap());
}

#[test]
fn processes_raising_together_lose_nothing() {
    let env = Env::new();
    let children: Vec<_> = (0..3)
        .map(|id| {
            Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "child_raises", "--ignored"])
                .env(CHILD_ROOT, env.tmp.path())
                .env(CHILD_ID, id.to_string())
                .spawn()
                .unwrap()
        })
        .collect();
    for mut child in children {
        assert!(child.wait().unwrap().success());
    }
    assert_all_raised(&env, 0..3);
}
