//! Quitting for real (#47, #52): the windows save their editors, then the on-quit hooks run, then the app ends.
//!
//! Every user-initiated quit goes through [`QuitHold`]. The first request emits [`QuitRequested`] with a token to every
//! webview and waits until each open window called `app_quit_ready({ token })`, or [`HOLD`] elapsed; then the
//! [`OnQuitHooks`] run. Insisting (a second ⌘Q) ends at once. The end is reached once only, whichever of the timer, the
//! last answer, the hooks or the user gets there first.
//!
//! [`QuitHold`] is the pure state machine; the functions below it do the emitting, the timer and the exit.

use std::collections::BTreeSet;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use harvey_swift_bridge::terminate::TerminateReply;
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
        let step = matches!(state.phase, Phase::Idle)
            .then(|| state.start(windows.into_iter().collect()));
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
        Ending::Exit | Ending::ReplyToAppKit => app.exit(0),
    }
}
