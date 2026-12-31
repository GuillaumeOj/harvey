//! The folder that the user chose for the backups (§6.5): is it allowed, does it answer, what is in it, and how a file
//! gets there, or is deleted. Harvey never creates it again: a missing folder is an unplugged disk, not an empty one.

mod delete;
#[cfg(any(
    not(target_os = "macos"),
    feature = "fake-platform",
    feature = "test-util"
))]
mod fake;
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod macos;
mod name;
mod platform;
mod probe;
mod write;

use std::fs::{self, DirEntry, OpenOptions};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use std::{fmt, io};

use harvey_db::time::UtcInstant;
use harvey_db::{DataDir, LocalDir};
use jiff::tz::TimeZone;
use serde::{Deserialize, Serialize};

#[cfg(any(
    not(target_os = "macos"),
    feature = "fake-platform",
    feature = "test-util"
))]
pub use self::fake::FakePlatform;
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
pub use self::macos::MacPlatform;
pub(crate) use self::name::PREFIX;
use self::name::random_partial_name;
pub use self::name::{BackupName, BackupNameInvalid};
pub use self::platform::{
    CoordinatedWrite, CoordinationError, DestinationPlatform, DownloadState, FolderKind,
    ResolvedBookmark,
};
pub use self::probe::{FolderProbe, PROBE_LIMIT, WAKE_LIMIT};
use self::write::Source;
use crate::crypto::EncryptedBackup;
use crate::key::KeyId;
use crate::sys::is_folder_usable;

/// How long a backup waits for the other programs that use the folder, iCloud included.
pub const COORDINATION_LIMIT: Duration = Duration::from_secs(60);

/// Where the backups go when the user chooses iCloud Drive itself.
const ICLOUD_SUBFOLDER: &str = "Harvey Backups";

/// Why a folder is refused, or a backup is not in it. Fixed kinds only (NFR-02).
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum DestinationError {
    /// Harvey's own data folder, or inside it.
    #[error("backup folder is inside Harvey's data folder")]
    FolderInContainer,
    #[error("backup folder is in a Trash")]
    FolderInTrash,
    #[error("backup folder is not writable")]
    FolderNotWritable,
    /// Missing, unmounted, moved to the Trash, or not a folder.
    #[error("backup folder unreachable")]
    FolderUnreachable,
    #[error("backup disk full")]
    DiskFull,
    /// Other programs kept the folder for [`COORDINATION_LIMIT`].
    #[error("backup folder busy")]
    Busy,
    /// The encrypted file on the local disk cannot be read: nothing is wrong with the folder.
    #[error("encrypted backup unreadable")]
    SourceUnreadable,
    #[error("backup file cannot be written")]
    WriteFailed,
    /// What was read back is not what was written. The file was deleted.
    #[error("written backup differs from the original")]
    VerificationFailed,
}

/// What a status says about the folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderHealth {
    Ok,
    Unreachable,
}

/// A backup that was written to the folder, as the backup log keeps it. `Debug` hides the name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WrittenBackup {
    pub name: BackupName,
    pub created_at: UtcInstant,
    pub key_id: KeyId,
    /// Of the encrypted file, in bytes.
    pub size: u64,
    /// Of the encrypted file, lower-case hex.
    pub sha256: String,
    /// It was read back and matched.
    pub verified: bool,
}

/// A file of the folder with the exact name of a backup, whoever wrote it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListedBackup {
    pub name: BackupName,
    /// The full size, also when the content is in iCloud only.
    pub size: u64,
    pub download: DownloadState,
}

/// A backup folder that passed the checks. Cheap to clone.
///
/// Every call may block, and for good on a dead network volume: keep them off the async runtime, and behind a
/// [`FolderProbe`] when a screen waits for the answer.
#[derive(Clone)]
pub struct Destination {
    folder: PathBuf,
    bookmark_is_stale: bool,
    platform: Arc<dyn DestinationPlatform>,
}

/// No path.
impl fmt::Debug for Destination {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Destination").finish_non_exhaustive()
    }
}

impl Destination {
    /// The folder that the user just chose. A test file is created there and deleted, which also brings up the system's
    /// access prompt while the user is there to answer it.
    ///
    /// The root of iCloud Drive means its subfolder `Harvey Backups`, which is created if it is missing. Any other folder
    /// is taken as it is.
    ///
    /// # Errors
    ///
    /// [`DestinationError::FolderInContainer`], [`DestinationError::FolderInTrash`],
    /// [`DestinationError::FolderNotWritable`].
    pub fn choose(
        folder: impl Into<PathBuf>,
        data_dir: &DataDir,
        local_dir: &LocalDir,
        platform: Arc<dyn DestinationPlatform>,
    ) -> Result<Self, DestinationError> {
        let mut folder = folder.into();
        let is_icloud_root = platform
            .icloud_drive()
            .is_some_and(|root| is_same_folder(&folder, &root));
        if is_icloud_root {
            folder.push(ICLOUD_SUBFOLDER);
        }
        check_place(&folder, data_dir, local_dir)?;
        if is_icloud_root {
            fs::create_dir_all(&folder).map_err(|_| DestinationError::FolderNotWritable)?;
        }
        write_test_file(&folder).map_err(|_| DestinationError::FolderNotWritable)?;
        Ok(Self {
            folder,
            bookmark_is_stale: false,
            platform,
        })
    }

    /// Where the folder panel opens when no folder answers: `Harvey Backups` in iCloud Drive if it is there, else iCloud
    /// Drive itself. `None` without iCloud Drive. It creates nothing.
    #[must_use]
    pub fn suggested(platform: &dyn DestinationPlatform) -> Option<PathBuf> {
        let root = platform.icloud_drive()?;
        let subfolder = root.join(ICLOUD_SUBFOLDER);
        Some(if subfolder.is_dir() { subfolder } else { root })
    }

    /// The folder chosen earlier: where `bookmark` leads now, else `stored`. That it exists is for
    /// [`health`](Self::health) and [`write`](Self::write) to say.
    ///
    /// # Errors
    ///
    /// [`DestinationError::FolderUnreachable`] when it now is where [`choose`](Self::choose) would refuse it: a folder
    /// is not followed into the Trash.
    pub fn resolve(
        stored: impl Into<PathBuf>,
        bookmark: Option<&[u8]>,
        data_dir: &DataDir,
        local_dir: &LocalDir,
        platform: Arc<dyn DestinationPlatform>,
    ) -> Result<Self, DestinationError> {
        let (folder, bookmark_is_stale) =
            match bookmark.and_then(|bookmark| platform.resolve_bookmark(bookmark)) {
                Some(found) => (found.path, found.stale),
                None => (stored.into(), false),
            };
        check_place(&folder, data_dir, local_dir)
            .map_err(|_| DestinationError::FolderUnreachable)?;
        Ok(Self {
            folder,
            bookmark_is_stale,
            platform,
        })
    }

    /// Whether this is `folder`, also through a link.
    #[must_use]
    pub fn is_at(&self, folder: &Path) -> bool {
        is_same_folder(&self.folder, folder)
    }

    /// For the settings only: never log it, and never send it to a webview.
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.folder
    }

    /// What finds the folder again after a rename or a move; `None` when the volume has nothing of the kind.
    #[must_use]
    pub fn bookmark(&self) -> Option<Vec<u8>> {
        self.platform.create_bookmark(&self.folder)
    }

    /// The bookmark given to [`resolve`](Self::resolve) found the folder but is out of date: store a new
    /// [`bookmark`](Self::bookmark), if there is one, with the current [`path`](Self::path).
    #[must_use]
    pub fn bookmark_is_stale(&self) -> bool {
        self.bookmark_is_stale
    }

    #[must_use]
    pub fn kind(&self) -> FolderKind {
        self.platform.folder_kind(&self.folder)
    }

    /// Whether a backup could be written now. It only reads: a folder that looks fine may still refuse a file.
    #[must_use]
    pub fn health(&self) -> FolderHealth {
        if self.folder.is_dir() && is_folder_usable(&self.folder) {
            FolderHealth::Ok
        } else {
            FolderHealth::Unreachable
        }
    }

    /// The backups in the folder, newest first by name. Read from the folder, not from the log: it also shows the files
    /// of a lost log or of another Mac. Links, folders and near-miss names are left out, and nothing is downloaded.
    ///
    /// # Errors
    ///
    /// [`DestinationError::FolderUnreachable`].
    pub fn list(&self) -> Result<Vec<ListedBackup>, DestinationError> {
        let unreachable = |_| DestinationError::FolderUnreachable;
        let mut found = Vec::new();
        for entry in backup_entries(&self.folder).map_err(unreachable)? {
            let (name, entry) = entry.map_err(unreachable)?;
            // An error: deleted meanwhile.
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_file() {
                found.push(ListedBackup {
                    name,
                    size: meta.len(),
                    download: self.platform.download_state(&entry.path()),
                });
            }
        }
        found.sort_unstable_by(|a, b| b.name.cmp(&a.name));
        Ok(found)
    }

    /// The path of the backup `name`, if [`list`](Self::list) shows it. It asks about that file only, and downloads nothing.
    /// Never log it.
    ///
    /// # Errors
    ///
    /// [`DestinationError::FolderUnreachable`].
    pub fn find(&self, name: &BackupName) -> Result<Option<PathBuf>, DestinationError> {
        let unreachable = |_| DestinationError::FolderUnreachable;
        // Not the path at once: a volume that ignores case would accept a name that is not listed.
        for entry in backup_entries(&self.folder).map_err(unreachable)? {
            let (found, entry) = entry.map_err(unreachable)?;
            if found == *name {
                let is_file = entry.metadata().is_ok_and(|meta| meta.is_file());
                return Ok(is_file.then(|| entry.path()));
            }
        }
        Ok(None)
    }

    /// Copies `backup` into the folder under a new name in local time, then reads it back. A file with the name of a
    /// backup is always complete, whatever happens meanwhile, and none is ever replaced. On an error nothing new is
    /// left, except after a crash or an unplugged disk: a hidden partial file, which the next call deletes.
    ///
    /// # Errors
    ///
    /// Every [`DestinationError`] but the two about where the folder is.
    pub fn write(
        &self,
        backup: &EncryptedBackup,
        time_zone: &TimeZone,
    ) -> Result<WrittenBackup, DestinationError> {
        let source = Source {
            path: backup.path(),
            size: backup.size(),
            sha256: backup.sha256(),
        };
        let name = BackupName::new(backup.created_at(), time_zone);
        let name = self.write_source(&source, &name, &|_, _| {})?;
        Ok(WrittenBackup {
            name,
            created_at: backup.created_at(),
            key_id: backup.key_id().clone(),
            size: backup.size(),
            sha256: backup.sha256().to_owned(),
            verified: true,
        })
    }

    /// Deletes `backups`, as [`list`](Self::list) showed them, in one coordinated write of the folder, and returns the
    /// names of the deleted ones, for [`BackupLog::mark_pruned`](crate::BackupLog::mark_pruned).
    ///
    /// Each file is checked again just before: one that is gone, that is no regular file any more or whose size changed
    /// is left alone. So is one that the system refuses to delete, and the others still go. A backup that is in iCloud
    /// only is deleted without being downloaded.
    ///
    /// # Errors
    ///
    /// Nothing was deleted: [`DestinationError::FolderUnreachable`], [`DestinationError::Busy`], or
    /// [`DestinationError::WriteFailed`] when the system refused the coordinated write.
    pub fn delete(&self, backups: &[ListedBackup]) -> Result<Vec<BackupName>, DestinationError> {
        self.delete_with(backups, &|path| fs::remove_file(path))
    }

    fn delete_with(
        &self,
        backups: &[ListedBackup],
        remove: delete::Remove<'_>,
    ) -> Result<Vec<BackupName>, DestinationError> {
        if backups.is_empty() {
            return Ok(Vec::new());
        }
        self.coordinate(|folder| {
            delete::delete(folder, backups, remove).map_err(|_| DestinationError::FolderUnreachable)
        })
    }

    fn write_source(
        &self,
        source: &Source<'_>,
        name: &BackupName,
        observer: write::Observer<'_>,
    ) -> Result<BackupName, DestinationError> {
        let platform = self.platform.as_ref();
        self.coordinate(|folder| write::write(folder, source, name, platform, observer))
    }

    /// Runs `change` on the folder while no other program uses it.
    fn coordinate<T: Send>(
        &self,
        mut change: impl FnMut(&Path) -> Result<T, DestinationError> + Send,
    ) -> Result<T, DestinationError> {
        // Before the wait for the other programs, which has nothing to say about a missing folder.
        if !self.folder.is_dir() {
            return Err(DestinationError::FolderUnreachable);
        }
        let mut result = Err(DestinationError::WriteFailed);
        self.platform
            .coordinate_writing(&self.folder, COORDINATION_LIMIT, &mut |folder| {
                // Where the folder is now: it may have been moved during the wait.
                result = if leads_to_trash(folder) {
                    Err(DestinationError::FolderUnreachable)
                } else {
                    change(folder)
                };
            })
            .map_err(|e| match e {
                CoordinationError::TimedOut => DestinationError::Busy,
                CoordinationError::Failed if self.folder.is_dir() => DestinationError::WriteFailed,
                CoordinationError::Failed => DestinationError::FolderUnreachable,
            })?;
        result
    }
}

/// What has the exact name of a backup in `folder`, as the volume spells it: a file, a link or a folder.
pub(crate) fn backup_entries(
    folder: &Path,
) -> io::Result<impl Iterator<Item = io::Result<(BackupName, DirEntry)>>> {
    Ok(fs::read_dir(folder)?.filter_map(|entry| {
        entry
            .map(|entry| Some((BackupName::from_os(&entry.file_name())?, entry)))
            .transpose()
    }))
}

/// Decision 3 of #63, the part that touches nothing.
fn check_place(
    folder: &Path,
    data_dir: &DataDir,
    local_dir: &LocalDir,
) -> Result<(), DestinationError> {
    if data_dir.contains(folder) || local_dir.contains(folder) {
        return Err(DestinationError::FolderInContainer);
    }
    if leads_to_trash(folder) {
        return Err(DestinationError::FolderInTrash);
    }
    Ok(())
}

/// Also through a link.
fn is_same_folder(a: &Path, b: &Path) -> bool {
    a == b
        || a.canonicalize()
            .is_ok_and(|a| b.canonicalize().is_ok_and(|b| a == b))
}

/// Also through a link.
fn leads_to_trash(folder: &Path) -> bool {
    is_in_trash(folder) || folder.canonicalize().is_ok_and(|real| is_in_trash(&real))
}

/// `~/.Trash`, iCloud Drive's `.Trash`, and `.Trashes` of the other volumes.
fn is_in_trash(folder: &Path) -> bool {
    folder.components().any(|part| {
        let part = part.as_os_str();
        part.eq_ignore_ascii_case(".Trash") || part.eq_ignore_ascii_case(".Trashes")
    })
}

fn write_test_file(folder: &Path) -> io::Result<()> {
    // The name of a partial, so that a crash here leaves nothing that the next backup does not delete.
    let file = folder.join(random_partial_name());
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&file)?;
    match fs::remove_file(&file) {
        // A backup that runs now, from this Mac or another, took it for a leftover: it was written all the same.
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        removed => removed,
    }
}

#[cfg(test)]
mod tests;
