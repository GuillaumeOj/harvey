//! Brings back a backup that iCloud evicted from this Mac (#65): [`Downloader`] is the [`CloudDownload`] of the app, over
//! the few system calls of [`Ubiquity`].
//!
//! macOS gives no percentage for a single file outside an app's own iCloud container, so the progress is `None`.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use harvey_core::CoreError;
use harvey_core::backup::restore::{CloudDownload, RestoreFuture};

/// How often a running download is looked at.
const PERIOD: Duration = Duration::from_millis(500);
/// How long the error of an older attempt may still show once a new download started.
const STALE_ERROR: Duration = Duration::from_secs(10);

/// Where the content of a file is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Item {
    /// On this Mac, or iCloud does not manage the file (a missing one included).
    Local,
    /// In iCloud only.
    Remote,
    /// In iCloud only, and the last download failed.
    Failed,
}

/// iCloud could not be asked for the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Refused;

/// The system calls. They may block.
pub trait Ubiquity: Send + Sync + 'static {
    fn item(&self, path: &Path) -> Item;

    /// Asks iCloud for the content, and returns before it comes.
    ///
    /// # Errors
    ///
    /// [`Refused`].
    fn start_download(&self, path: &Path) -> Result<(), Refused>;
}

/// Starts a download, then looks at the file until its content is there. Dropping the future stops the waiting only:
/// iCloud goes on by itself.
#[derive(Debug)]
pub struct Downloader<U> {
    system: Arc<U>,
    period: Duration,
    stale_error: Duration,
}

impl<U: Ubiquity> Downloader<U> {
    pub fn new(system: U) -> Self {
        Self {
            system: Arc::new(system),
            period: PERIOD,
            stale_error: STALE_ERROR,
        }
    }

    /// Runs `call` where it may block.
    async fn ask<T: Send + 'static>(
        &self,
        path: &Path,
        call: impl FnOnce(&U, &Path) -> T + Send + 'static,
    ) -> Result<T, CoreError> {
        let system = Arc::clone(&self.system);
        let path = path.to_owned();
        tokio::task::spawn_blocking(move || call(&system, &path))
            .await
            .map_err(|_| CoreError::Internal)
    }
}

impl<U: Ubiquity> CloudDownload for Downloader<U> {
    fn ensure_local<'a>(
        &'a self,
        path: &'a Path,
        progress: &'a (dyn Fn(Option<u8>) + Send + Sync),
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            let before = self.ask(path, U::item).await?;
            if before == Item::Local {
                return Ok(());
            }
            progress(None);
            if self.ask(path, U::start_download).await?.is_err() {
                tracing::warn!("iCloud refused to download a backup");
                return Err(CoreError::Storage);
            }
            // `Failed` before the start is an older attempt, and macOS may take a moment to forget it.
            let mut stale = before == Item::Failed;
            let started = tokio::time::Instant::now();
            loop {
                tokio::time::sleep(self.period).await;
                match self.ask(path, U::item).await? {
                    Item::Local => return Ok(()),
                    Item::Remote => stale = false,
                    Item::Failed if stale && started.elapsed() < self.stale_error => {}
                    Item::Failed => {
                        tracing::warn!("iCloud could not download a backup");
                        return Err(CoreError::Storage);
                    }
                }
            }
        })
    }
}

/// The iCloud of this build: the real one on macOS; with `fake-platform` or on another OS, every file is local.
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
pub fn platform() -> Arc<dyn CloudDownload> {
    Arc::new(Downloader::new(macos::System))
}

/// The iCloud of this build: the real one on macOS; with `fake-platform` or on another OS, every file is local.
#[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
pub fn platform() -> Arc<dyn CloudDownload> {
    Arc::new(harvey_core::backup::restore::AlwaysLocal)
}

#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
pub(crate) mod macos {
    use std::path::Path;

    use objc2::rc::{Retained, autoreleasepool};
    use objc2::runtime::AnyObject;
    use objc2_foundation::{
        NSFileManager, NSNumber, NSString, NSURL, NSURLIsUbiquitousItemKey, NSURLResourceKey,
        NSURLUbiquitousItemDownloadingErrorKey, NSURLUbiquitousItemDownloadingStatusKey,
        NSURLUbiquitousItemDownloadingStatusNotDownloaded,
    };

    use super::{Item, Refused, Ubiquity};

    /// The keys used here and their values are constants of Foundation.
    macro_rules! constant {
        ($name:ident) => {{
            // SAFETY: a constant string of Foundation, valid for the life of the process.
            #[allow(unsafe_code, reason = "an extern static of Foundation")]
            unsafe {
                $name
            }
        }};
    }

    /// `None`: the system does not say. `url` caches what it reads, so make a new one to read again.
    fn resource(url: &NSURL, key: &NSURLResourceKey) -> Option<Retained<AnyObject>> {
        let mut value = None;
        // SAFETY: the call only sets `value`, an out-parameter that lives through it, and every caller checks its type
        // with `downcast`.
        #[allow(
            unsafe_code,
            reason = "an untyped out-parameter, checked by the callers"
        )]
        let result = unsafe { url.getResourceValue_forKey_error(&mut value, key) };
        result.ok()?;
        value
    }

    /// Whether iCloud manages `url`; `None` when the system does not say.
    pub(crate) fn is_ubiquitous(url: &NSURL) -> Option<bool> {
        let answer = resource(url, constant!(NSURLIsUbiquitousItemKey))?;
        Some(answer.downcast::<NSNumber>().ok()?.as_bool())
    }

    fn is_evicted(url: &NSURL) -> bool {
        resource(url, constant!(NSURLUbiquitousItemDownloadingStatusKey))
            .and_then(|status| status.downcast::<NSString>().ok())
            .is_some_and(|status| {
                status.isEqualToString(constant!(NSURLUbiquitousItemDownloadingStatusNotDownloaded))
            })
    }

    #[derive(Debug, Clone, Copy)]
    pub(super) struct System;

    impl Ubiquity for System {
        fn item(&self, path: &Path) -> Item {
            autoreleasepool(|_| {
                let Some(url) = NSURL::from_file_path(path) else {
                    return Item::Local;
                };
                if is_ubiquitous(&url) != Some(true) || !is_evicted(&url) {
                    return Item::Local;
                }
                match resource(&url, constant!(NSURLUbiquitousItemDownloadingErrorKey)) {
                    Some(_) => Item::Failed,
                    None => Item::Remote,
                }
            })
        }

        fn start_download(&self, path: &Path) -> Result<(), Refused> {
            autoreleasepool(|_| {
                let url = NSURL::from_file_path(path).ok_or(Refused)?;
                // The error is dropped: its text names the file.
                NSFileManager::defaultManager()
                    .startDownloadingUbiquitousItemAtURL_error(&url)
                    .map_err(|_| Refused)
            })
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_file_out_of_icloud_is_local() {
            let tmp = tempfile::tempdir().unwrap();
            let path = tmp.path().join("b.harvey-backup");
            assert_eq!(System.item(&path), Item::Local, "missing");
            std::fs::write(&path, "x").unwrap();
            assert_eq!(System.item(&path), Item::Local);
        }

        #[test]
        fn a_file_out_of_icloud_cannot_be_downloaded() {
            let tmp = tempfile::tempdir().unwrap();
            let path = tmp.path().join("b.harvey-backup");
            std::fs::write(&path, "x").unwrap();
            assert_eq!(System.start_download(&path), Err(Refused));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::Mutex;

    use super::*;

    /// Answers `items` in turn, then the last one for ever.
    struct Script {
        items: Mutex<VecDeque<Item>>,
        refuses: bool,
        started: Arc<Mutex<u32>>,
    }

    impl Ubiquity for Script {
        fn item(&self, _: &Path) -> Item {
            let mut items = self.items.lock().unwrap();
            if items.len() > 1 {
                items.pop_front().unwrap()
            } else {
                items[0]
            }
        }

        fn start_download(&self, _: &Path) -> Result<(), Refused> {
            *self.started.lock().unwrap() += 1;
            if self.refuses { Err(Refused) } else { Ok(()) }
        }
    }

    /// The result, how many downloads were started, and the progress.
    async fn run(items: &[Item], refuses: bool) -> (Result<(), CoreError>, u32, Vec<Option<u8>>) {
        let started = Arc::new(Mutex::new(0));
        let cloud = Downloader {
            system: Arc::new(Script {
                items: Mutex::new(items.iter().copied().collect()),
                refuses,
                started: Arc::clone(&started),
            }),
            period: Duration::from_millis(100),
            stale_error: Duration::from_millis(500),
        };
        let seen = Mutex::new(Vec::new());
        let progress = |pct| seen.lock().unwrap().push(pct);
        let result = cloud.ensure_local(Path::new("/x"), &progress).await;
        let started = *started.lock().unwrap();
        (result, started, seen.into_inner().unwrap())
    }

    #[tokio::test]
    async fn a_local_file_is_left_alone() {
        assert_eq!(run(&[Item::Local], false).await, (Ok(()), 0, vec![]));
    }

    #[tokio::test(start_paused = true)]
    async fn an_evicted_file_is_downloaded_and_waited_for() {
        use Item::{Failed, Local, Remote};
        for items in [
            [Remote, Remote, Remote, Local],
            // The error of an older attempt.
            [Failed, Remote, Remote, Local],
            // It still shows after the start.
            [Failed, Failed, Remote, Local],
            [Failed, Failed, Failed, Local],
        ] {
            assert_eq!(run(&items, false).await, (Ok(()), 1, vec![None]));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn an_error_of_icloud_is_a_storage_error() {
        let failed = (Err(CoreError::Storage), 1, vec![None]);
        assert_eq!(run(&[Item::Remote], true).await, failed);
        assert_eq!(
            run(&[Item::Remote, Item::Remote, Item::Failed], false).await,
            failed
        );
        // The older error is gone, so this one is new; and one that stays is not an older one.
        assert_eq!(
            run(&[Item::Failed, Item::Remote, Item::Failed], false).await,
            failed
        );
        assert_eq!(run(&[Item::Failed], false).await, failed);
    }
}
