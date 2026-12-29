//! What only the system can answer about a backup folder.

use std::path::{Path, PathBuf};
use std::time::Duration;
use std::{fmt, io};

use crate::sys::rename_exclusive;

/// File coordination, bookmarks, and facts about volumes and iCloud: Foundation on macOS, and `FakePlatform`.
///
/// Every call may block, for good on a dead network volume: keep them off the async runtime. None shows a window. None
/// logs a path.
pub trait DestinationPlatform: Send + Sync + fmt::Debug {
    /// Runs `write` while no other program that coordinates its file access (iCloud's included) uses `folder`.
    ///
    /// `write` gets the folder's current path, and must do its renames through the [`Renamer`]. `Ok`: it ran exactly
    /// once, and has returned. `Err`: it did not run and never will. `limit` is for the wait before `write` starts, not
    /// for `write` itself: past it, the implementation cancels its request and returns [`CoordinationError::TimedOut`].
    ///
    /// Never call it on the main thread: it is refused there.
    fn coordinate_writing(
        &self,
        folder: &Path,
        limit: Duration,
        write: CoordinatedWrite<'_>,
    ) -> Result<(), CoordinationError>;

    /// Data that finds `folder` again after it was renamed or moved. `None`: it cannot be made, and the path alone is
    /// kept.
    fn create_bookmark(&self, folder: &Path) -> Option<Vec<u8>>;

    /// Where the folder is now. Mounts nothing. `None`: the folder is gone, or the data is no bookmark.
    fn resolve_bookmark(&self, bookmark: &[u8]) -> Option<ResolvedBookmark>;

    /// Bytes that a backup may use on the volume of `folder`; `None` when unknown.
    fn available_space(&self, folder: &Path) -> Option<u64>;

    fn folder_kind(&self, folder: &Path) -> FolderKind;

    /// The root of this user's iCloud Drive, as the system's folder panel gives it; `None` when it is not there.
    fn icloud_drive(&self) -> Option<PathBuf>;

    /// Never starts a download. [`DownloadState::Local`] outside iCloud, and when unknown.
    fn download_state(&self, file: &Path) -> DownloadState;
}

/// What runs inside [`DestinationPlatform::coordinate_writing`].
pub type CoordinatedWrite<'a> = &'a mut (dyn FnMut(&Path, &dyn Renamer) + Send);

/// Renames inside a coordinated write, so that the programs that watch the folder follow the file.
pub trait Renamer {
    /// Renames `from` to `to`, and never replaces `to`. Without an implementation of its own, it tells nobody.
    ///
    /// # Errors
    ///
    /// [`io::ErrorKind::AlreadyExists`] when `to` exists; else the failure of the rename.
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        rename_exclusive(from, to)
    }
}

/// A bookmark that still leads somewhere. `Debug` hides the path.
#[derive(Clone, PartialEq, Eq)]
pub struct ResolvedBookmark {
    pub path: PathBuf,
    /// The data is out of date: replace it with a new bookmark of `path`.
    pub stale: bool,
}

/// No path.
impl fmt::Debug for ResolvedBookmark {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ResolvedBookmark")
            .field("stale", &self.stale)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum CoordinationError {
    /// Another program kept the folder until the limit.
    #[error("file coordination timed out")]
    TimedOut,
    #[error("file coordination failed")]
    Failed,
}

/// Where a folder is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderKind {
    ICloudDrive,
    /// On an internal disk of this Mac.
    Local,
    /// On a removable disk or a network volume.
    External,
}

/// Whether the content of a file is on this Mac.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DownloadState {
    Local,
    Downloading,
    /// In iCloud only.
    Evicted,
}
