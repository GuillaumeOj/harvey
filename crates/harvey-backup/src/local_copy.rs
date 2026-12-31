//! Encrypted copies kept next to the database, in `DataDir::snapshots_dir()` (0700): the regular ones (#64), the safety
//! copy of a restore (#65), the one before a migration (#64). Only the regular ones are ever deleted.

use std::collections::BTreeSet;
use std::io::{self, ErrorKind};
use std::path::Path;
use std::{fmt, fs};

use harvey_db::DataDir;
use harvey_db::time::UtcInstant;
use jiff::tz::TimeZone;
use serde::{Deserialize, Serialize};

use crate::destination::{BackupName, backup_entries};
use crate::error::BackupError;
use crate::key::KeyId;
use crate::sys::{is_file_of_size, sync_dir, sync_file};
use crate::temp::{TempFile, private_dir};

/// Sound regular copies that a rotation keeps.
const KEPT: usize = 3;

/// The last regular copy, as the backup log keeps it: enough to tell whether anything changed since.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalCopy {
    pub name: BackupName,
    pub created_at: UtcInstant,
    pub key_id: KeyId,
    /// Of the encrypted file, in bytes.
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_change_log_id: Option<i64>,
    /// The database's [`Generation`](harvey_db::Generation). `None`: it could not be read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generation: Option<i64>,
}

/// No name.
impl fmt::Debug for LocalCopy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LocalCopy")
            .field("created_at", &self.created_at)
            .field("size", &self.size)
            .finish_non_exhaustive()
    }
}

impl LocalCopy {
    /// Whether the file is still in `snapshots/`, as far as its size tells. Blocking.
    #[must_use]
    pub fn is_in(&self, data_dir: &DataDir) -> bool {
        let path = data_dir.snapshots_dir().join(self.name.file_name());
        is_file_of_size(&path, self.size)
    }
}

/// What a rotation did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rotation {
    pub deleted: usize,
    /// Due, but still there: the next one tries again.
    pub left: usize,
}

/// Deletes the regular copies of `snapshots/` but the 3 newest sound ones and the newest of the `doubtful` ones, those
/// made while the live database was damaged: these may lack data, and never take a sound one's place. Newest goes by the
/// date of the files (nothing changes a copy once it is written). `just_written` is always kept and counts as one of its
/// kind, even if the clock went back since the others. Only regular files with the exact name of a backup are touched.
/// Blocking.
///
/// # Errors
///
/// [`BackupError::Io`]: the directory cannot be read, and nothing was deleted.
pub fn rotate_local_copies(
    data_dir: &DataDir,
    just_written: &BackupName,
    doubtful: &BTreeSet<BackupName>,
) -> Result<Rotation, BackupError> {
    let dir = data_dir.snapshots_dir();
    rotate(&dir, just_written, doubtful, |path| fs::remove_file(path))
}

fn rotate(
    dir: &Path,
    just_written: &BackupName,
    doubtful: &BTreeSet<BackupName>,
    remove: impl Fn(&Path) -> io::Result<()>,
) -> Result<Rotation, BackupError> {
    let mut others = Vec::new();
    for entry in backup_entries(dir)? {
        let (name, entry) = entry?;
        // Of the entry itself, not of what a link leads to.
        let meta = entry.metadata()?;
        if name != *just_written && meta.is_file() {
            others.push((meta.modified()?, name, entry.path()));
        }
    }
    // Not by name first: names are in local time, so a trip or the end of summer time can put a newer copy before an
    // older one.
    others.sort_unstable_by(|a, b| b.cmp(a));
    // How many of the others stay: the one just written takes a place of its kind.
    let is_own_doubtful = doubtful.contains(just_written);
    let mut sound_places = KEPT - usize::from(!is_own_doubtful);
    let mut doubtful_places = usize::from(!is_own_doubtful);
    let mut due = others;
    due.retain(|(_, name, _)| {
        let places = if doubtful.contains(name) {
            &mut doubtful_places
        } else {
            &mut sound_places
        };
        let is_due = *places == 0;
        *places = places.saturating_sub(1);
        is_due
    });
    let deleted = due
        .iter()
        .filter(|(_, _, path)| remove(path).is_ok())
        .count();
    if deleted > 0 {
        // Best effort: after a power cut, the next rotation deletes them again.
        let _ = sync_dir(dir);
    }
    Ok(Rotation {
        deleted,
        left: due.len() - deleted,
    })
}

/// Puts `file` in `snapshots/` as `<prefix>YYYYMMDD-HHMMSS.harvey-backup`, for `created_at` in `time_zone`, and returns
/// the name, which does not carry `prefix`. Complete or absent: the file is synced to the drive, then appears under its
/// name, then the directory is synced. A copy that is already there is never replaced: the new one gets `-2`, `-3`, …
/// Blocking.
pub(crate) fn save(
    file: &TempFile,
    data_dir: &DataDir,
    prefix: &str,
    created_at: UtcInstant,
    time_zone: &TimeZone,
) -> Result<BackupName, BackupError> {
    let dir = data_dir.snapshots_dir();
    private_dir(&dir)?;
    sync_file(file.file())?;
    let mut name = BackupName::new(created_at, time_zone);
    let path = loop {
        let path = dir.join(name.with_prefix(prefix));
        // A link, because a rename would replace a file that is there. The temp name goes when the caller drops `file`.
        match fs::hard_link(file.path(), &path) {
            Ok(()) => break path,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => name = name.next(),
            Err(e) => return Err(e.into()),
        }
    };
    if let Err(e) = sync_dir(&dir) {
        // The caller records nothing on an error, so a copy left here would be one that nobody knows about.
        let _ = fs::remove_file(&path);
        return Err(e.into());
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};
    use std::time::{Duration, SystemTime};

    use harvey_db::time::{Clock, FakeClock};

    use super::*;

    fn save_text(dir: &DataDir, text: &str) -> Result<BackupName, BackupError> {
        let file = TempFile::create(dir).unwrap();
        file.file().write_all(text.as_bytes()).unwrap();
        // Local time: 07:05 UTC.
        let clock = FakeClock::at_local("2026-07-01T09:05:07");
        save(&file, dir, "pre-restore-", clock.now(), &clock.time_zone())
    }

    #[test]
    fn copies_are_named_private_and_never_replaced() {
        let root = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(root.path()).unwrap();
        for (text, name) in [
            ("a", "pre-restore-20260701-090507.harvey-backup"),
            ("b", "pre-restore-20260701-090507-2.harvey-backup"),
            ("c", "pre-restore-20260701-090507-3.harvey-backup"),
        ] {
            let saved = save_text(&dir, text).unwrap();
            assert_eq!(saved.with_prefix("pre-restore-"), name);
            let path = dir.snapshots_dir().join(name);
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
            let meta = fs::metadata(&path).unwrap();
            assert_eq!((meta.mode() & 0o777, meta.nlink()), (0o600, 1));
        }
        let mode = fs::metadata(dir.snapshots_dir())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o700);
        assert_eq!(fs::read_dir(dir.tmp_dir()).unwrap().count(), 0);
    }

    #[test]
    fn a_linked_directory_is_refused() {
        let root = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(root.path()).unwrap();
        let outside = tempfile::tempdir().unwrap();
        symlink(outside.path(), dir.snapshots_dir()).unwrap();
        let error = save_text(&dir, "a").unwrap_err();
        assert_eq!(error, BackupError::Io(ErrorKind::NotADirectory));
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
        assert_eq!(fs::read_dir(dir.tmp_dir()).unwrap().count(), 0);
    }

    /// `snapshots/` with an empty file for each name.
    fn snapshots(names: &[&str]) -> (tempfile::TempDir, DataDir) {
        let root = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(root.path()).unwrap();
        fs::create_dir(dir.snapshots_dir()).unwrap();
        for name in names {
            fs::write(dir.snapshots_dir().join(name), "").unwrap();
        }
        (root, dir)
    }

    fn names(dir: &DataDir) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir.snapshots_dir())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    const DAY_1: &str = "Harvey-20260701-090000.harvey-backup";
    const DAY_1_BIS: &str = "Harvey-20260701-090000-2.harvey-backup";
    const DAY_2: &str = "Harvey-20260702-090000.harvey-backup";
    const DAY_3: &str = "Harvey-20260703-090000.harvey-backup";
    const DAY_4: &str = "Harvey-20260704-090000.harvey-backup";

    #[test]
    fn a_rotation_keeps_the_three_newest_and_the_one_just_written() {
        let all = [DAY_1, DAY_1_BIS, DAY_2, DAY_3, DAY_4];
        for (just_written, kept) in [
            (DAY_4, [DAY_2, DAY_3, DAY_4]),
            // The clock went back.
            (DAY_1, [DAY_1, DAY_3, DAY_4]),
            (DAY_1_BIS, [DAY_1_BIS, DAY_3, DAY_4]),
        ] {
            let (_root, dir) = snapshots(&all);
            let just_written = just_written.parse().unwrap();
            for deleted in [2, 0] {
                let done = rotate_local_copies(&dir, &just_written, &BTreeSet::new()).unwrap();
                assert_eq!(done, Rotation { deleted, left: 0 });
                assert_eq!(names(&dir), kept);
            }
        }
        let (_root, dir) = snapshots(&[DAY_1]);
        rotate_local_copies(&dir, &DAY_1.parse().unwrap(), &BTreeSet::new()).unwrap();
        assert_eq!(names(&dir), [DAY_1]);
    }

    /// Names are in local time: after a trip to the west, or when the clocks go back, a newer copy has a smaller one.
    #[test]
    fn a_rotation_goes_by_the_date_of_the_files_not_by_their_names() {
        let (_root, dir) = snapshots(&[DAY_4, DAY_3, DAY_1, DAY_2]);
        for (name, secs) in [(DAY_4, 1), (DAY_3, 2), (DAY_1, 3), (DAY_2, 4)] {
            set_modified(&dir, name, secs);
        }
        rotate_local_copies(&dir, &DAY_2.parse().unwrap(), &BTreeSet::new()).unwrap();
        assert_eq!(names(&dir), [DAY_1, DAY_2, DAY_3]);
    }

    #[test]
    fn doubtful_copies_do_not_take_the_place_of_sound_ones() {
        let all = [DAY_1, DAY_1_BIS, DAY_2, DAY_3, DAY_4];
        let set = |names: &[&str]| names.iter().map(|n| n.parse().unwrap()).collect();
        for (doubtful, just_written, kept) in [
            // The three newest sound ones, and the newest of the doubtful ones.
            (
                &[DAY_2, DAY_3][..],
                DAY_4,
                &[DAY_1, DAY_1_BIS, DAY_3, DAY_4][..],
            ),
            // Just written and doubtful: it is the doubtful one that stays.
            (&[DAY_3, DAY_4], DAY_4, &[DAY_1, DAY_1_BIS, DAY_2, DAY_4]),
            // Fewer sound ones than places.
            (&[DAY_1, DAY_1_BIS, DAY_2, DAY_3], DAY_4, &[DAY_3, DAY_4]),
        ] {
            let (_root, dir) = snapshots(&all);
            for (name, secs) in all.iter().zip(1..) {
                set_modified(&dir, name, secs);
            }
            let doubtful: BTreeSet<BackupName> = set(doubtful);
            rotate_local_copies(&dir, &just_written.parse().unwrap(), &doubtful).unwrap();
            let mut kept = kept.to_vec();
            kept.sort_unstable();
            assert_eq!(names(&dir), kept);
        }
    }

    fn set_modified(dir: &DataDir, name: &str, secs: u64) {
        let file = fs::File::options()
            .write(true)
            .open(dir.snapshots_dir().join(name))
            .unwrap();
        let modified = SystemTime::UNIX_EPOCH + Duration::from_secs(secs);
        file.set_modified(modified).unwrap();
    }

    #[test]
    fn a_rotation_touches_regular_copies_only() {
        let mut others = vec![
            "pre-migration-v1-to-v2-20200101-000000.harvey-backup",
            "pre-restore-20200101-000000.harvey-backup",
            "Harvey-20200101-000000.harvey-backup.bak",
            "Harvey-20200101-000000-1.harvey-backup",
            "Harvey-20200101.harvey-backup",
            "harvey-20200101-000000.harvey-backup",
            "notes.txt",
        ];
        let (root, dir) = snapshots(&others);
        let (link, folder) = (
            "Harvey-20200102-000000.harvey-backup",
            "Harvey-20200103-000000.harvey-backup",
        );
        let outside = root.path().join("outside");
        fs::write(&outside, "x").unwrap();
        symlink(&outside, dir.snapshots_dir().join(link)).unwrap();
        fs::create_dir(dir.snapshots_dir().join(folder)).unwrap();
        for name in [DAY_1, DAY_2, DAY_3, DAY_4] {
            fs::write(dir.snapshots_dir().join(name), "").unwrap();
        }
        let done = rotate_local_copies(&dir, &DAY_4.parse().unwrap(), &BTreeSet::new()).unwrap();
        assert_eq!(done.deleted, 1);
        others.extend([link, folder, DAY_2, DAY_3, DAY_4]);
        others.sort_unstable();
        assert_eq!(names(&dir), others);
        assert!(outside.exists());
    }

    #[test]
    fn a_refused_deletion_does_not_stop_the_others() {
        let (_root, dir) = snapshots(&[DAY_1, DAY_1_BIS, DAY_2, DAY_3, DAY_4]);
        let newest = DAY_4.parse().unwrap();
        let done = rotate(&dir.snapshots_dir(), &newest, &BTreeSet::new(), |path| {
            if path.ends_with(DAY_1_BIS) {
                return Err(ErrorKind::PermissionDenied.into());
            }
            fs::remove_file(path)
        });
        let want = Rotation {
            deleted: 1,
            left: 1,
        };
        assert_eq!(done, Ok(want));
        assert_eq!(names(&dir), [DAY_1_BIS, DAY_2, DAY_3, DAY_4]);
        fs::remove_dir_all(dir.snapshots_dir()).unwrap();
        let gone = rotate_local_copies(&dir, &DAY_4.parse().unwrap(), &BTreeSet::new());
        assert_eq!(gone, Err(BackupError::Io(ErrorKind::NotFound)));
    }

    #[test]
    fn a_copy_is_there_as_a_file_of_its_size() {
        let (root, dir) = snapshots(&[]);
        let copy = LocalCopy {
            name: DAY_1.parse().unwrap(),
            created_at: UtcInstant::MIN,
            key_id: "0123456789abcdef".parse().unwrap(),
            size: 3,
            last_change_log_id: None,
            generation: None,
        };
        let path = dir.snapshots_dir().join(DAY_1);
        assert!(!copy.is_in(&dir));
        fs::write(&path, "abc").unwrap();
        assert!(copy.is_in(&dir));
        fs::write(&path, "ab").unwrap();
        assert!(!copy.is_in(&dir));
        fs::remove_file(&path).unwrap();
        let outside = root.path().join("outside");
        fs::write(&outside, "abc").unwrap();
        symlink(&outside, &path).unwrap();
        assert!(!copy.is_in(&dir));
        assert!(!format!("{copy:?}").contains("Harvey-"));
    }
}
