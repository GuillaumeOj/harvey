//! Where a backup file comes from: the traits over the backup folder and iCloud.

use std::path::{Path, PathBuf};

use super::RestoreFuture;
use crate::CoreError;

/// What a missing backup is called in `NotFound`.
pub(in crate::backup) const NOT_FOUND: CoreError = CoreError::NotFound { entity: "backup" };

/// Finds the file of a backup of the backup folder: [`BackupRunner`](crate::backup::BackupRunner).
pub trait BackupLocator: Send + Sync {
    /// The file of the listed backup `id`, whose content may be in iCloud only. `NotFound { entity: "backup" }` when there
    /// is none, and the error of the folder when it does not answer.
    fn locate<'a>(&'a self, id: &'a str) -> RestoreFuture<'a, PathBuf>;
}

/// Brings back a file that iCloud removed from this Mac to save space.
pub trait CloudDownload: Send + Sync {
    /// Returns once the content of `path` is on this Mac: at once, without calling `progress`, when it already is or when
    /// iCloud does not manage it. `progress` gets the percentage, or `None` when the system does not say.
    ///
    /// No time limit: the user cancels, which drops the future. An error of iCloud is `Storage`. A file that does not
    /// exist is not an error here: opening it says so.
    fn ensure_local<'a>(
        &'a self,
        path: &'a Path,
        progress: &'a (dyn Fn(Option<u8>) + Send + Sync),
    ) -> RestoreFuture<'a, ()>;
}

/// For the systems without iCloud: every file is local.
#[derive(Debug, Clone, Copy, Default)]
pub struct AlwaysLocal;

impl CloudDownload for AlwaysLocal {
    fn ensure_local<'a>(
        &'a self,
        _: &'a Path,
        _: &'a (dyn Fn(Option<u8>) + Send + Sync),
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }
}

/// A scripted iCloud: reports `steps`, then ends as `outcome` says.
#[cfg(feature = "test-util")]
#[derive(Debug, Clone)]
pub struct FakeCloudDownload {
    /// The reported percentages.
    pub steps: Vec<Option<u8>>,
    /// `None`: the download never ends.
    pub outcome: Option<Result<(), CoreError>>,
}

#[cfg(feature = "test-util")]
impl CloudDownload for FakeCloudDownload {
    fn ensure_local<'a>(
        &'a self,
        _: &'a Path,
        progress: &'a (dyn Fn(Option<u8>) + Send + Sync),
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            for step in &self.steps {
                progress(*step);
            }
            match self.outcome {
                Some(outcome) => outcome,
                None => std::future::pending().await,
            }
        })
    }
}
