//! [`DestinationPlatform`] on macOS, with Foundation.

mod coordination;

use std::env;
use std::ffi::CString;
use std::mem::MaybeUninit;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use objc2::rc::{Retained, autoreleasepool};
use objc2::runtime::Bool;
use objc2::{DowncastTarget, MainThreadMarker};
use objc2_foundation::{
    NSData, NSNumber, NSString, NSURL, NSURLBookmarkCreationOptions,
    NSURLBookmarkResolutionOptions, NSURLResourceKey, NSURLUbiquitousItemDownloadingStatusKey,
    NSURLUbiquitousItemDownloadingStatusNotDownloaded, NSURLUbiquitousItemIsDownloadingKey,
    NSURLVolumeAvailableCapacityForImportantUsageKey, NSURLVolumeIsInternalKey,
    NSURLVolumeIsRemovableKey,
};

use super::platform::{
    CoordinatedWrite, CoordinationError, DestinationPlatform, DownloadState, FolderKind,
    ResolvedBookmark,
};

/// Where macOS keeps iCloud Drive, in the home folder.
const ICLOUD_DRIVE: &str = "Library/Mobile Documents";

/// The real thing. It keeps nothing between two calls, so every answer is a fresh one.
#[derive(Debug, Clone, Copy, Default)]
pub struct MacPlatform;

impl MacPlatform {
    #[must_use]
    pub fn new() -> Self {
        Self
    }
}

// The pools: the threads that call this are Rust's, and have none of their own.
impl DestinationPlatform for MacPlatform {
    fn coordinate_writing(
        &self,
        folder: &Path,
        limit: Duration,
        write: CoordinatedWrite<'_>,
    ) -> Result<(), CoordinationError> {
        if MainThreadMarker::new().is_some() {
            // The app would freeze for up to `limit`, and longer if it presents the folder itself.
            tracing::error!("file coordination refused on the main thread");
            return Err(CoordinationError::Failed);
        }
        autoreleasepool(|_| coordination::write(folder, limit, write))
    }

    fn create_bookmark(&self, folder: &Path) -> Option<Vec<u8>> {
        autoreleasepool(|_| {
            // A regular bookmark (ADR-001). By default it would also let any program that reads it into the folder
            // until the next restart.
            NSURL::from_directory_path(folder)?
                .bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
                    NSURLBookmarkCreationOptions::WithoutImplicitSecurityScope,
                    None,
                    None,
                )
                .ok()
                .map(|data| data.to_vec())
        })
    }

    fn resolve_bookmark(&self, bookmark: &[u8]) -> Option<ResolvedBookmark> {
        autoreleasepool(|_| {
            let mut stale = Bool::NO;
            // SAFETY: `stale` is a valid `BOOL` for the whole call, which does not keep the pointer.
            #[allow(unsafe_code, reason = "an out-pointer")]
            let url = unsafe {
                NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
                    &NSData::with_bytes(bookmark),
                    NSURLBookmarkResolutionOptions::WithoutUI
                        | NSURLBookmarkResolutionOptions::WithoutMounting,
                    None,
                    &raw mut stale,
                )
            }
            .ok()?;
            Some(ResolvedBookmark {
                path: url.to_file_path()?,
                stale: stale.as_bool(),
            })
        })
    }

    fn available_space(&self, folder: &Path) -> Option<u64> {
        let for_backups = autoreleasepool(|_| {
            // SAFETY: a constant of Foundation, valid for the life of the process.
            #[allow(unsafe_code, reason = "an extern static")]
            let key = unsafe { NSURLVolumeAvailableCapacityForImportantUsageKey };
            resource_value::<NSNumber>(&*NSURL::from_directory_path(folder)?, key)
                .and_then(|bytes| u64::try_from(bytes.as_i64()).ok())
        });
        larger_space(for_backups, free_space(folder))
    }

    fn folder_kind(&self, folder: &Path) -> FolderKind {
        if env::home_dir().is_some_and(|home| is_in_icloud_drive(folder, &home)) {
            return FolderKind::ICloudDrive;
        }
        // SAFETY: constants of Foundation, valid for the life of the process.
        #[allow(unsafe_code, reason = "extern statics")]
        let (internal, removable) =
            unsafe { (NSURLVolumeIsInternalKey, NSURLVolumeIsRemovableKey) };
        autoreleasepool(|_| {
            let url = NSURL::from_directory_path(folder);
            let is = |key| url.as_ref().is_some_and(|url| flag(url, key));
            // A card in a built-in reader is on an internal bus. No answer: a network volume, or an unplugged disk.
            if is(internal) && !is(removable) {
                FolderKind::Local
            } else {
                FolderKind::External
            }
        })
    }

    fn download_state(&self, file: &Path) -> DownloadState {
        // SAFETY: constants of Foundation, valid for the life of the process.
        #[allow(unsafe_code, reason = "extern statics")]
        let (status, not_downloaded, is_downloading) = unsafe {
            (
                NSURLUbiquitousItemDownloadingStatusKey,
                NSURLUbiquitousItemDownloadingStatusNotDownloaded,
                NSURLUbiquitousItemIsDownloadingKey,
            )
        };
        // Attributes only: nothing here opens the file, which is what would download it.
        autoreleasepool(|_| {
            let Some(url) = NSURL::from_file_path(file) else {
                return DownloadState::Local;
            };
            let evicted = resource_value::<NSString>(&url, status)
                .is_some_and(|status| status.isEqualToString(not_downloaded));
            download_state(evicted, || flag(&url, is_downloading))
        })
    }
}

fn download_state(evicted: bool, is_downloading: impl FnOnce() -> bool) -> DownloadState {
    // An outdated local copy that is being refreshed still has its content.
    if !evicted {
        DownloadState::Local
    } else if is_downloading() {
        DownloadState::Downloading
    } else {
        DownloadState::Evicted
    }
}

/// `None` when the volume has no such fact, or does not answer.
fn resource_value<T: DowncastTarget>(url: &NSURL, key: &NSURLResourceKey) -> Option<Retained<T>> {
    let mut value = None;
    // SAFETY: `value` takes an object of any class; `downcast` checks it before use.
    #[allow(unsafe_code, reason = "the binding cannot know the class of the value")]
    unsafe { url.getResourceValue_forKey_error(&mut value, key) }.ok()?;
    value?.downcast().ok()
}

fn flag(url: &NSURL, key: &NSURLResourceKey) -> bool {
    resource_value::<NSNumber>(url, key).is_some_and(|value| value.as_bool())
}

/// `for_backups` also counts what macOS would delete to make room, but is 0 on volumes that do not know it.
fn larger_space(for_backups: Option<u64>, free: Option<u64>) -> Option<u64> {
    for_backups.filter(|&bytes| bytes > 0).max(free)
}

/// Not `statvfs`: on macOS its block counts have 32 bits, too few for a large disk.
fn free_space(folder: &Path) -> Option<u64> {
    let folder = CString::new(folder.as_os_str().as_bytes()).ok()?;
    let mut stats = MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: a NUL-terminated string and a buffer of the right type, which both outlive the call.
    #[allow(unsafe_code, reason = "std does not know the free space")]
    let status = unsafe { libc::statfs(folder.as_ptr(), stats.as_mut_ptr()) };
    if status != 0 {
        return None;
    }
    // SAFETY: the call succeeded, so it filled the whole structure.
    #[allow(unsafe_code, reason = "filled by the call above")]
    let stats = unsafe { stats.assume_init() };
    // No blocks at all: a volume that does not say.
    (stats.f_blocks > 0).then(|| stats.f_bavail.saturating_mul(stats.f_bsize.into()))
}

/// Also through a link. A folder that is gone is judged by its path alone.
fn is_in_icloud_drive(folder: &Path, home: &Path) -> bool {
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| PathBuf::from(path));
    let drive = home.join(ICLOUD_DRIVE);
    folder.starts_with(&drive) || real(folder).starts_with(real(&drive))
}

#[cfg(test)]
mod tests;
