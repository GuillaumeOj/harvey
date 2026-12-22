//! Quitting for real (#47, #52): the windows save their editors, then the on-quit hooks run, then the app ends.
//!
//! Every user-initiated quit goes through [`QuitHold`]: ⌘Q and the « Quitter Harvey » items call [`request_quit`], Dock
//! › Quitter and a logout arrive through AppKit ([`install_terminate_handler`]). The first request emits [`QuitRequested`] with a token to every
//! webview and waits until each open window called `app_quit_ready({ token })`, or [`HOLD`] elapsed; then the
//! [`OnQuitHooks`] run. Insisting (a second ⌘Q) ends at once. The end is reached once only, whichever of the timer, the
//! last answer, the hooks or the user gets there first.
//!
//! [`QuitHold`] is the pure state machine; the functions below it do the emitting, the timer and the exit.

use std::collections::BTreeSet;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use harvey_swift_bridge::terminate::{self, TerminateReply};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};
use tauri_specta::Event;

use crate::on_quit::OnQuitHooks;
use crate::startup::Startup;

/// How long the app waits for the windows before it moves on anyway.
pub const HOLD: Duration = Duration::from_secs(2);

/// The token of the flush. The sequence never restarts, so there is one per process.
const TOKEN: u32 = 1;

/// Every window must flush its editors, then answer `app_quit_ready({ token })`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct QuitRequested {
    pub token: u32,
}

/// Written by hand, like the other events.
impl tauri_specta::Event for QuitRequested {
    const NAME: &'static str = "quit-requested";
}

/// How the process ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ending {
    /// `app.exit(0)`.
    Exit,
    /// AppKit waits for our answer (Dock › Quitter, logout) and ends the process itself: `app.exit(0)` would only
    /// stop the event loop and leave the logout hanging.
    ReplyToAppKit,
}

/// What the caller of [`QuitHold`] must do now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// Tell the windows to flush, with this token, and start the timer.
    Flush { token: u32 },
    /// The windows are done: run the hooks, then call [`QuitHold::hooks_done`].
    RunHooks,
    /// End the process.
    Finish(Ending),
}

#[derive(Debug, Default)]
enum Phase {
    #[default]
    Idle,
    /// The windows that did not answer yet.
    Flushing(BTreeSet<String>),
    Hooks,
    /// The ending was handed out. Terminal: the process is going away.
    Done,
}

#[derive(Debug, Default)]
struct State {
    phase: Phase,
    /// AppKit was told « later » and waits for the reply.
    appkit_waiting: bool,
}

impl State {
    fn start(&mut self, windows: BTreeSet<String>) -> Step {
        if windows.is_empty() {
            self.phase = Phase::Hooks;
            return Step::RunHooks;
        }
        self.phase = Phase::Flushing(windows);
        Step::Flush { token: TOKEN }
    }

    /// The ending, the first time only.
    fn finish(&mut self) -> Option<Ending> {
        if matches!(self.phase, Phase::Done) {
            return None;
        }
        self.phase = Phase::Done;
        Some(if self.appkit_waiting {
            Ending::ReplyToAppKit
        } else {
            Ending::Exit
        })
    }
}

/// The state of the quit sequence. Managed by the app; no Tauri type in it.
#[derive(Debug, Default)]
pub struct QuitHold(Mutex<State>);

impl QuitHold {
    fn state(&self) -> MutexGuard<'_, State> {
        // The state stays consistent whatever panicked while holding the lock.
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// ⌘Q or a « Quitter Harvey » item, with `windows` (webview labels) open. During a sequence the user insists: end
    /// at once. `None` when the ending was already handed out.
    pub fn request(&self, windows: impl IntoIterator<Item = String>) -> Option<Step> {
        let mut state = self.state();
        if matches!(state.phase, Phase::Idle) {
            return Some(state.start(windows.into_iter().collect()));
        }
        state.finish().map(Step::Finish)
    }

    /// AppKit asks whether it may terminate (Dock › Quitter, logout, shutdown): what to answer, and what to do. It joins
    /// a ⌘Q sequence under way, which then ends with the reply: a logout must not cut a backup short.
    pub fn appkit_request(
        &self,
        windows: impl IntoIterator<Item = String>,
    ) -> (TerminateReply, Option<Step>) {
        let mut state = self.state();
        // Asked again while it waits (AppKit normally ends by itself then), or the process is already ending.
        if state.appkit_waiting || matches!(state.phase, Phase::Done) {
            state.phase = Phase::Done;
            return (TerminateReply::Now, None);
        }
        state.appkit_waiting = true;
        let step =
            matches!(state.phase, Phase::Idle).then(|| state.start(windows.into_iter().collect()));
        (TerminateReply::Later, step)
    }

    /// `window` flushed. `RunHooks` when the last one answered; `None` for an unknown token or window or while others
    /// still wait.
    pub fn ready(&self, token: u32, window: &str) -> Option<Step> {
        let mut state = self.state();
        let Phase::Flushing(waiting) = &mut state.phase else {
            return None;
        };
        if token != TOKEN {
            return None;
        }
        waiting.remove(window);
        if !waiting.is_empty() {
            return None;
        }
        state.phase = Phase::Hooks;
        Some(Step::RunHooks)
    }

    /// The flush timer fired. `RunHooks` when windows were still awaited.
    pub fn expired(&self) -> Option<Step> {
        let mut state = self.state();
        if !matches!(state.phase, Phase::Flushing(_)) {
            return None;
        }
        state.phase = Phase::Hooks;
        Some(Step::RunHooks)
    }

    /// Runs `start` (which starts one hook) only while the hooks may run. The lock is held meanwhile, so no hook starts
    /// once the ending was handed out.
    pub fn start_hook<T>(&self, start: impl FnOnce() -> T) -> Option<T> {
        let state = self.state();
        matches!(state.phase, Phase::Hooks).then(start)
    }

    /// Every hook ran. `None` when the user insisted meanwhile.
    pub fn hooks_done(&self) -> Option<Ending> {
        let mut state = self.state();
        if !matches!(state.phase, Phase::Hooks) {
            return None;
        }
        state.finish()
    }

    /// Ends now, whatever the phase and without hooks. `None` when the ending was already handed out.
    pub fn finish_now(&self) -> Option<Ending> {
        self.state().finish()
    }
}

/// Whether an `ExitRequested` with `code` is prevented. Without a code the last window went away: that never quits
/// (FR-151: Harvey keeps running in the menu bar), unless startup failed. A code is our own `app.exit`.
pub fn keeps_running(code: Option<i32>, startup_failed: bool) -> bool {
    code.is_none() && !startup_failed
}

/// The user quits (⌘Q, « Quitter Harvey »): flush, hooks, exit.
pub fn request_quit<R: Runtime>(app: &AppHandle<R>) {
    if app.state::<Startup>().has_failed() {
        return quit_now(app);
    }
    let windows = app.webview_windows().into_keys();
    if let Some(step) = app.state::<QuitHold>().request(windows) {
        act(app, step);
    }
}

/// Exits at once, without flush or hooks: the startup-error screen, where there are no services.
pub fn quit_now<R: Runtime>(app: &AppHandle<R>) {
    if let Some(ending) = app.state::<QuitHold>().finish_now() {
        finish(app, ending);
    }
}

/// Dock › Quitter, logout and shutdown call `terminate:`, which skips `ExitRequested`: answer AppKit ourselves. Main
/// thread only. If it cannot be installed, these paths end the process at once, without flush or hooks.
pub fn install_terminate_handler<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let installed = terminate::install(move || {
        if app.state::<Startup>().has_failed() {
            return TerminateReply::Now;
        }
        let windows = app.webview_windows().into_keys();
        let (reply, step) = app.state::<QuitHold>().appkit_request(windows);
        if let Some(step) = step {
            // AppKit starts waiting once this returns: nothing here may need the event loop.
            let app = app.clone();
            tauri::async_runtime::spawn(async move { act(&app, step) });
        }
        reply
    });
    if let Err(e) = installed {
        tracing::error!(error = ?e, "Dock quit and logout will not wait for the editors");
    }
}

/// Carries out a step of the sequence.
pub(crate) fn act<R: Runtime>(app: &AppHandle<R>, step: Step) {
    let app = app.clone();
    match step {
        Step::Flush { token } => {
            if (QuitRequested { token }).emit(&app).is_err() {
                tracing::warn!("quit_requested could not be emitted");
            }
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(HOLD).await;
                if let Some(step) = app.state::<QuitHold>().expired() {
                    act(&app, step);
                }
            });
        }
        Step::RunHooks => {
            tauri::async_runtime::spawn(async move {
                let hold = app.state::<QuitHold>();
                app.state::<OnQuitHooks>().run(&hold).await;
                if let Some(ending) = hold.hooks_done() {
                    finish(&app, ending);
                }
            });
        }
        Step::Finish(ending) => finish(&app, ending),
    }
}

fn finish<R: Runtime>(app: &AppHandle<R>, ending: Ending) {
    match ending {
        Ending::Exit => app.exit(0),
        Ending::ReplyToAppKit => terminate::reply(),
    }
}

#[cfg(test)]
mod tests {
    use super::{Ending, QuitHold, QuitRequested, Step, TOKEN, TerminateReply, keeps_running};

    fn windows(labels: &[&str]) -> Vec<String> {
        labels.iter().map(ToString::to_string).collect()
    }

    /// A first ⌘Q with these windows open.
    fn flushing(labels: &[&str]) -> QuitHold {
        let hold = QuitHold::default();
        assert_eq!(
            hold.request(windows(labels)),
            Some(Step::Flush { token: TOKEN })
        );
        hold
    }

    /// A ⌘Q whose windows all answered.
    fn in_hooks() -> QuitHold {
        let hold = flushing(&["main"]);
        assert_eq!(hold.ready(TOKEN, "main"), Some(Step::RunHooks));
        hold
    }

    /// Nothing that can still happen gives a second ending or starts a hook.
    fn assert_over(hold: &QuitHold) {
        assert_eq!(hold.ready(TOKEN, "main"), None);
        assert_eq!(hold.expired(), None);
        assert_eq!(hold.start_hook(|| ()), None);
        assert_eq!(hold.hooks_done(), None);
        assert_eq!(hold.request(windows(&["main"])), None);
        assert_eq!(hold.finish_now(), None);
    }

    #[test]
    fn flush_then_hooks_then_exit() {
        let hold = flushing(&["main", "settings"]);
        assert_eq!(hold.start_hook(|| ()), None);
        assert_eq!(hold.hooks_done(), None);
        assert_eq!(hold.ready(TOKEN, "main"), None);
        assert_eq!(hold.ready(TOKEN, "main"), None, "twice counts once");
        assert_eq!(hold.ready(TOKEN, "settings"), Some(Step::RunHooks));
        // The timer comes too late.
        assert_eq!(hold.expired(), None);
        assert_eq!(hold.start_hook(|| 7), Some(7));
        assert_eq!(hold.hooks_done(), Some(Ending::Exit));
        assert_over(&hold);
    }

    #[test]
    fn the_timer_moves_on_when_a_window_never_answers() {
        let hold = flushing(&["main", "settings"]);
        assert_eq!(hold.ready(TOKEN, "main"), None);
        assert_eq!(hold.expired(), Some(Step::RunHooks));
        assert_eq!(hold.expired(), None);
        // The late answer does not run the hooks again.
        assert_eq!(hold.ready(TOKEN, "settings"), None);
        assert_eq!(hold.hooks_done(), Some(Ending::Exit));
    }

    #[test]
    fn no_window_goes_straight_to_the_hooks() {
        assert_eq!(
            QuitHold::default().request(Vec::new()),
            Some(Step::RunHooks)
        );
    }

    #[test]
    fn unknown_tokens_and_windows_are_ignored() {
        let idle = QuitHold::default();
        assert_eq!(idle.ready(TOKEN, "main"), None);
        assert_eq!(idle.expired(), None);
        let hold = flushing(&["main"]);
        assert_eq!(hold.ready(TOKEN, "ghost"), None);
        assert_eq!(hold.ready(TOKEN + 1, "main"), None);
        assert_eq!(hold.ready(TOKEN, "main"), Some(Step::RunHooks));
    }

    #[test]
    fn a_second_request_ends_at_once_in_any_phase() {
        for hold in [flushing(&["main"]), in_hooks()] {
            assert_eq!(
                hold.request(windows(&["main"])),
                Some(Step::Finish(Ending::Exit))
            );
            assert_over(&hold);
        }
    }

    #[test]
    fn appkit_waits_for_the_whole_sequence_then_gets_the_reply() {
        let hold = QuitHold::default();
        assert_eq!(
            hold.appkit_request(windows(&["main"])),
            (TerminateReply::Later, Some(Step::Flush { token: TOKEN }))
        );
        assert_eq!(hold.ready(TOKEN, "main"), Some(Step::RunHooks));
        assert_eq!(hold.hooks_done(), Some(Ending::ReplyToAppKit));
        assert_over(&hold);
    }

    #[test]
    fn appkit_joins_a_flush() {
        let hold = flushing(&["main"]);
        assert_eq!(
            hold.appkit_request(windows(&["main"])),
            (TerminateReply::Later, None)
        );
        assert_eq!(hold.ready(TOKEN, "main"), Some(Step::RunHooks));
        assert_eq!(hold.start_hook(|| ()), Some(()));
        assert_eq!(hold.hooks_done(), Some(Ending::ReplyToAppKit));
        assert_over(&hold);
    }

    #[test]
    fn appkit_joins_the_hooks() {
        let hold = in_hooks();
        assert_eq!(
            hold.appkit_request(windows(&["main"])),
            (TerminateReply::Later, None)
        );
        assert_eq!(hold.start_hook(|| ()), Some(()));
        assert_eq!(hold.hooks_done(), Some(Ending::ReplyToAppKit));
        assert_over(&hold);
    }

    #[test]
    fn insisting_after_a_join_replies_to_appkit_exactly_once() {
        for hold in [flushing(&["main"]), in_hooks()] {
            hold.appkit_request(windows(&["main"]));
            assert_eq!(
                hold.request(windows(&["main"])),
                Some(Step::Finish(Ending::ReplyToAppKit))
            );
            assert_over(&hold);
        }
    }

    #[test]
    fn appkit_asking_again_or_too_late_may_terminate_now() {
        let hold = QuitHold::default();
        hold.appkit_request(windows(&["main"]));
        assert_eq!(
            hold.appkit_request(windows(&["main"])),
            (TerminateReply::Now, None)
        );
        assert_over(&hold);

        // `app.exit(0)` is already on its way.
        let hold = in_hooks();
        assert_eq!(hold.hooks_done(), Some(Ending::Exit));
        assert_eq!(
            hold.appkit_request(windows(&["main"])),
            (TerminateReply::Now, None)
        );
    }

    #[test]
    fn quitting_from_the_startup_error_skips_everything() {
        let hold = QuitHold::default();
        assert_eq!(hold.finish_now(), Some(Ending::Exit));
        assert_over(&hold);
    }

    /// Closing Réglages makes Tauri ask to exit (`ExitRequested` without a code) only when no window is left; a hidden
    /// `main` still counts as one. Even then the app stays.
    #[test]
    fn closing_the_last_window_never_quits_unless_startup_failed() {
        assert!(keeps_running(None, false));
        assert!(!keeps_running(None, true));
        // Our own `app.exit(0)`.
        assert!(!keeps_running(Some(0), false));
        assert!(!keeps_running(Some(0), true));
    }

    #[test]
    fn the_event_carries_the_token_only() {
        assert_eq!(
            serde_json::to_value(QuitRequested { token: 7 }).unwrap(),
            serde_json::json!({ "token": 7 })
        );
        assert_eq!(
            <QuitRequested as tauri_specta::Event>::NAME,
            "quit-requested"
        );
    }
}
