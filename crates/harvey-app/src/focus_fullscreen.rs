//! Editor focus mode and native full screen (#53). `window_focus_fullscreen({ enter })` puts the window in full screen
//! when focus mode starts and brings it back when focus mode ends, but only if focus mode itself entered full
//! screen: a full screen the user chose stays. The memory is one flag per window (`entered_by_focus`), decided by
//! the first `enter: true`.
//!
//! [`FocusFullscreen`] is the pure state: it talks to the window through [`FullscreenWindow`], so the decisions
//! are tested without a window. `lib.rs` feeds it the window events: a debounced settle emits
//! [`FocusFullscreenChanged`], so the UI learns the real state whoever caused it (the macOS animation lasts about
//! 0.5 s, so `is_fullscreen()` right after a request says nothing).

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// The window must stop resizing for this long before its full-screen state counts as settled. Resizes of the macOS
/// transition come every frame, so any quiet gap is the end of it.
pub const SETTLE: Duration = Duration::from_millis(250);

/// The full-screen state of the window after a request: the one it is in or heading to, not guaranteed settled.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct FocusFullscreenState {
    pub fullscreen: bool,
}

/// The native full-screen state settled (entered or left, whoever caused it). Emitted to the `main` window.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct FocusFullscreenChanged {
    pub fullscreen: bool,
}

/// Written by hand, like the other events.
impl tauri_specta::Event for FocusFullscreenChanged {
    const NAME: &'static str = "focus-fullscreen-changed";
}

/// The window refused or could not answer. No detail on purpose: nothing of the window reaches a log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowError;

/// The two window operations the decisions need.
pub trait FullscreenWindow {
    fn is_fullscreen(&self) -> Result<bool, WindowError>;
    /// Requests the change and returns without waiting for the system animation.
    fn set_fullscreen(&self, fullscreen: bool) -> Result<(), WindowError>;
}

impl<R: tauri::Runtime> FullscreenWindow for tauri::WebviewWindow<R> {
    fn is_fullscreen(&self) -> Result<bool, WindowError> {
        tauri::WebviewWindow::is_fullscreen(self).map_err(|_| WindowError)
    }

    fn set_fullscreen(&self, fullscreen: bool) -> Result<(), WindowError> {
        tauri::WebviewWindow::set_fullscreen(self, fullscreen).map_err(|_| WindowError)
    }
}

#[derive(Debug, Default)]
struct WindowState {
    /// Focus mode put the window in full screen, so focus mode's exit takes it out.
    entered_by_focus: bool,
    /// The last settled full-screen state (`false` before the first one).
    settled: bool,
    /// Bumped by every resize; a settle timer only counts if it is still the latest.
    generation: u64,
}

/// The per-window memory. Managed by the app. Requests are serialised by `requests`: last write wins. `windows` is
/// only ever held for a few instructions, never across a call to the window: the window event handlers
/// ([`Self::resized`], [`Self::forget`]) run on the main thread, which is also the thread a window call waits for.
#[derive(Debug, Default)]
pub struct FocusFullscreen {
    requests: Mutex<()>,
    windows: Mutex<HashMap<String, WindowState>>,
}

impl FocusFullscreen {
    /// `window_focus_fullscreen`: see the module doc. Idempotent, never waits for the animation. A platform error
    /// leaves the memory as it was.
    pub fn request<W: FullscreenWindow>(
        &self,
        label: &str,
        enter: bool,
        window: &W,
    ) -> Result<FocusFullscreenState, WindowError> {
        let _serial = self
            .requests
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let entered_by_focus = self
            .windows
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .entry(label.to_owned())
            .or_default()
            .entered_by_focus;
        // The window calls below wait for the main thread: `windows` is not held across them.
        let (fullscreen, remember) = if enter {
            if entered_by_focus || window.is_fullscreen()? {
                (true, entered_by_focus)
            } else {
                window.set_fullscreen(true)?;
                (true, true)
            }
        } else if entered_by_focus {
            window.set_fullscreen(false)?;
            (false, false)
        } else {
            (window.is_fullscreen()?, false)
        };
        self.windows
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .entry(label.to_owned())
            .or_default()
            .entered_by_focus = remember;
        Ok(FocusFullscreenState { fullscreen })
    }

    /// The window resized: starts a new settle period and returns its generation (see [`Self::settle`]).
    pub fn resized(&self, label: &str) -> u64 {
        let mut windows = self
            .windows
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let state = windows.entry(label.to_owned()).or_default();
        state.generation += 1;
        state.generation
    }

    /// Whether `generation` is still the latest resize (a cheap check before reading the window).
    pub fn is_latest(&self, label: &str, generation: u64) -> bool {
        self.windows
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(label)
            .is_some_and(|state| state.generation == generation)
    }

    /// The settle period of `generation` ended with the window in `fullscreen`. Returns whether to emit the event:
    /// only when the resizes went on no more and the state differs from the last settled one. A window seen
    /// leaving full screen by other means forgets that focus mode entered it.
    pub fn settle(&self, label: &str, generation: u64, fullscreen: bool) -> bool {
        let mut windows = self
            .windows
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(state) = windows.get_mut(label) else {
            return false;
        };
        if state.generation != generation || state.settled == fullscreen {
            return false;
        }
        if state.settled && !fullscreen {
            state.entered_by_focus = false;
        }
        state.settled = fullscreen;
        true
    }

    /// The window closed.
    pub fn forget(&self, label: &str) {
        self.windows
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(label);
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;

    /// A window that applies a change at once, or never (`entering`: macOS animation, `is_fullscreen` stays false).
    struct Fake {
        fullscreen: Cell<bool>,
        animating: bool,
        fail: bool,
        sets: Cell<u32>,
    }

    impl Fake {
        fn new(fullscreen: bool) -> Self {
            Self {
                fullscreen: Cell::new(fullscreen),
                animating: false,
                fail: false,
                sets: Cell::new(0),
            }
        }
    }

    impl FullscreenWindow for Fake {
        fn is_fullscreen(&self) -> Result<bool, WindowError> {
            if self.fail {
                Err(WindowError)
            } else {
                Ok(self.fullscreen.get())
            }
        }

        fn set_fullscreen(&self, fullscreen: bool) -> Result<(), WindowError> {
            if self.fail {
                return Err(WindowError);
            }
            self.sets.set(self.sets.get() + 1);
            if !self.animating {
                self.fullscreen.set(fullscreen);
            }
            Ok(())
        }
    }

    const MAIN: &str = "main";

    fn full(fullscreen: bool) -> Result<FocusFullscreenState, WindowError> {
        Ok(FocusFullscreenState { fullscreen })
    }

    #[test]
    fn enter_then_exit_restores_the_window() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        assert_eq!(focus.request(MAIN, true, &window), full(true));
        assert!(window.fullscreen.get());
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert!(!window.fullscreen.get());
    }

    #[test]
    fn a_repeated_enter_changes_nothing() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        focus.request(MAIN, true, &window).unwrap();
        assert_eq!(focus.request(MAIN, true, &window), full(true));
        assert_eq!(window.sets.get(), 1);
        // The flag survived the second enter: the exit still leaves.
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert!(!window.fullscreen.get());
    }

    #[test]
    fn a_full_screen_the_user_chose_stays() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(true);
        assert_eq!(focus.request(MAIN, true, &window), full(true));
        assert_eq!(window.sets.get(), 0);
        assert_eq!(focus.request(MAIN, false, &window), full(true));
        assert!(window.fullscreen.get());
        assert_eq!(window.sets.get(), 0);
    }

    #[test]
    fn exit_during_the_enter_animation_still_leaves() {
        let focus = FocusFullscreen::default();
        let mut window = Fake::new(false);
        window.animating = true;
        assert_eq!(focus.request(MAIN, true, &window), full(true));
        assert!(!window.is_fullscreen().unwrap(), "still animating");
        // A second enter while it animates does not overwrite the flag, and the exit decides on the flag.
        assert_eq!(focus.request(MAIN, true, &window), full(true));
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert_eq!(window.sets.get(), 2);
    }

    #[test]
    fn exit_without_entering_changes_nothing_and_is_idempotent() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert_eq!(window.sets.get(), 0);
        focus.request(MAIN, true, &window).unwrap();
        focus.request(MAIN, false, &window).unwrap();
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert_eq!(window.sets.get(), 2);
    }

    #[test]
    fn a_platform_error_leaves_the_memory_alone() {
        let focus = FocusFullscreen::default();
        let mut window = Fake::new(false);
        window.fail = true;
        assert_eq!(focus.request(MAIN, true, &window), Err(WindowError));
        window.fail = false;
        // Nothing was remembered: the exit does not touch the window.
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert_eq!(window.sets.get(), 0);
        // And a failed exit keeps the flag, so a retry can leave.
        focus.request(MAIN, true, &window).unwrap();
        window.fail = true;
        assert_eq!(focus.request(MAIN, false, &window), Err(WindowError));
        window.fail = false;
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert!(!window.fullscreen.get());
    }

    #[test]
    fn windows_have_their_own_memory_and_closing_resets_it() {
        let focus = FocusFullscreen::default();
        let (a, b) = (Fake::new(false), Fake::new(false));
        focus.request("a", true, &a).unwrap();
        assert_eq!(focus.request("b", false, &b), full(false));
        assert_eq!(b.sets.get(), 0);
        focus.forget("a");
        let reopened = Fake::new(true);
        assert_eq!(focus.request("a", false, &reopened), full(true));
        assert_eq!(reopened.sets.get(), 0);
    }

    #[test]
    fn a_settle_emits_once_per_change_and_only_for_the_latest_resize() {
        let focus = FocusFullscreen::default();
        let first = focus.resized(MAIN);
        let second = focus.resized(MAIN);
        assert!(!focus.settle(MAIN, first, true), "a later resize went on");
        assert!(focus.settle(MAIN, second, true));
        let third = focus.resized(MAIN);
        assert!(!focus.settle(MAIN, third, true), "no change");
        let fourth = focus.resized(MAIN);
        assert!(focus.settle(MAIN, fourth, false));
        assert!(!focus.settle("gone", 1, true), "unknown window");
    }

    #[test]
    fn leaving_by_other_means_clears_the_flag() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        focus.request(MAIN, true, &window).unwrap();
        let entered = focus.resized(MAIN);
        assert!(focus.settle(MAIN, entered, true));
        // The user leaves with the green button: the window is out of full screen.
        window.fullscreen.set(false);
        let left = focus.resized(MAIN);
        assert!(focus.settle(MAIN, left, false));
        let before = window.sets.get();
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert_eq!(window.sets.get(), before, "the exit did not try to leave");
    }

    #[test]
    fn a_stray_resize_during_the_enter_animation_does_not_clear_the_flag() {
        let focus = FocusFullscreen::default();
        let mut window = Fake::new(false);
        window.animating = true;
        focus.request(MAIN, true, &window).unwrap();
        // Never settled in full screen yet: a settle reading `false` is not "left by other means".
        let resize = focus.resized(MAIN);
        assert!(!focus.settle(MAIN, resize, false));
        assert_eq!(focus.request(MAIN, false, &window), full(false));
        assert_eq!(window.sets.get(), 2);
    }

    #[test]
    fn the_event_payload_is_the_flat_state() {
        assert_eq!(
            serde_json::to_value(FocusFullscreenChanged { fullscreen: true }).unwrap(),
            serde_json::json!({ "fullscreen": true })
        );
        assert_eq!(
            <FocusFullscreenChanged as tauri_specta::Event>::NAME,
            "focus-fullscreen-changed"
        );
    }
}
