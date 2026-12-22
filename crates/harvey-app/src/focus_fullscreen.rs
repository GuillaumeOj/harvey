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
    /// This call asked the system to enter or leave full screen. `false` for every no-op (already in that state, flag
    /// already set, flag unset on exit): the UI starts its "refused" timeout only when it is `true`.
    pub transition: bool,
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
    /// Focus mode asked to leave full screen and the exit was not seen to settle yet: `is_fullscreen()` can still read
    /// `true` for about 0.5 s, and that must not pass for a full screen the user chose.
    leaving: bool,
    /// The last settled full-screen state (`false` before the first one).
    settled: bool,
    /// Bumped by every resize; a settle timer only counts if it is still the latest.
    generation: u64,
    /// An enter was requested and its settled event was not emitted yet. A re-entry during the exit animation can
    /// settle in the state the last event reported (the `false` in between was never seen), and the UI still waits
    /// for its event: without this the settle would be swallowed as "no change" and the UI would time out.
    awaiting_enter: bool,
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
    /// The window states (a poisoned lock still holds consistent flags: nothing panics while it is held).
    fn windows(&self) -> std::sync::MutexGuard<'_, HashMap<String, WindowState>> {
        self.windows
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// `window_focus_fullscreen`: see the module doc. Idempotent, never waits for the animation. A platform error
    /// leaves the memory as it was.
    pub fn request<W: FullscreenWindow>(
        &self,
        label: &str,
        enter: bool,
        window: &W,
    ) -> Result<FocusFullscreenState, WindowError> {
        // Ordering is the caller's job: this serialises requests (last write wins) but cannot know which one the
        // caller meant to come last, so the UI chains its calls, each one starting after the previous resolved.
        let _serial = self
            .requests
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let (entered_by_focus, leaving, awaiting_enter) = {
            let mut windows = self.windows();
            let state = windows.entry(label.to_owned()).or_default();
            (state.entered_by_focus, state.leaving, state.awaiting_enter)
        };
        // The window calls below wait for the main thread: `windows` is not held across them.
        let (fullscreen, transition, remember, leaving) = if enter {
            if entered_by_focus {
                (true, false, true, leaving)
            } else if leaving {
                // Re-entry during the exit animation: the full screen still read is the one being left.
                window.set_fullscreen(true)?;
                (true, true, true, false)
            } else if window.is_fullscreen()? {
                (true, false, false, false)
            } else {
                window.set_fullscreen(true)?;
                (true, true, true, false)
            }
        } else if entered_by_focus {
            window.set_fullscreen(false)?;
            (false, true, false, true)
        } else if leaving {
            (false, false, false, true)
        } else {
            (window.is_fullscreen()?, false, false, false)
        };
        {
            let mut windows = self.windows();
            let state = windows.entry(label.to_owned()).or_default();
            state.entered_by_focus = remember;
            state.leaving = leaving;
            // An exit cancels the wait; an enter that asked the system to change starts it.
            state.awaiting_enter = enter && (transition || awaiting_enter);
        }
        Ok(FocusFullscreenState {
            fullscreen,
            transition,
        })
    }

    /// The window resized: starts a new settle period and returns its generation (see [`Self::settle`]).
    pub fn resized(&self, label: &str) -> u64 {
        let mut windows = self.windows();
        let state = windows.entry(label.to_owned()).or_default();
        state.generation += 1;
        state.generation
    }

    /// Whether `generation` is still the latest resize (a cheap check before reading the window).
    pub fn is_latest(&self, label: &str, generation: u64) -> bool {
        self.windows()
            .get(label)
            .is_some_and(|state| state.generation == generation)
    }

    /// The settle period of `generation` ended with the window in `fullscreen`. Returns whether to emit the event:
    /// only when the resizes went on no more and the state differs from the last settled one, or when an enter is
    /// still awaiting its event and the window is in full screen. A window seen leaving full screen by other means
    /// forgets that focus mode entered it.
    pub fn settle(&self, label: &str, generation: u64, fullscreen: bool) -> bool {
        let mut windows = self.windows();
        let Some(state) = windows.get_mut(label) else {
            return false;
        };
        if state.generation != generation {
            return false;
        }
        if !fullscreen {
            state.leaving = false;
        }
        let awaited = fullscreen && std::mem::take(&mut state.awaiting_enter);
        if state.settled == fullscreen {
            return awaited;
        }
        if state.settled && !fullscreen {
            state.entered_by_focus = false;
        }
        state.settled = fullscreen;
        true
    }

    /// Whether focus mode asked to leave a full screen the window had settled in, and the exit has not settled yet.
    /// A full screen never reached does not count: its exit may never resize the window, so it would never end.
    pub fn leaving_fullscreen(&self, label: &str) -> bool {
        self.windows()
            .get(label)
            .is_some_and(|state| state.leaving && state.settled)
    }

    /// The window closed.
    pub fn forget(&self, label: &str) {
        self.windows().remove(label);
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

    fn full(fullscreen: bool, transition: bool) -> Result<FocusFullscreenState, WindowError> {
        Ok(FocusFullscreenState {
            fullscreen,
            transition,
        })
    }

    #[test]
    fn enter_then_exit_restores_the_window() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        assert_eq!(focus.request(MAIN, true, &window), full(true, true));
        assert!(window.fullscreen.get());
        assert_eq!(focus.request(MAIN, false, &window), full(false, true));
        assert!(!window.fullscreen.get());
    }

    #[test]
    fn a_repeated_enter_changes_nothing() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        focus.request(MAIN, true, &window).unwrap();
        assert_eq!(focus.request(MAIN, true, &window), full(true, false));
        assert_eq!(window.sets.get(), 1);
        // The flag survived the second enter: the exit still leaves.
        assert_eq!(focus.request(MAIN, false, &window), full(false, true));
        assert!(!window.fullscreen.get());
    }

    #[test]
    fn a_full_screen_the_user_chose_stays() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(true);
        assert_eq!(focus.request(MAIN, true, &window), full(true, false));
        assert_eq!(window.sets.get(), 0);
        assert_eq!(focus.request(MAIN, false, &window), full(true, false));
        assert!(window.fullscreen.get());
        assert_eq!(window.sets.get(), 0);
    }

    #[test]
    fn exit_during_the_enter_animation_still_leaves() {
        let focus = FocusFullscreen::default();
        let mut window = Fake::new(false);
        window.animating = true;
        assert_eq!(focus.request(MAIN, true, &window), full(true, true));
        assert!(!window.is_fullscreen().unwrap(), "still animating");
        // A second enter while it animates does not overwrite the flag, and the exit decides on the flag.
        assert_eq!(focus.request(MAIN, true, &window), full(true, false));
        assert_eq!(focus.request(MAIN, false, &window), full(false, true));
        assert_eq!(window.sets.get(), 2);
    }

    #[test]
    fn exit_without_entering_changes_nothing_and_is_idempotent() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        assert_eq!(focus.request(MAIN, false, &window), full(false, false));
        assert_eq!(focus.request(MAIN, false, &window), full(false, false));
        assert_eq!(window.sets.get(), 0);
        focus.request(MAIN, true, &window).unwrap();
        focus.request(MAIN, false, &window).unwrap();
        assert_eq!(focus.request(MAIN, false, &window), full(false, false));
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
        assert_eq!(focus.request(MAIN, false, &window), full(false, false));
        assert_eq!(window.sets.get(), 0);
        // And a failed exit keeps the flag, so a retry can leave.
        focus.request(MAIN, true, &window).unwrap();
        window.fail = true;
        assert_eq!(focus.request(MAIN, false, &window), Err(WindowError));
        window.fail = false;
        assert_eq!(focus.request(MAIN, false, &window), full(false, true));
        assert!(!window.fullscreen.get());
    }

    #[test]
    fn windows_have_their_own_memory_and_closing_resets_it() {
        let focus = FocusFullscreen::default();
        let (a, b) = (Fake::new(false), Fake::new(false));
        focus.request("a", true, &a).unwrap();
        assert_eq!(focus.request("b", false, &b), full(false, false));
        assert_eq!(b.sets.get(), 0);
        focus.forget("a");
        let reopened = Fake::new(true);
        assert_eq!(focus.request("a", false, &reopened), full(true, false));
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
        assert_eq!(focus.request(MAIN, false, &window), full(false, false));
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
        assert_eq!(focus.request(MAIN, false, &window), full(false, true));
        assert_eq!(window.sets.get(), 2);
    }

    #[test]
    fn an_enter_during_the_exit_animation_is_not_the_users_full_screen() {
        let focus = FocusFullscreen::default();
        let mut window = Fake::new(false);
        focus.request(MAIN, true, &window).unwrap();
        // The exit starts and the window keeps reading full screen while it animates.
        window.animating = true;
        assert_eq!(focus.request(MAIN, false, &window), full(false, true));
        assert!(window.is_fullscreen().unwrap(), "still animating out");
        // A second exit is a no-op and does not report the lagging full screen.
        assert_eq!(focus.request(MAIN, false, &window), full(false, false));
        // Re-entry: asks for full screen again, and the flag is set so the next exit leaves.
        assert_eq!(focus.request(MAIN, true, &window), full(true, true));
        assert_eq!(window.sets.get(), 3);
        assert_eq!(focus.request(MAIN, true, &window), full(true, false));
        assert_eq!(focus.request(MAIN, false, &window), full(false, true));
        assert_eq!(window.sets.get(), 4);
    }

    #[test]
    fn leaving_ends_when_the_exit_settles() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        focus.request(MAIN, true, &window).unwrap();
        let entered = focus.resized(MAIN);
        assert!(focus.settle(MAIN, entered, true));
        assert!(!focus.leaving_fullscreen(MAIN));
        focus.request(MAIN, false, &window).unwrap();
        assert!(focus.leaving_fullscreen(MAIN));
        let left = focus.resized(MAIN);
        assert!(focus.settle(MAIN, left, false));
        assert!(!focus.leaving_fullscreen(MAIN));
        // Settled out: a full screen read now is the user's.
        window.fullscreen.set(true);
        assert_eq!(focus.request(MAIN, true, &window), full(true, false));
        assert_eq!(focus.request(MAIN, false, &window), full(true, false));
    }

    #[test]
    fn an_exit_that_never_changed_the_window_still_ends_leaving() {
        let focus = FocusFullscreen::default();
        let mut window = Fake::new(false);
        window.animating = true;
        focus.request(MAIN, true, &window).unwrap();
        focus.request(MAIN, false, &window).unwrap();
        // Closing the window must not wait for this exit.
        assert!(!focus.leaving_fullscreen(MAIN));
        // The window never got to full screen: the settle reads `false` with nothing settled before.
        let resize = focus.resized(MAIN);
        assert!(!focus.settle(MAIN, resize, false));
        window.fullscreen.set(true);
        assert_eq!(focus.request(MAIN, true, &window), full(true, false));
    }

    #[test]
    fn a_re_entry_that_settles_in_the_reported_state_still_emits() {
        let focus = FocusFullscreen::default();
        let mut window = Fake::new(false);
        focus.request(MAIN, true, &window).unwrap();
        let entered = focus.resized(MAIN);
        assert!(focus.settle(MAIN, entered, true));
        // Exit and re-entry back to back: the window never rests outside full screen, so no `false` settle is seen.
        window.animating = true;
        focus.request(MAIN, false, &window).unwrap();
        assert_eq!(focus.request(MAIN, true, &window), full(true, true));
        let resize = focus.resized(MAIN);
        assert!(
            focus.settle(MAIN, resize, true),
            "the UI waits for this event"
        );
        let resize = focus.resized(MAIN);
        assert!(!focus.settle(MAIN, resize, true), "once");
    }

    #[test]
    fn closing_the_window_ends_leaving() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        focus.request(MAIN, true, &window).unwrap();
        focus.request(MAIN, false, &window).unwrap();
        focus.forget(MAIN);
        let reopened = Fake::new(true);
        assert_eq!(focus.request(MAIN, true, &reopened), full(true, false));
        assert_eq!(reopened.sets.get(), 0);
    }

    #[test]
    fn enter_exit_enter_sequences() {
        let focus = FocusFullscreen::default();
        let window = Fake::new(false);
        for _ in 0..3 {
            assert_eq!(focus.request(MAIN, true, &window), full(true, true));
            assert_eq!(focus.request(MAIN, false, &window), full(false, true));
        }
        assert_eq!(window.sets.get(), 6);
    }

    #[test]
    fn the_state_payload_has_both_flags() {
        assert_eq!(
            serde_json::to_value(FocusFullscreenState {
                fullscreen: true,
                transition: false
            })
            .unwrap(),
            serde_json::json!({ "fullscreen": true, "transition": false })
        );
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
