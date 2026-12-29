//! The main window (#47): closing it hides it, because Harvey keeps running in the menu bar (FR-151), and it comes
//! back from the Dock, the menu bar icon, the app menu or a `harvey://` link.

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

use crate::focus_fullscreen::FocusFullscreen;
use crate::startup::Startup;
use crate::{MAIN_WINDOW, create_main_window, quit};

/// How long leaving full screen may take. Later than this, macOS refused and the user moved on: do not hide the window
/// under them.
const LEAVE_FULLSCREEN: Duration = Duration::from_secs(3);

/// What the close button (or ⌘W) of the main window does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseAction {
    Hide,
    /// Hiding a full-screen window leaves a black Space behind: leave full screen first, hide once that settled.
    LeaveFullscreenThenHide,
    /// Startup failed: there is nothing to keep running, and a hidden instance would keep the app lock.
    Quit,
}

/// Decides what closing the main window does.
pub fn close_action(startup_failed: bool, fullscreen: bool) -> CloseAction {
    match (startup_failed, fullscreen) {
        (true, _) => CloseAction::Quit,
        (false, true) => CloseAction::LeaveFullscreenThenHide,
        (false, false) => CloseAction::Hide,
    }
}

/// Remembers that the main window must be hidden once it has left full screen. Managed by the app.
#[derive(Debug, Default)]
pub struct HideAfterFullscreen(Mutex<Option<Instant>>);

impl HideAfterFullscreen {
    fn asked(&self) -> MutexGuard<'_, Option<Instant>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn ask(&self, now: Instant) {
        *self.asked() = Some(now);
    }

    /// Whether the window is still leaving full screen to be hidden. tao says « not full screen » as soon as it is asked
    /// to leave, so this is what tells a second close that the transition is under way.
    pub(crate) fn pending(&self, now: Instant) -> bool {
        self.asked()
            .is_some_and(|at| now.saturating_duration_since(at) <= LEAVE_FULLSCREEN)
    }

    /// The window is shown again: it stays.
    fn cancel(&self) {
        *self.asked() = None;
    }

    /// The full-screen state settled. Whether to hide the window now. Spends the request.
    fn settled(&self, fullscreen: bool, now: Instant) -> bool {
        let asked = self.asked().take();
        !fullscreen && asked.is_some_and(|at| now.saturating_duration_since(at) <= LEAVE_FULLSCREEN)
    }
}

/// The user closed the main window. The caller prevented the close.
pub(crate) fn on_close<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let failed = app.state::<Startup>().has_failed();
    // A second ⌘W while leaving full screen: hiding now would leave the black Space the first one avoids.
    if !failed && app.state::<HideAfterFullscreen>().pending(Instant::now()) {
        return;
    }
    // When focus mode just asked to leave full screen, tao already says « not full screen » while the window still
    // animates out: hiding it now would leave the black Space too.
    let fullscreen = window.is_fullscreen().unwrap_or(false)
        || app
            .state::<FocusFullscreen>()
            .leaving_fullscreen(MAIN_WINDOW);
    let done = match close_action(failed, fullscreen) {
        CloseAction::Quit => {
            quit::quit_now(app);
            Ok(())
        }
        CloseAction::Hide => window.hide(),
        CloseAction::LeaveFullscreenThenHide => {
            app.state::<HideAfterFullscreen>().ask(Instant::now());
            window.set_fullscreen(false)
        }
    };
    if done.is_err() {
        tracing::warn!("the main window could not be hidden");
    }
}

/// The full-screen state of the main window settled: hides it if it was closed in full screen.
pub(crate) fn on_fullscreen_settled<R: Runtime>(window: &WebviewWindow<R>, fullscreen: bool) {
    let hide = window
        .state::<HideAfterFullscreen>()
        .settled(fullscreen, Instant::now());
    if hide && window.hide().is_err() {
        tracing::warn!("the main window could not be hidden");
    }
}

/// Call before showing a window from a menu. The menu bar icon does not activate the app, and after
/// « Masquer Harvey » (⌘H) no window counts as visible, so `set_focus` would not activate it either.
pub(crate) fn unhide_app<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    if let Err(e) = app.show() {
        tracing::warn!(error = %e, "the app could not be unhidden");
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// Brings the main window to the front, building it again if it is gone.
pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    app.state::<HideAfterFullscreen>().cancel();
    unhide_app(app);
    let shown = match app.get_webview_window(MAIN_WINDOW) {
        Some(window) => window
            .unminimize()
            .and_then(|()| window.show())
            .and_then(|()| window.set_focus()),
        None => create_main_window(app),
    };
    if let Err(e) = shown {
        tracing::warn!(error = %e, "the main window could not be shown again");
    }
}

/// Startup failed: the window shows the error, so it must be visible if it was closed during a long migration. Never
/// builds it: a quick failure comes before `setup` did, and two windows cannot share a label.
pub(crate) fn show_startup_error<R: Runtime>(app: &AppHandle<R>) {
    app.state::<HideAfterFullscreen>().cancel();
    let hidden = app
        .get_webview_window(MAIN_WINDOW)
        .is_some_and(|window| !window.is_visible().unwrap_or(true));
    if hidden {
        show_main_window(app);
    }
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use tauri::Manager;

    use super::{
        CloseAction, HideAfterFullscreen, LEAVE_FULLSCREEN, close_action, show_startup_error,
    };

    #[test]
    fn a_quick_startup_failure_builds_no_window() {
        let app = tauri::test::mock_app();
        app.manage(HideAfterFullscreen::default());
        show_startup_error(app.handle());
        assert!(app.webview_windows().is_empty());
    }

    #[test]
    fn closing_hides_and_quits_only_when_startup_failed() {
        assert_eq!(close_action(false, false), CloseAction::Hide);
        assert_eq!(
            close_action(false, true),
            CloseAction::LeaveFullscreenThenHide
        );
        assert_eq!(close_action(true, false), CloseAction::Quit);
        assert_eq!(close_action(true, true), CloseAction::Quit);
    }

    #[test]
    fn the_window_hides_once_it_left_full_screen() {
        let (hide, now) = (HideAfterFullscreen::default(), Instant::now());
        assert!(!hide.settled(false, now), "nobody closed it");
        hide.ask(now);
        assert!(hide.settled(false, now + LEAVE_FULLSCREEN));
        assert!(!hide.settled(false, now), "once only");
    }

    #[test]
    fn a_close_is_ignored_while_the_window_leaves_full_screen() {
        let (hide, now) = (HideAfterFullscreen::default(), Instant::now());
        assert!(!hide.pending(now), "nobody closed it");
        hide.ask(now);
        assert!(hide.pending(now + LEAVE_FULLSCREEN));
        assert!(!hide.pending(now + LEAVE_FULLSCREEN * 2), "macOS refused");
        assert!(
            hide.settled(false, now),
            "asking does not spend the request"
        );
        assert!(!hide.pending(now), "hidden");
    }

    #[test]
    fn the_window_stays_when_macos_refused_or_it_was_shown_again() {
        let (hide, now) = (HideAfterFullscreen::default(), Instant::now());
        hide.ask(now);
        assert!(!hide.settled(true, now));
        assert!(!hide.settled(false, now), "the refusal spent the request");
        hide.ask(now);
        assert!(!hide.settled(false, now + LEAVE_FULLSCREEN * 2));
        hide.ask(now);
        hide.cancel();
        assert!(!hide.settled(false, now));
    }
}
