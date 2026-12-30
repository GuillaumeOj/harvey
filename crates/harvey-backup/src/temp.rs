//! Work files in `DataDir::tmp_dir()` (0700), created empty with mode 0600 and deleted when their guard is dropped.

use std::fs::{self, DirBuilder, File, Permissions};
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::{fmt, io};

use harvey_db::DataDir;
use tempfile::NamedTempFile;

use crate::error::BackupError;

/// Owns one work file. Dropping it (success, error, panic) deletes the file.
pub(crate) struct TempFile(NamedTempFile);

impl TempFile {
    /// A new empty file, mode 0600, with a random name.
    pub(crate) fn create(data_dir: &DataDir) -> Result<Self, BackupError> {
        let dir = data_dir.tmp_dir();
        private_dir(&dir)?;
        Ok(Self(
            tempfile::Builder::new()
                .prefix("backup-")
                .suffix(".tmp")
                .permissions(Permissions::from_mode(0o600))
                .tempfile_in(dir)?,
        ))
    }

    pub(crate) fn path(&self) -> &Path {
        self.0.path()
    }

    pub(crate) fn file(&self) -> &File {
        self.0.as_file()
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        // SQLite's rollback journal of `VACUUM INTO`. SQLite deletes it itself, unless closing the copy failed.
        let mut journal = self.path().as_os_str().to_owned();
        journal.push("-journal");
        let _ = fs::remove_file(PathBuf::from(journal));
    }
}

/// No path.
impl fmt::Debug for TempFile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TempFile").finish_non_exhaustive()
    }
}

/// Creates `dir` (`tmp/` or `snapshots/`) if needed and makes sure that it is a real directory (never a link that leads
/// the files out of the container), open to its owner only.
pub(crate) fn private_dir(dir: &Path) -> io::Result<()> {
    match DirBuilder::new().mode(0o700).create(dir) {
        Err(e) if e.kind() != ErrorKind::AlreadyExists => return Err(e),
        _ => {}
    }
    let meta = fs::symlink_metadata(dir)?;
    if !meta.is_dir() {
        return Err(ErrorKind::NotADirectory.into());
    }
    if meta.permissions().mode() & 0o777 != 0o700 {
        fs::set_permissions(dir, Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// Empties `DataDir::tmp_dir()`: the leftovers of a crash. Call it at startup, under the app lock and before any backup
/// work, since it also deletes files in use. Links are removed, never followed. It goes on after a failure and returns
/// the first one.
pub fn clean_temp_files(data_dir: &DataDir) -> Result<(), BackupError> {
    let dir = data_dir.tmp_dir();
    match fs::symlink_metadata(&dir) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e.into()),
        Ok(meta) if !meta.is_dir() => return Err(BackupError::Io(ErrorKind::NotADirectory)),
        Ok(_) => {}
    }
    let mut result = Ok(());
    for entry in fs::read_dir(&dir)? {
        let removed = entry.and_then(|entry| {
            if entry.file_type()?.is_dir() {
                fs::remove_dir_all(entry.path())
            } else {
                fs::remove_file(entry.path())
            }
        });
        if let Err(e) = removed {
            result = result.and(Err(e.into()));
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::symlink;

    use super::*;

    fn data_dir() -> (tempfile::TempDir, DataDir) {
        let root = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(root.path()).unwrap();
        (root, dir)
    }

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn files_are_private_and_deleted_on_drop() {
        let (_root, dir) = data_dir();
        let file = TempFile::create(&dir).unwrap();
        let path = file.path().to_owned();
        assert_eq!(mode(&path), 0o600);
        assert_eq!(mode(&dir.tmp_dir()), 0o700);
        assert_eq!(fs::metadata(&path).unwrap().len(), 0);
        assert_eq!(format!("{file:?}"), "TempFile { .. }");
        fs::write(format!("{}-journal", path.display()), "x").unwrap();
        drop(file);
        assert_eq!(fs::read_dir(dir.tmp_dir()).unwrap().count(), 0);
    }

    #[test]
    fn an_open_directory_is_closed_again() {
        let (_root, dir) = data_dir();
        fs::create_dir(dir.tmp_dir()).unwrap();
        fs::set_permissions(dir.tmp_dir(), Permissions::from_mode(0o755)).unwrap();
        TempFile::create(&dir).unwrap();
        assert_eq!(mode(&dir.tmp_dir()), 0o700);
    }

    #[test]
    fn a_linked_directory_is_refused() {
        let (_root, dir) = data_dir();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("keep"), "x").unwrap();
        symlink(outside.path(), dir.tmp_dir()).unwrap();
        let refused = BackupError::Io(ErrorKind::NotADirectory);
        assert_eq!(TempFile::create(&dir).unwrap_err(), refused);
        assert_eq!(clean_temp_files(&dir).unwrap_err(), refused);
        assert!(outside.path().join("keep").exists());
    }

    #[test]
    fn a_missing_data_directory_is_an_error() {
        let (root, _) = data_dir();
        let dir = DataDir::from_path(root.path().join("missing")).unwrap();
        assert_eq!(
            TempFile::create(&dir).unwrap_err(),
            BackupError::Io(ErrorKind::NotFound)
        );
    }

    #[test]
    fn cleaning_empties_the_directory_and_follows_no_link() {
        let (root, dir) = data_dir();
        clean_temp_files(&dir).unwrap(); // Nothing there yet.
        // A crash: the guard never runs.
        std::mem::forget(TempFile::create(&dir).unwrap());
        fs::write(dir.tmp_dir().join("backup-x.tmp-journal"), "x").unwrap();
        fs::create_dir(dir.tmp_dir().join("nested")).unwrap();
        fs::write(dir.tmp_dir().join("nested/file"), "x").unwrap();
        let outside = root.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("keep"), "x").unwrap();
        symlink(&outside, dir.tmp_dir().join("link")).unwrap();
        clean_temp_files(&dir).unwrap();
        assert_eq!(fs::read_dir(dir.tmp_dir()).unwrap().count(), 0);
        assert!(outside.join("keep").exists());
    }

    #[test]
    fn cleaning_reports_a_failure() {
        let (_root, dir) = data_dir();
        std::mem::forget(TempFile::create(&dir).unwrap());
        fs::set_permissions(dir.tmp_dir(), Permissions::from_mode(0o500)).unwrap();
        let result = clean_temp_files(&dir);
        fs::set_permissions(dir.tmp_dir(), Permissions::from_mode(0o700)).unwrap();
        // Root (some containers) ignores the mode.
        if fs::read_dir(dir.tmp_dir()).unwrap().count() > 0 {
            assert_eq!(result, Err(BackupError::Io(ErrorKind::PermissionDenied)));
        }
    }
}
