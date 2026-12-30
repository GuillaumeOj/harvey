//! [`PreparedCopy`]: a decrypted backup in a directory of its own, ready to be migrated and then restored.

use std::fmt;
use std::fs::{self, Permissions};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

use harvey_db::DataDir;
use tempfile::TempDir;

use crate::archive::Manifest;
use crate::error::BackupError;
use crate::temp::{TempFile, private_dir};

/// A plaintext database (0600) in a private directory (0700) of `DataDir::tmp_dir()`. The directory is laid out as a
/// [`DataDir`], so the migration runner can open it, and SQLite's side files stay in it. Deleted on drop.
pub struct PreparedCopy {
    dir: TempDir,
    data_dir: DataDir,
    manifest: Manifest,
}

/// No path.
impl fmt::Debug for PreparedCopy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PreparedCopy")
            .field("manifest", &self.manifest)
            .finish_non_exhaustive()
    }
}

impl PreparedCopy {
    /// Moves `file` in: there is never a second plaintext copy.
    pub(crate) fn new(
        data_dir: &DataDir,
        file: &TempFile,
        manifest: Manifest,
    ) -> Result<Self, BackupError> {
        let tmp = data_dir.tmp_dir();
        private_dir(&tmp)?;
        let dir = tempfile::Builder::new()
            .prefix("restore-")
            .permissions(Permissions::from_mode(0o700))
            .tempdir_in(tmp)?;
        let data_dir = DataDir::from_path(dir.path())?;
        fs::rename(file.path(), data_dir.database())?;
        Ok(Self {
            dir,
            data_dir,
            manifest,
        })
    }

    /// Where the copy is, as a data directory of its own.
    #[must_use]
    pub fn data_dir(&self) -> &DataDir {
        &self.data_dir
    }

    /// The database file.
    #[must_use]
    pub fn database(&self) -> PathBuf {
        self.data_dir.database()
    }

    /// What the backup says about itself. The database may have been migrated since.
    #[must_use]
    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    /// Deletes the copy, and says whether it worked (dropping it does not).
    ///
    /// # Errors
    ///
    /// [`BackupError::Io`]: plaintext may be left until the next start.
    pub fn delete(self) -> Result<(), BackupError> {
        Ok(self.dir.close()?)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::path::Path;

    use super::*;
    use crate::temp::clean_temp_files;

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    fn prepared(dir: &DataDir) -> PreparedCopy {
        let file = TempFile::create(dir).unwrap();
        fs::write(file.path(), "x").unwrap();
        let manifest = Manifest {
            format_version: 1,
            app_version: "0.1.0".to_owned(),
            schema_version: 1,
            created_at: "2026-12-01T09:30:45Z".to_owned(),
            db_sha256: String::new(),
            record_counts: BTreeMap::new(),
            last_change_log_id: None,
        };
        PreparedCopy::new(dir, &file, manifest).unwrap()
    }

    #[test]
    fn it_is_private_alone_and_deleted_with_its_side_files() {
        let root = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(root.path()).unwrap();
        let entries = || fs::read_dir(dir.tmp_dir()).unwrap().count();
        for explicit in [true, false] {
            let copy = prepared(&dir);
            assert_eq!(entries(), 1);
            assert_eq!(fs::read(copy.database()).unwrap(), b"x");
            assert_eq!(mode(&copy.database()), 0o600);
            assert_eq!(mode(copy.data_dir().dir()), 0o700);
            assert!(!format!("{copy:?}").contains("restore-"));
            fs::write(copy.data_dir().dir().join("harvey.sqlite-wal"), "x").unwrap();
            if explicit {
                copy.delete().unwrap();
            } else {
                drop(copy);
            }
            assert_eq!(entries(), 0);
        }
        // A crash.
        std::mem::forget(prepared(&dir));
        clean_temp_files(&dir).unwrap();
        assert_eq!(entries(), 0);
    }
}
