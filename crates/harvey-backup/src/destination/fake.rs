//! In-memory [`DestinationPlatform`]: for tests, and for builds without Foundation.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use std::{fmt, io};

use super::platform::{
    CoordinatedWrite, CoordinationError, DestinationPlatform, DownloadState, FolderKind, Renamer,
    ResolvedBookmark,
};

/// Says yes to everything until told otherwise: coordination is a direct call, a bookmark is the path itself, the space
/// is unknown, folders are [`FolderKind::Local`] and files [`DownloadState::Local`].
#[derive(Default)]
pub struct FakePlatform(Mutex<State>);

#[derive(Default)]
struct State {
    coordination: Option<CoordinationError>,
    moved: BTreeMap<PathBuf, PathBuf>,
    stale: bool,
    available_space: Option<u64>,
    kind: Option<FolderKind>,
    downloads: BTreeMap<OsString, DownloadState>,
}

impl FakePlatform {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Makes every coordinated write fail at once with `error`, until it is set to `None`.
    pub fn set_coordination_error(&self, error: Option<CoordinationError>) {
        self.lock().coordination = error;
    }

    /// Makes the bookmarks of `from` lead to `to`. The folder itself is the test's to move.
    pub fn set_moved(&self, from: impl Into<PathBuf>, to: impl Into<PathBuf>) {
        self.lock().moved.insert(from.into(), to.into());
    }

    /// Makes every bookmark that still leads somewhere out of date.
    pub fn set_stale_bookmarks(&self, stale: bool) {
        self.lock().stale = stale;
    }

    pub fn set_available_space(&self, bytes: Option<u64>) {
        self.lock().available_space = bytes;
    }

    pub fn set_folder_kind(&self, kind: FolderKind) {
        self.lock().kind = Some(kind);
    }

    /// The state of every file named `file_name`, in any folder.
    pub fn set_download_state(&self, file_name: impl Into<OsString>, state: DownloadState) {
        self.lock().downloads.insert(file_name.into(), state);
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// No path and no name.
impl fmt::Debug for FakePlatform {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FakePlatform").finish_non_exhaustive()
    }
}

/// Nobody to tell.
pub(super) struct PlainRenamer;

impl Renamer for PlainRenamer {
    fn rename(
        &self,
        _from: &Path,
        _to: &Path,
        rename: &mut dyn FnMut() -> io::Result<()>,
    ) -> io::Result<()> {
        rename()
    }
}

impl DestinationPlatform for FakePlatform {
    fn coordinate_writing(
        &self,
        folder: &Path,
        _limit: Duration,
        write: CoordinatedWrite<'_>,
    ) -> Result<(), CoordinationError> {
        let error = self.lock().coordination;
        match error {
            Some(error) => Err(error),
            None => {
                write(folder, &PlainRenamer);
                Ok(())
            }
        }
    }

    fn create_bookmark(&self, folder: &Path) -> Option<Vec<u8>> {
        folder
            .is_dir()
            .then(|| folder.as_os_str().as_bytes().to_owned())
    }

    fn resolve_bookmark(&self, bookmark: &[u8]) -> Option<ResolvedBookmark> {
        let path = PathBuf::from(OsString::from_vec(bookmark.to_owned()));
        let state = self.lock();
        let path = state.moved.get(&path).cloned().unwrap_or(path);
        let stale = state.stale;
        path.is_dir().then_some(ResolvedBookmark { path, stale })
    }

    fn available_space(&self, _folder: &Path) -> Option<u64> {
        self.lock().available_space
    }

    fn folder_kind(&self, _folder: &Path) -> FolderKind {
        self.lock().kind.unwrap_or(FolderKind::Local)
    }

    fn download_state(&self, file: &Path) -> DownloadState {
        let name: &OsStr = file.file_name().unwrap_or_default();
        let known = self.lock().downloads.get(name).copied();
        known.unwrap_or(DownloadState::Local)
    }
}
