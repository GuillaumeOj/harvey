//! `applicationShouldTerminate:`, which tao's app delegate does not implement: Dock › Quitter, logout and shutdown ask
//! the app through it before they end the process.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::OnceLock;

use crate::platform;

/// `NSApplication.TerminateReply`, without « cancel »: Harvey never cancels a logout.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TerminateReply {
    /// End the process.
    Now,
    /// Wait for [`reply`], then end the process.
    Later,
}

impl TerminateReply {
    /// The raw `NSApplication.TerminateReply` (0 is « cancel »).
    fn raw(self) -> isize {
        match self {
            Self::Now => 1,
            Self::Later => 2,
        }
    }
}

/// Why the handler could not be installed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstallError {
    NoDelegate,
    NotMainThread,
    /// The app delegate has its own `applicationShouldTerminate:` (a tao update), or a handler was installed before.
    AlreadyThere,
}

type Handler = Box<dyn Fn() -> TerminateReply + Send + Sync>;

static HANDLER: OnceLock<Handler> = OnceLock::new();

/// What AppKit gets. A panic must not cross into Swift: it answers « now », as if there were no handler.
fn answer(handler: Option<&Handler>) -> isize {
    handler
        .and_then(|handler| catch_unwind(AssertUnwindSafe(handler)).ok())
        .unwrap_or(TerminateReply::Now)
        .raw()
}

extern "C" fn should_terminate() -> isize {
    answer(HANDLER.get())
}

/// Lets `handler` answer AppKit when it asks whether the app may terminate. Call it once, on the main thread, after the
/// app delegate is set. `handler` runs on the main thread and must return at once; after [`TerminateReply::Later`], the
/// run loop goes on (in AppKit's modal mode) until [`reply`].
///
/// # Errors
///
/// [`InstallError`]; the app then terminates without asking, as it does without this call.
pub fn install(
    handler: impl Fn() -> TerminateReply + Send + Sync + 'static,
) -> Result<(), InstallError> {
    if HANDLER.set(Box::new(handler)).is_err() {
        return Err(InstallError::AlreadyThere);
    }
    match platform::install_should_terminate(should_terminate) {
        0 => Ok(()),
        1 => Err(InstallError::NoDelegate),
        2 => Err(InstallError::NotMainThread),
        _ => Err(InstallError::AlreadyThere),
    }
}

/// Tells AppKit to end the process after a [`TerminateReply::Later`]. Any thread; returns at once.
pub fn reply() {
    platform::reply_should_terminate();
}

#[cfg(test)]
mod tests {
    use super::{Handler, InstallError, TerminateReply, answer, install};

    #[test]
    fn replies_are_the_appkit_values_and_never_cancel() {
        let handler = |reply| -> Handler { Box::new(move || reply) };
        assert_eq!(answer(Some(&handler(TerminateReply::Now))), 1);
        assert_eq!(answer(Some(&handler(TerminateReply::Later))), 2);
        assert_eq!(answer(None), 1);
        let panics: Handler = Box::new(|| panic!("on purpose"));
        assert_eq!(answer(Some(&panics)), 1);
    }

    /// Links and calls the Swift function. Tests run off the main thread, so nothing is installed.
    #[test]
    fn installs_once_and_on_the_main_thread_only() {
        let first = install(|| TerminateReply::Now);
        if cfg!(all(target_os = "macos", not(feature = "fake-platform"))) {
            assert_eq!(first, Err(InstallError::NotMainThread));
        } else {
            assert_eq!(first, Ok(()));
        }
        assert_eq!(
            install(|| TerminateReply::Now),
            Err(InstallError::AlreadyThere)
        );
    }
}
