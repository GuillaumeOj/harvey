//! Opens an external link in the default macOS app (§6.10). The caller (`link_open`) checks the scheme first; the
//! webview never navigates. The real opener is `NSWorkspace`; the fake records what it was asked to open.

use std::fmt;

/// Why a link did not open. Holds no part of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenError {
    /// The system cannot read the text as a URL.
    Malformed,
    /// The system found no app for it, or refused.
    Failed,
}

pub trait LinkOpener: fmt::Debug + Send + Sync {
    fn open(&self, url: &str) -> Result<(), OpenError>;
}

/// The opener of this build: `NSWorkspace` on macOS, the fake otherwise or with `fake-platform` (so also in the e2e
/// app).
pub fn platform() -> Box<dyn LinkOpener> {
    #[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
    let opener = real::Workspace;
    #[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
    let opener = FakeOpener::default();
    Box::new(opener)
}

#[cfg(any(test, not(target_os = "macos"), feature = "fake-platform"))]
pub use fake::FakeOpener;

#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod real {
    use objc2::rc::Retained;
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSString, NSURL};

    use super::{LinkOpener, OpenError};

    #[derive(Debug, Clone, Copy)]
    pub struct Workspace;

    impl LinkOpener for Workspace {
        fn open(&self, url: &str) -> Result<(), OpenError> {
            let url = ns_url(url).ok_or(OpenError::Malformed)?;
            if NSWorkspace::sharedWorkspace().openURL(&url) {
                Ok(())
            } else {
                Err(OpenError::Failed)
            }
        }
    }

    fn ns_url(url: &str) -> Option<Retained<NSURL>> {
        NSURL::URLWithString(&NSString::from_str(url))
    }

    #[cfg(test)]
    mod tests {
        use super::super::{LinkOpener, OpenError};
        use super::{Workspace, ns_url};

        #[test]
        fn builds_a_url_or_says_it_is_malformed() {
            for url in [
                "https://exemple.test/a?b=c#d",
                "mailto:a@exemple.test",
                "tel:+33123456789",
            ] {
                assert!(ns_url(url).is_some(), "{url}");
            }
            // Never reaches `openURL`: nothing opens on the machine that runs the tests.
            assert_eq!(
                Workspace.open("https://exemple.test:abc/"),
                Err(OpenError::Malformed)
            );
        }
    }
}

#[cfg(any(test, not(target_os = "macos"), feature = "fake-platform"))]
mod fake {
    use std::sync::{Mutex, PoisonError};

    use super::{LinkOpener, OpenError};

    /// Opens nothing: records each URL and answers `Ok`, or the error it was built with.
    #[derive(Debug, Default)]
    pub struct FakeOpener {
        error: Option<OpenError>,
        opened: Mutex<Vec<String>>,
    }

    impl FakeOpener {
        pub fn failing(error: OpenError) -> Self {
            Self {
                error: Some(error),
                ..Self::default()
            }
        }

        /// Every URL that reached the opener, in order.
        pub fn opened(&self) -> Vec<String> {
            self.opened
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone()
        }
    }

    impl LinkOpener for FakeOpener {
        fn open(&self, url: &str) -> Result<(), OpenError> {
            self.opened
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(url.to_owned());
            self.error.map_or(Ok(()), Err)
        }
    }
}
