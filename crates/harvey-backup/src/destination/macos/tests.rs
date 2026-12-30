//! Against the real Foundation, on temp folders. iCloud Drive and external disks are for the manual checklist.

use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
use std::path::PathBuf;
use std::sync::{Arc, mpsc};
use std::time::Instant;
use std::{fs, thread};

use block2::RcBlock;
use objc2_foundation::{NSFileCoordinator, NSFileCoordinatorWritingOptions};
use tempfile::TempDir;

use super::*;
use crate::destination::tests::{CONTENT, NAME, entries, write_content};
use crate::destination::write::Step;
use crate::destination::{Destination, DestinationError};
use crate::hash::sha256_hex;

/// Long enough for a loaded machine.
const PATIENT: Duration = Duration::from_secs(30);

/// With `--test-threads=1` the tests run on the main thread, where coordination is refused.
fn off_main<T: Send>(test: impl FnOnce() -> T + Send) -> T {
    thread::scope(|scope| scope.spawn(test).join()).unwrap_or_else(|panic| resume_unwind(panic))
}

/// The real path: `/var` is a link on macOS, and Foundation may give either form.
fn real(path: &Path) -> PathBuf {
    path.canonicalize().unwrap()
}

fn coordinate(
    folder: &Path,
    limit: Duration,
    mut write: impl FnMut(&Path) + Send,
) -> Result<(), CoordinationError> {
    off_main(|| MacPlatform::new().coordinate_writing(folder, limit, &mut |folder| write(folder)))
}

/// Runs `during` while another program would be writing to `folder`.
fn while_busy(folder: &Path, during: impl FnOnce()) {
    let (entered, is_entered) = mpsc::channel();
    let (leave, may_leave) = mpsc::channel::<()>();
    thread::scope(|scope| {
        scope.spawn(move || {
            let accessor = RcBlock::new(|_| {
                entered.send(()).unwrap();
                let _ = may_leave.recv();
            });
            NSFileCoordinator::new().coordinateWritingItemAtURL_options_error_byAccessor(
                &NSURL::from_directory_path(folder).unwrap(),
                NSFileCoordinatorWritingOptions::empty(),
                None,
                &accessor,
            );
        });
        is_entered.recv_timeout(PATIENT).unwrap();
        // Dropped on a panic too, else the scope would wait for ever.
        let _leave = leave;
        during();
    });
}

struct Backups {
    root: TempDir,
    destination: Destination,
}

impl Backups {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("backups");
        fs::create_dir(&folder).unwrap();
        fs::write(root.path().join("source"), CONTENT).unwrap();
        let destination = Destination {
            folder,
            bookmark_is_stale: false,
            platform: Arc::new(MacPlatform::new()),
        };
        Self { root, destination }
    }

    fn folder(&self) -> &Path {
        self.destination.path()
    }

    fn write(&self, observer: &(dyn Fn(Step, &Path) + Sync)) -> Result<String, DestinationError> {
        let source = self.root.path().join("source");
        let sha256 = sha256_hex(CONTENT);
        off_main(|| write_content(&self.destination, &source, &sha256, observer))
    }

    fn entries(&self) -> Vec<String> {
        entries(self.folder())
    }
}

#[test]
fn a_coordinated_backup() {
    let backups = Backups::new();
    assert_eq!(backups.write(&|_, _| {}).unwrap(), NAME);
    assert_eq!(fs::read(backups.folder().join(NAME)).unwrap(), CONTENT);
    assert_eq!(backups.entries(), [NAME]);
}

#[test]
fn an_error_in_the_accessor_is_reported_and_frees_the_folder() {
    let backups = Backups::new();
    let failed = backups.write(&|step, path| {
        if step == Step::Copied {
            fs::remove_file(path).unwrap();
        }
    });
    assert_eq!(failed, Err(DestinationError::WriteFailed));
    assert!(backups.entries().is_empty());
    backups.write(&|_, _| {}).unwrap();
}

#[test]
fn a_panic_in_the_accessor_goes_through_and_frees_the_folder() {
    let backups = Backups::new();
    let panics = AssertUnwindSafe(|| backups.write(&|_, _| panic!("expected by the test")));
    assert!(catch_unwind(panics).is_err());
    assert!(backups.entries().is_empty());
    backups.write(&|_, _| {}).unwrap();
}

#[test]
fn the_accessor_gets_the_folder() {
    let folder = tempfile::tempdir().unwrap();
    let mut seen = Vec::new();
    coordinate(folder.path(), PATIENT, |folder| seen.push(real(folder))).unwrap();
    assert_eq!(seen, [real(folder.path())]);
}

#[test]
fn a_busy_folder_is_given_up() {
    let folder = tempfile::tempdir().unwrap();
    let limit = Duration::from_millis(300);
    while_busy(folder.path(), || {
        let before = Instant::now();
        let result = coordinate(folder.path(), limit, |_| panic!("must not run"));
        assert_eq!(result, Err(CoordinationError::TimedOut));
        assert!((limit..PATIENT).contains(&before.elapsed()));
    });
    coordinate(folder.path(), PATIENT, |_| {}).unwrap();
}

#[test]
fn a_limit_that_expires_as_the_write_starts() {
    let folder = tempfile::tempdir().unwrap();
    // From "far too short" to "about when the coordinator answers".
    for micros in (0..200).map(|step| step * 25) {
        let mut runs = 0;
        let result = coordinate(folder.path(), Duration::from_micros(micros), |_| {
            runs += 1;
            // Past the limit, which is for the wait only.
            thread::sleep(Duration::from_millis(1));
        });
        match result {
            Ok(()) => assert_eq!(runs, 1, "{micros} µs"),
            Err(error) => assert_eq!(
                (runs, error),
                (0, CoordinationError::TimedOut),
                "{micros} µs"
            ),
        }
    }
}

#[test]
fn a_folder_without_a_url_is_a_failure() {
    for bad in ["", "a\0b"] {
        let result = coordinate(Path::new(bad), PATIENT, |_| panic!("must not run"));
        assert_eq!(result, Err(CoordinationError::Failed));
    }
}

#[test]
fn a_taken_name_is_left_alone() {
    let backups = Backups::new();
    fs::write(backups.folder().join(NAME), "older").unwrap();
    let written = backups.write(&|_, _| {}).unwrap();
    assert_eq!(written, "Harvey-20261202-003045-2.harvey-backup");
    assert_eq!(fs::read(backups.folder().join(NAME)).unwrap(), b"older");
    assert_eq!(fs::read(backups.folder().join(&written)).unwrap(), CONTENT);
    assert_eq!(backups.entries(), [written.as_str(), NAME]);
}

#[test]
fn a_bookmark_survives_a_rename() {
    let root = tempfile::tempdir().unwrap();
    let mac = MacPlatform::new();
    let [old, new] = ["Sauvegardes été", "elsewhere"].map(|name| root.path().join(name));
    fs::create_dir(&old).unwrap();
    let bookmark = mac.create_bookmark(&old).unwrap();
    let found = mac.resolve_bookmark(&bookmark).unwrap();
    assert_eq!((real(&found.path), found.stale), (real(&old), false));

    fs::rename(&old, &new).unwrap();
    let found = mac.resolve_bookmark(&bookmark).unwrap();
    assert_eq!((real(&found.path), found.stale), (real(&new), true));
    // A fresh one is not out of date.
    let fresh = mac.create_bookmark(&found.path).unwrap();
    assert!(!mac.resolve_bookmark(&fresh).unwrap().stale);

    fs::remove_dir(&new).unwrap();
    assert_eq!(mac.resolve_bookmark(&bookmark), None);
    assert_eq!(mac.create_bookmark(&new), None);
}

#[test]
fn what_is_no_bookmark_leads_nowhere() {
    let mac = MacPlatform::new();
    for data in [&b""[..], b"garbage"] {
        assert_eq!(mac.resolve_bookmark(data), None);
    }
    assert_eq!(mac.create_bookmark(Path::new("")), None);
}

#[test]
fn the_facts_of_a_temp_folder() {
    let folder = tempfile::tempdir().unwrap();
    let mac = MacPlatform::new();
    assert!(mac.available_space(folder.path()).unwrap() > 0);
    assert!(free_space(folder.path()).unwrap() > 0);
    assert_eq!(mac.folder_kind(folder.path()), FolderKind::Local);
    let file = folder.path().join(NAME);
    fs::write(&file, CONTENT).unwrap();
    assert_eq!(mac.download_state(&file), DownloadState::Local);
}

#[test]
fn a_folder_that_is_gone_has_no_facts() {
    let root = tempfile::tempdir().unwrap();
    let mac = MacPlatform::new();
    for gone in [root.path().join("gone"), PathBuf::new(), "a\0b".into()] {
        assert_eq!(mac.available_space(&gone), None);
        assert_eq!(mac.folder_kind(&gone), FolderKind::External);
        assert_eq!(mac.download_state(&gone), DownloadState::Local);
    }
}

#[test]
fn unknown_space_stays_unknown() {
    // The system's figure is 0 where it is not supported.
    assert_eq!(larger_space(Some(0), None), None);
    assert_eq!(larger_space(None, None), None);
    assert_eq!(larger_space(Some(0), Some(7)), Some(7));
    assert_eq!(larger_space(None, Some(0)), Some(0));
    assert_eq!(larger_space(Some(9), Some(7)), Some(9));
    assert_eq!(larger_space(Some(9), None), Some(9));
}

#[test]
fn download_states() {
    let unasked = || unreachable!("only for a file that is not here");
    assert_eq!(download_state(false, unasked), DownloadState::Local);
    assert_eq!(download_state(true, || true), DownloadState::Downloading);
    assert_eq!(download_state(true, || false), DownloadState::Evicted);
}
