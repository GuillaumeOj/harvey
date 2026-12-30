//! Encrypted copies kept next to the database, in `DataDir::snapshots_dir()` (0700): the safety copy of a restore (#65),
//! the one before a migration (#64).

use std::fs::{self, File};
use std::io::ErrorKind;
use std::path::PathBuf;

use harvey_db::DataDir;
use harvey_db::time::Clock;

use crate::error::BackupError;
use crate::temp::{TempFile, private_dir};

/// The extension of every Harvey backup.
const EXTENSION: &str = "harvey-backup";

/// Puts `file` in `snapshots/` as `<prefix>-YYYYMMDD-HHMMSS.harvey-backup` and returns its path. Complete or absent: the
/// file is synced to the drive, then appears under its name, then the directory is synced. A copy that is already there is
/// never replaced: the new one gets `-2`, `-3`, … Blocking.
pub(crate) fn save(
    file: &TempFile,
    data_dir: &DataDir,
    prefix: &str,
    clock: &dyn Clock,
) -> Result<PathBuf, BackupError> {
    let dir = data_dir.snapshots_dir();
    private_dir(&dir)?;
    file.file().sync_all()?;
    let at = clock.time_zone().to_datetime(clock.now().as_timestamp());
    let stem = format!("{prefix}-{}", at.strftime("%Y%m%d-%H%M%S"));
    let mut n = 1;
    let path = loop {
        let name = if n == 1 {
            format!("{stem}.{EXTENSION}")
        } else {
            format!("{stem}-{n}.{EXTENSION}")
        };
        let path = dir.join(name);
        // A link, because a rename would replace a file that is there. The temp name goes when the caller drops `file`.
        match fs::hard_link(file.path(), &path) {
            Ok(()) => break path,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => n += 1,
            Err(e) => return Err(e.into()),
        }
    };
    File::open(&dir)?.sync_all()?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};

    use harvey_db::time::FakeClock;

    use super::*;

    fn save_text(dir: &DataDir, text: &str) -> Result<PathBuf, BackupError> {
        let file = TempFile::create(dir).unwrap();
        file.file().write_all(text.as_bytes()).unwrap();
        // Local time: 07:05 UTC.
        save(
            &file,
            dir,
            "pre-restore",
            &FakeClock::at_local("2026-07-01T09:05:07"),
        )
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
            let path = save_text(&dir, text).unwrap();
            assert_eq!(path, dir.snapshots_dir().join(name));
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
}
