use std::os::unix::fs::{PermissionsExt, symlink};
use std::sync::Mutex;

use tempfile::TempDir;

use super::write::Step;
use super::*;
use crate::hash::sha256_hex;

pub(super) const CONTENT: &[u8] = b"an encrypted backup";
pub(super) const NAME: &str = "Harvey-20261202-003045.harvey-backup";
pub(super) const SECOND: &str = "Harvey-20261202-003045-2.harvey-backup";
const LEFTOVER: &str = ".Harvey-0190a5c0-0000-7000-8000-00000000000a.partial";

struct Fixture {
    root: TempDir,
    data: DataDir,
    local: LocalDir,
    platform: Arc<FakePlatform>,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        for dir in ["data", "local", "backups"] {
            fs::create_dir(root.path().join(dir)).unwrap();
        }
        fs::write(root.path().join("source"), CONTENT).unwrap();
        Self {
            data: DataDir::from_path(root.path().join("data")).unwrap(),
            local: LocalDir::from_path(root.path().join("local")).unwrap(),
            root,
            platform: Arc::new(FakePlatform::new()),
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.root.path().join(name)
    }

    fn backups(&self) -> PathBuf {
        self.path("backups")
    }

    fn choose(&self, folder: PathBuf) -> Result<Destination, DestinationError> {
        Destination::choose(folder, &self.data, &self.local, self.platform.clone())
    }

    fn resolve(&self, bookmark: Option<&[u8]>) -> Result<Destination, DestinationError> {
        let stored = self.backups();
        Destination::resolve(
            stored,
            bookmark,
            &self.data,
            &self.local,
            self.platform.clone(),
        )
    }

    fn destination(&self) -> Destination {
        self.resolve(None).unwrap()
    }

    fn odd_destination(&self, odd: Odd) -> Destination {
        Destination {
            folder: self.backups(),
            bookmark_is_stale: false,
            platform: Arc::new(odd),
        }
    }

    fn write(&self) -> Result<String, DestinationError> {
        self.write_observed(&|_, _| {})
    }

    fn write_observed(&self, observer: write::Observer<'_>) -> Result<String, DestinationError> {
        self.write_expecting(&sha256_hex(CONTENT), observer)
    }

    fn write_expecting(
        &self,
        sha256: &str,
        observer: write::Observer<'_>,
    ) -> Result<String, DestinationError> {
        write_content(&self.destination(), &self.path("source"), sha256, observer)
    }

    fn entries(&self) -> Vec<String> {
        entries(&self.backups())
    }
}

/// Writes `source`, which holds [`CONTENT`], under [`NAME`] and returns the file name used.
pub(super) fn write_content(
    destination: &Destination,
    source: &Path,
    sha256: &str,
    observer: write::Observer<'_>,
) -> Result<String, DestinationError> {
    let source = Source {
        path: source,
        size: CONTENT.len() as u64,
        sha256,
    };
    destination
        .write_source(&source, &NAME.parse().unwrap(), observer)
        .map(|name| name.file_name())
}

pub(super) fn entries(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

fn set_mode(path: &Path, mode: u32) {
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

/// Root (some containers) ignores the mode: such a machine cannot test a read-only folder.
fn modes_are_enforced(read_only: &Path) -> bool {
    fs::write(read_only.join("probe"), "").is_err()
}

#[test]
fn the_steps_of_a_write() {
    let fx = Fixture::new();
    let seen = Mutex::new(Vec::new());
    let name = fx
        .write_observed(&|step, path| {
            let mode = fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!((fs::read(path).unwrap(), mode), (CONTENT.to_vec(), 0o600));
            seen.lock().unwrap().push((step, fx.entries()));
        })
        .unwrap();
    assert_eq!(name, NAME);
    let seen = seen.into_inner().unwrap();
    // Never a valid name before the content is complete.
    assert_eq!(seen[0].0, Step::Copied);
    assert_eq!(seen[0].1.len(), 1);
    assert!(name::is_partial_name(seen[0].1[0].as_ref()));
    assert_eq!(seen[1], (Step::Renamed, vec![NAME.to_owned()]));
    assert_eq!(fx.entries(), [NAME]);
}

#[test]
fn a_crash_before_the_rename_leaves_no_backup_and_is_cleaned() {
    let fx = Fixture::new();
    // What a crash leaves: the guard never ran.
    fs::write(fx.backups().join(LEFTOVER), &CONTENT[..5]).unwrap();
    assert_eq!(fx.destination().list(), Ok(vec![]));
    fx.write().unwrap();
    assert_eq!(fx.entries(), [NAME]);
}

#[test]
fn only_partials_are_cleaned() {
    let fx = Fixture::new();
    let folder = fx.backups();
    let mut kept = vec![
        ".Harvey-notes.partial",
        ".DS_Store",
        "Harvey-20261202-003045.harvey-backup.partial",
        "Harvey-20250101-000000.harvey-backup",
        "report.pdf",
    ];
    for name in &kept {
        fs::write(folder.join(name), "mine").unwrap();
    }
    // The right name, but not a regular file.
    let directory = LEFTOVER.replace("0a.", "0b.");
    let link = LEFTOVER.replace("0a.", "0c.");
    fs::create_dir(folder.join(&directory)).unwrap();
    symlink(folder.join("report.pdf"), folder.join(&link)).unwrap();
    fx.write().unwrap();
    kept.extend([NAME, &directory, &link]);
    kept.sort_unstable();
    assert_eq!(fx.entries(), kept);
    assert_eq!(fs::read(folder.join("report.pdf")).unwrap(), b"mine");
}

#[test]
fn a_taken_name_is_never_replaced() {
    let fx = Fixture::new();
    fs::write(fx.backups().join(NAME), "older").unwrap();
    assert_eq!(fx.write().unwrap(), SECOND);
    let third = fx.write().unwrap();
    assert_eq!(third, "Harvey-20261202-003045-3.harvey-backup");
    assert_eq!(fs::read(fx.backups().join(NAME)).unwrap(), b"older");
    assert_eq!(fx.entries().len(), 3);
}

#[test]
fn a_missing_folder_is_not_created_again() {
    let fx = Fixture::new();
    fs::remove_dir(fx.backups()).unwrap();
    assert_eq!(fx.write(), Err(DestinationError::FolderUnreachable));
    assert_eq!(
        fx.destination().list(),
        Err(DestinationError::FolderUnreachable)
    );
    assert_eq!(fx.destination().health(), FolderHealth::Unreachable);
    assert!(!fx.backups().exists());
    // A file in its place.
    fs::write(fx.backups(), "x").unwrap();
    assert_eq!(fx.write(), Err(DestinationError::FolderUnreachable));
    assert_eq!(fx.destination().health(), FolderHealth::Unreachable);
}

#[test]
fn a_folder_that_goes_away_during_the_write() {
    let fx = Fixture::new();
    let unplug = |at: Step| {
        let fx = &fx;
        move |step: Step, _: &Path| {
            if step == at {
                fs::remove_dir_all(fx.backups()).unwrap();
            }
        }
    };
    for step in [Step::Copied, Step::Renamed] {
        let result = fx.write_observed(&unplug(step));
        assert_eq!(result, Err(DestinationError::FolderUnreachable), "{step:?}");
        fs::create_dir(fx.backups()).unwrap();
    }
}

#[test]
fn a_read_only_folder() {
    let fx = Fixture::new();
    assert_eq!(fx.destination().health(), FolderHealth::Ok);
    set_mode(&fx.backups(), 0o500);
    if modes_are_enforced(&fx.backups()) {
        assert_eq!(fx.write(), Err(DestinationError::FolderNotWritable));
        assert_eq!(fx.destination().health(), FolderHealth::Unreachable);
        let refused = fx.choose(fx.backups()).unwrap_err();
        assert_eq!(refused, DestinationError::FolderNotWritable);
    }
    set_mode(&fx.backups(), 0o700);
}

#[test]
fn a_full_disk_is_seen_before_the_write() {
    let fx = Fixture::new();
    fs::write(fx.backups().join(LEFTOVER), "x").unwrap();
    let size = CONTENT.len() as u64;
    fx.platform.set_available_space(Some(size - 1));
    let unexpected: write::Observer<'_> = &|_, _| panic!("nothing must be written");
    assert_eq!(
        fx.write_observed(unexpected),
        Err(DestinationError::DiskFull)
    );
    // The leftover went first: it may be what filled the disk.
    assert!(fx.entries().is_empty());
    fx.platform.set_available_space(Some(size));
    fx.write().unwrap();
}

#[test]
fn a_file_altered_before_the_verification_is_deleted() {
    let fx = Fixture::new();
    fs::write(fx.backups().join(NAME), "older").unwrap();
    let mut flipped = CONTENT.to_vec();
    flipped[3] ^= 1;
    for damaged in [&flipped[..], &CONTENT[..7], b""] {
        let result = fx.write_observed(&|step, path| {
            if step == Step::Renamed {
                fs::write(path, damaged).unwrap();
            }
        });
        assert_eq!(result, Err(DestinationError::VerificationFailed));
        assert_eq!(fx.entries(), [NAME]);
    }
    // Not even readable any more.
    let result = fx.write_observed(&|step, path| {
        if step == Step::Renamed {
            fs::remove_file(path).unwrap();
        }
    });
    assert_eq!(result, Err(DestinationError::VerificationFailed));
    let result = fx.write_expecting(&sha256_hex(b"something else"), &|_, _| {});
    assert_eq!(result, Err(DestinationError::VerificationFailed));
    assert_eq!(fx.entries(), [NAME]);
}

#[test]
fn a_failure_removes_the_partial() {
    let fx = Fixture::new();
    // The rename fails: the partial is gone.
    let result = fx.write_observed(&|_, path| fs::remove_file(path).unwrap());
    assert_eq!(result, Err(DestinationError::WriteFailed));
    // A source that opens but cannot be read.
    fs::remove_file(fx.path("source")).unwrap();
    fs::create_dir(fx.path("source")).unwrap();
    assert_eq!(fx.write(), Err(DestinationError::SourceUnreadable));
    fs::remove_dir(fx.path("source")).unwrap();
    assert_eq!(fx.write(), Err(DestinationError::SourceUnreadable));
    assert!(fx.entries().is_empty());
}

#[test]
fn a_panic_removes_the_partial() {
    let fx = Fixture::new();
    let write =
        std::panic::AssertUnwindSafe(|| fx.write_observed(&|_, _| panic!("expected by the test")));
    assert!(std::panic::catch_unwind(write).is_err());
    assert!(fx.entries().is_empty());
}

#[test]
fn coordination_failures() {
    let fx = Fixture::new();
    fx.platform
        .set_coordination_error(Some(CoordinationError::TimedOut));
    assert_eq!(fx.write(), Err(DestinationError::Busy));
    fx.platform
        .set_coordination_error(Some(CoordinationError::Failed));
    assert_eq!(fx.write(), Err(DestinationError::WriteFailed));
    assert!(fx.entries().is_empty());
    fx.platform.set_coordination_error(None);
    fx.write().unwrap();
}

/// Coordination that behaves badly.
#[derive(Debug)]
enum Odd {
    /// Succeeds without writing.
    Skip,
    /// Deletes the folder, then fails.
    Unplug,
    /// Another program moves the folder there during the wait, and the write gets the new path.
    MoveTo(PathBuf),
}

impl DestinationPlatform for Odd {
    fn coordinate_writing(
        &self,
        folder: &Path,
        limit: Duration,
        write: CoordinatedWrite<'_>,
    ) -> Result<(), CoordinationError> {
        assert_eq!(limit, Duration::from_secs(60));
        match self {
            Self::Skip => {}
            Self::Unplug => {
                fs::remove_dir(folder).unwrap();
                return Err(CoordinationError::Failed);
            }
            Self::MoveTo(to) => {
                fs::rename(folder, to).unwrap();
                write(to);
            }
        }
        Ok(())
    }

    fn create_bookmark(&self, _: &Path) -> Option<Vec<u8>> {
        None
    }

    fn resolve_bookmark(&self, _: &[u8]) -> Option<ResolvedBookmark> {
        None
    }

    fn available_space(&self, _: &Path) -> Option<u64> {
        None
    }

    fn folder_kind(&self, _: &Path) -> FolderKind {
        FolderKind::External
    }

    fn icloud_drive(&self) -> Option<PathBuf> {
        None
    }

    fn download_state(&self, _: &Path) -> DownloadState {
        DownloadState::Local
    }
}

#[test]
fn a_write_that_never_ran_is_a_failure() {
    let fx = Fixture::new();
    let source = Source {
        path: &fx.path("source"),
        size: 0,
        sha256: "",
    };
    for (odd, want) in [
        (Odd::Skip, DestinationError::WriteFailed),
        (Odd::Unplug, DestinationError::FolderUnreachable),
    ] {
        let result =
            fx.odd_destination(odd)
                .write_source(&source, &NAME.parse().unwrap(), &|_, _| {});
        assert_eq!(result, Err(want));
    }
}

#[test]
fn a_folder_moved_during_the_wait_is_followed_but_not_to_the_trash() {
    let fx = Fixture::new();
    fs::create_dir(fx.path(".Trash")).unwrap();
    let write_moved = |to: &str| {
        let destination = fx.odd_destination(Odd::MoveTo(fx.path(to)));
        write_content(
            &destination,
            &fx.path("source"),
            &sha256_hex(CONTENT),
            &|_, _| {},
        )
    };

    let refused = write_moved(".Trash/backups");
    assert_eq!(refused, Err(DestinationError::FolderUnreachable));
    assert!(entries(&fx.path(".Trash/backups")).is_empty());

    fs::create_dir(fx.backups()).unwrap();
    assert_eq!(write_moved("renamed"), Ok(NAME.to_owned()));
    assert_eq!(entries(&fx.path("renamed")), [NAME]);
}

#[test]
fn a_folder_is_chosen() {
    let fx = Fixture::new();
    let chosen = fx.choose(fx.backups()).unwrap();
    assert_eq!(chosen.path(), fx.backups());
    assert_eq!(chosen.kind(), FolderKind::Local);
    assert_eq!(chosen.health(), FolderHealth::Ok);
    assert!(fx.entries().is_empty(), "the test file is gone");
    let missing = fx.choose(fx.path("missing")).unwrap_err();
    assert_eq!(missing, DestinationError::FolderNotWritable);
    assert!(!fx.path("missing").exists());
}

#[test]
fn icloud_drive_itself_means_its_subfolder() {
    let fx = Fixture::new();
    let root = fx.path("CloudDocs");
    let subfolder = root.join("Harvey Backups");
    fs::create_dir(&root).unwrap();
    symlink(&root, fx.path("link")).unwrap();
    fx.platform.set_icloud_drive(&root);
    // Created the first time, then found, also through a link.
    for _ in 0..2 {
        assert_eq!(fx.choose(root.clone()).unwrap().path(), subfolder);
        assert_eq!(entries(&root), ["Harvey Backups"]);
        assert!(entries(&subfolder).is_empty());
    }
    let through_link = fx.choose(fx.path("link")).unwrap();
    assert_eq!(through_link.path(), fx.path("link/Harvey Backups"));

    // Another folder there is taken as it is.
    fs::create_dir(root.join("Mine")).unwrap();
    let mine = fx.choose(root.join("Mine")).unwrap();
    assert_eq!(mine.path(), root.join("Mine"));

    // Something else has the name.
    fs::remove_dir(&subfolder).unwrap();
    fs::write(&subfolder, "a file").unwrap();
    let refused = fx.choose(root).unwrap_err();
    assert_eq!(refused, DestinationError::FolderNotWritable);
}

#[test]
fn a_folder_is_chosen_while_a_backup_cleans_it() {
    let fx = Fixture::new();
    let folder = fx.backups();
    std::thread::scope(|scope| {
        let choices = scope.spawn(|| (0..2000).all(|_| fx.choose(fx.backups()).is_ok()));
        // The test file has the name of a partial, so a backup may delete it first.
        while !choices.is_finished() {
            write::delete_leftovers(&folder);
        }
        assert!(choices.join().unwrap());
    });
    assert!(fx.entries().is_empty());
}

#[test]
fn harvey_folders_are_refused() {
    let fx = Fixture::new();
    fs::create_dir(fx.path("data/inside")).unwrap();
    symlink(fx.path("data"), fx.path("link")).unwrap();
    for folder in [
        "data",
        "data/inside",
        "local",
        "link",
        "link/inside",
        "backups/../data",
    ] {
        let refused = fx.choose(fx.path(folder)).unwrap_err();
        assert_eq!(refused, DestinationError::FolderInContainer, "{folder}");
    }
    assert_eq!(entries(&fx.path("data")), ["inside"]);
}

#[test]
fn a_trash_is_refused() {
    let fx = Fixture::new();
    for folder in [".Trash", ".Trash/old", "disk/.Trashes/501/old", ".trash/x"] {
        fs::create_dir_all(fx.path(folder)).unwrap();
        let refused = fx.choose(fx.path(folder)).unwrap_err();
        assert_eq!(refused, DestinationError::FolderInTrash, "{folder}");
    }
    symlink(fx.path(".Trash/old"), fx.path("link")).unwrap();
    assert_eq!(
        fx.choose(fx.path("link")).unwrap_err(),
        DestinationError::FolderInTrash
    );
    fs::create_dir(fx.path("Trash")).unwrap();
    assert!(fx.choose(fx.path("Trash")).is_ok());
}

#[test]
fn a_moved_folder_is_followed_but_not_to_the_trash() {
    let fx = Fixture::new();
    let bookmark = fx.destination().bookmark().unwrap();
    let resolved = |fx: &Fixture| fx.resolve(Some(&bookmark)).map(|d| d.path().to_owned());
    assert_eq!(resolved(&fx), Ok(fx.backups()));

    fs::rename(fx.backups(), fx.path("renamed")).unwrap();
    fx.platform.set_moved(fx.backups(), fx.path("renamed"));
    assert_eq!(resolved(&fx), Ok(fx.path("renamed")));

    fs::create_dir(fx.path(".Trash")).unwrap();
    fs::rename(fx.path("renamed"), fx.path(".Trash/renamed")).unwrap();
    fx.platform
        .set_moved(fx.backups(), fx.path(".Trash/renamed"));
    assert_eq!(resolved(&fx), Err(DestinationError::FolderUnreachable));

    // Found, but the data is to be replaced.
    fs::rename(fx.path(".Trash/renamed"), fx.path("renamed")).unwrap();
    fx.platform.set_moved(fx.backups(), fx.path("renamed"));
    assert!(!fx.resolve(Some(&bookmark)).unwrap().bookmark_is_stale());
    fx.platform.set_stale_bookmarks(true);
    assert!(fx.resolve(Some(&bookmark)).unwrap().bookmark_is_stale());
    assert!(!fx.resolve(None).unwrap().bookmark_is_stale());

    // The bookmark leads nowhere: the stored path, missing or not.
    fx.platform.set_moved(fx.backups(), fx.path("gone"));
    let destination = fx.resolve(Some(&bookmark)).unwrap();
    assert_eq!(destination.path(), fx.backups());
    assert_eq!(destination.health(), FolderHealth::Unreachable);
    assert_eq!(destination.bookmark(), None);
    assert!(!destination.bookmark_is_stale());
}

#[test]
fn the_listing() {
    let fx = Fixture::new();
    let folder = fx.backups();
    fx.write().unwrap();
    fx.write().unwrap();
    let old = "Harvey-20250101-000000.harvey-backup";
    let downloading = "Harvey-20250102-000000.harvey-backup";
    fs::write(folder.join(old), "12345").unwrap();
    fs::write(folder.join(downloading), "").unwrap();
    fs::write(folder.join("Harvey-20250101-000000 2.harvey-backup"), "").unwrap();
    fs::write(folder.join(LEFTOVER), "").unwrap();
    fs::create_dir(folder.join("Harvey-20250103-000000.harvey-backup")).unwrap();
    symlink(
        fx.path("source"),
        folder.join("Harvey-20250104-000000.harvey-backup"),
    )
    .unwrap();
    fx.platform.set_download_state(old, DownloadState::Evicted);
    fx.platform
        .set_download_state(downloading, DownloadState::Downloading);

    let size = CONTENT.len() as u64;
    let listed: Vec<_> = fx
        .destination()
        .list()
        .unwrap()
        .into_iter()
        .map(|b| (b.name.file_name(), b.size, b.download))
        .collect();
    assert_eq!(
        listed,
        [
            (SECOND.to_owned(), size, DownloadState::Local),
            (NAME.to_owned(), size, DownloadState::Local),
            (downloading.to_owned(), 0, DownloadState::Downloading),
            (old.to_owned(), 5, DownloadState::Evicted),
        ]
    );
}

#[test]
fn the_kind_comes_from_the_platform() {
    let fx = Fixture::new();
    fx.platform.set_folder_kind(FolderKind::ICloudDrive);
    assert_eq!(fx.destination().kind(), FolderKind::ICloudDrive);
}

fn listed(name: &str, size: usize) -> ListedBackup {
    ListedBackup {
        name: name.parse().unwrap(),
        size: size as u64,
        download: DownloadState::Local,
    }
}

fn file_names(names: &[BackupName]) -> Vec<String> {
    names.iter().map(BackupName::file_name).collect()
}

#[test]
fn only_the_backups_given_are_deleted() {
    let fx = Fixture::new();
    let folder = fx.backups();
    let evicted = "Harvey-20250101-000000.harvey-backup";
    let mut kept = vec![
        // Not in the list.
        "Harvey-20250102-000000.harvey-backup",
        // Never in one.
        LEFTOVER,
        ".DS_Store",
        "Harvey-20250101-000000 2.harvey-backup",
        "Harvey-20250101-000000.harvey-backup.icloud",
        "pre-restore-20250101-000000.harvey-backup",
        "report.pdf",
    ];
    for name in kept.iter().chain(&[NAME, SECOND, evicted]) {
        fs::write(folder.join(name), CONTENT).unwrap();
    }
    fx.platform
        .set_download_state(evicted, DownloadState::Evicted);
    let backups: Vec<_> = fx
        .destination()
        .list()
        .unwrap()
        .into_iter()
        .filter(|b| b.name.file_name() != kept[0])
        .collect();
    let deleted = fx.destination().delete(&backups).unwrap();
    assert_eq!(file_names(&deleted), [SECOND, NAME, evicted]);
    kept.sort_unstable();
    assert_eq!(fx.entries(), kept);
    // Gone already: neither deleted nor an error.
    assert_eq!(fx.destination().delete(&backups), Ok(vec![]));
}

#[test]
fn what_changed_since_the_listing_is_left_alone() {
    let fx = Fixture::new();
    let folder = fx.backups();
    let name = |day: u8| format!("Harvey-202501{day:02}-000000.harvey-backup");
    fs::write(folder.join(name(1)), &CONTENT[1..]).unwrap();
    fs::write(folder.join(name(2)), "").unwrap();
    // A link to a file of the right size, one to nothing, and a folder.
    symlink(fx.path("source"), folder.join(name(3))).unwrap();
    symlink(fx.path("missing"), folder.join(name(4))).unwrap();
    fs::create_dir(folder.join(name(5))).unwrap();
    // Only the case differs: the same path on most Macs.
    let near_miss = name(6).replace("Harvey", "harvey");
    fs::write(folder.join(&near_miss), CONTENT).unwrap();
    fs::write(folder.join(name(7)), CONTENT).unwrap();
    let before = fx.entries();

    let mut backups: Vec<_> = (1..=7).map(|n| listed(&name(n), CONTENT.len())).collect();
    // Whatever the size of a link or a folder.
    for n in 3..=5 {
        let size = fs::symlink_metadata(folder.join(name(n))).unwrap().len();
        backups.push(listed(&name(n), usize::try_from(size).unwrap()));
    }
    let deleted = fx.destination().delete(&backups).unwrap();
    assert_eq!(file_names(&deleted), [name(7)]);
    let kept: Vec<_> = before.into_iter().filter(|n| *n != name(7)).collect();
    assert_eq!(fx.entries(), kept);
    assert_eq!(fs::read(fx.path("source")).unwrap(), CONTENT);
}

#[test]
fn one_refused_deletion_does_not_stop_the_others() {
    let fx = Fixture::new();
    let old = "Harvey-20250101-000000.harvey-backup";
    for name in [NAME, SECOND, old] {
        fs::write(fx.backups().join(name), CONTENT).unwrap();
    }
    let backups = fx.destination().list().unwrap();
    let deleted = fx
        .destination()
        .delete_with(&backups, &|path| {
            if path.ends_with(NAME) {
                Err(io::ErrorKind::PermissionDenied.into())
            } else {
                fs::remove_file(path)
            }
        })
        .unwrap();
    assert_eq!(file_names(&deleted), [SECOND, old]);
    assert_eq!(fx.entries(), [NAME]);

    // Every one is refused.
    let backups = fx.destination().list().unwrap();
    set_mode(&fx.backups(), 0o500);
    if modes_are_enforced(&fx.backups()) {
        assert_eq!(fx.destination().delete(&backups), Ok(vec![]));
        assert_eq!(fx.entries(), [NAME]);
    }
    set_mode(&fx.backups(), 0o700);
}

#[test]
fn a_deletion_that_does_not_run() {
    let fx = Fixture::new();
    fx.write().unwrap();
    let backups = fx.destination().list().unwrap();
    for (error, want) in [
        (CoordinationError::TimedOut, DestinationError::Busy),
        (CoordinationError::Failed, DestinationError::WriteFailed),
    ] {
        fx.platform.set_coordination_error(Some(error));
        assert_eq!(fx.destination().delete(&backups), Err(want));
        // Nothing to delete: nothing to wait for.
        assert_eq!(fx.destination().delete(&[]), Ok(vec![]));
    }
    fx.platform.set_coordination_error(None);
    assert_eq!(fx.entries(), [NAME]);

    fs::create_dir(fx.path(".Trash")).unwrap();
    let trashed = fx.path(".Trash/backups");
    let moved = fx.odd_destination(Odd::MoveTo(trashed.clone()));
    let gone = Err(DestinationError::FolderUnreachable);
    assert_eq!(moved.delete(&backups), gone);
    assert_eq!(entries(&trashed), [NAME]);
    assert_eq!(fx.destination().delete(&backups), gone);
    assert!(!fx.backups().exists());
}

#[test]
fn nothing_is_deleted_from_a_folder_that_cannot_be_read() {
    let fx = Fixture::new();
    fx.write().unwrap();
    let backups = fx.destination().list().unwrap();
    // It may still delete what it cannot list.
    set_mode(&fx.backups(), 0o300);
    if fs::read_dir(fx.backups()).is_err() {
        let gone = Err(DestinationError::FolderUnreachable);
        assert_eq!(fx.destination().delete(&backups), gone);
    }
    set_mode(&fx.backups(), 0o700);
    assert_eq!(fx.entries(), [NAME]);
}
