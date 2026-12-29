//! Against the real Foundation, on temp folders. iCloud Drive and external disks are for the manual checklist.

use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Instant;
use std::{fs, thread};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{AnyThread, DefinedClass, define_class, msg_send};
use objc2_foundation::{
    NSFileCoordinator, NSFileCoordinatorWritingOptions, NSFilePresenter, NSOperationQueue,
};
use tempfile::TempDir;

use super::*;
use crate::destination::write::{Source, Step};
use crate::destination::{BackupName, Destination, DestinationError};
use crate::hash::sha256_hex;

const CONTENT: &[u8] = b"an encrypted backup";
const NAME: &str = "Harvey-20261202-003045.harvey-backup";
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
    off_main(|| {
        MacPlatform::new().coordinate_writing(folder, limit, &mut |folder, _| write(folder))
    })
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
        let path = self.root.path().join("source");
        let sha256 = sha256_hex(CONTENT);
        let source = Source {
            path: &path,
            size: CONTENT.len() as u64,
            sha256: &sha256,
        };
        let name: BackupName = NAME.parse().unwrap();
        off_main(|| self.destination.write_source(&source, &name, observer))
            .map(|name| name.file_name())
    }

    fn entries(&self) -> Vec<String> {
        fs::read_dir(self.folder())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect()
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

struct Watch {
    folder: PathBuf,
    queue: Retained<NSOperationQueue>,
    moves: Mutex<mpsc::Sender<[PathBuf; 2]>>,
}

define_class!(
    // SAFETY: `NSObject` has no rule for its subclasses, and `Watcher` does not implement `Drop`.
    #[unsafe(super(NSObject))]
    #[ivars = Watch]
    struct Watcher;

    #[allow(unsafe_code, reason = "protocols are unsafe to implement")]
    // SAFETY: `NSObjectProtocol` has no rule of its own.
    unsafe impl NSObjectProtocol for Watcher {}

    #[allow(unsafe_code, reason = "protocols are unsafe to implement")]
    // SAFETY: the signatures are those of the protocol, and the ivars may be used from the threads of `queue`.
    unsafe impl NSFilePresenter for Watcher {
        #[unsafe(method_id(presentedItemURL))]
        fn presented_item_url(&self) -> Option<Retained<NSURL>> {
            NSURL::from_directory_path(&self.ivars().folder)
        }

        #[unsafe(method_id(presentedItemOperationQueue))]
        fn presented_item_operation_queue(&self) -> Retained<NSOperationQueue> {
            self.ivars().queue.clone()
        }

        #[unsafe(method(presentedSubitemAtURL:didMoveToURL:))]
        fn presented_subitem_did_move(&self, from: &NSURL, to: &NSURL) {
            let paths = [from, to].map(|url| url.to_file_path().unwrap());
            let _ = self.ivars().moves.lock().unwrap().send(paths);
        }
    }
);

#[test]
fn a_program_that_watches_the_folder_learns_the_final_name() {
    let backups = Backups::new();
    fs::write(backups.folder().join(NAME), "older").unwrap();
    let (moves, moved) = mpsc::channel();
    let watcher = Watcher::alloc().set_ivars(Watch {
        folder: real(backups.folder()),
        queue: NSOperationQueue::new(),
        moves: Mutex::new(moves),
    });
    // SAFETY: the designated initialiser of `NSObject`.
    #[allow(unsafe_code, reason = "a message to super")]
    let watcher: Retained<Watcher> = unsafe { msg_send![super(watcher), init] };
    let presenter = ProtocolObject::from_ref(&*watcher);
    NSFileCoordinator::addFilePresenter(presenter);
    let written = backups.write(&|_, _| {});
    let seen = moved.recv_timeout(PATIENT);
    NSFileCoordinator::removeFilePresenter(presenter);

    // One move only: the first name was taken.
    let written = written.unwrap();
    assert_eq!(written, "Harvey-20261202-003045-2.harvey-backup");
    let [from, to] = seen.unwrap();
    assert!(from.extension().is_some_and(|e| e == "partial"));
    assert_eq!(to.file_name().unwrap(), written.as_str());
    assert!(moved.try_recv().is_err());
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
fn icloud_drive_is_a_place() {
    let home = tempfile::tempdir().unwrap();
    let drive = home.path().join("Library/Mobile Documents");
    let folder = drive.join("com~apple~CloudDocs/Harvey Backups");
    fs::create_dir_all(&folder).unwrap();
    let link = home.path().join("link");
    std::os::unix::fs::symlink(&folder, &link).unwrap();
    for inside in [&folder, &drive, &link, &folder.join("gone")] {
        assert!(is_in_icloud_drive(inside, home.path()));
    }
    for outside in ["Library", "Library/Mobile Documents 2", "gone"] {
        assert!(!is_in_icloud_drive(&home.path().join(outside), home.path()));
    }
}

#[test]
fn download_states() {
    let unasked = || unreachable!("only for a file that is not here");
    assert_eq!(download_state(false, unasked), DownloadState::Local);
    assert_eq!(download_state(true, || true), DownloadState::Downloading);
    assert_eq!(download_state(true, || false), DownloadState::Evicted);
}
