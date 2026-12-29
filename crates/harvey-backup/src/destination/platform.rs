//! What only the system can answer about a backup folder.

use std::fmt;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// File coordination, bookmarks, and facts about volumes and iCloud: Foundation on macOS, and `FakePlatform`.
///
/// Every call may block, for good on a dead network volume: keep them off the async runtime. None shows a window. None
/// logs a path.
pub trait DestinationPlatform: Send + Sync + fmt::Debug {
    /// Runs `write` while no other program that coordinates its file access (iCloud's included) uses `folder`.
    ///
    /// `write` gets the folder's current path. `Ok`: it ran exactly once, and has returned. `Err`: it did not run and
    /// never will. `limit` is for the wait before `write` starts, not for `write` itself: past it, the implementation
    /// cancels its request and returns [`CoordinationError::TimedOut`].
    fn coordinate_writing(
        &self,
        folder: &Path,
        limit: Duration,
        write: &mut (dyn FnMut(&Path) + Send),
    ) -> Result<(), CoordinationError>;

    /// Data that finds `folder` again after it was renamed or moved. `None`: it cannot be made, and the path alone is
    /// kept.
    fn create_bookmark(&self, folder: &Path) -> Option<Vec<u8>>;

    /// The folder's current path. Mounts nothing. `None`: the folder is gone, or the data is no bookmark.
    fn resolve_bookmark(&self, bookmark: &[u8]) -> Option<PathBuf>;

    /// Bytes that a backup may use on the volume of `folder`; `None` when unknown.
    fn available_space(&self, folder: &Path) -> Option<u64>;

    fn folder_kind(&self, folder: &Path) -> FolderKind;

    /// Never starts a download. [`DownloadState::Local`] outside iCloud, and when unknown.
    fn download_state(&self, file: &Path) -> DownloadState;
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
