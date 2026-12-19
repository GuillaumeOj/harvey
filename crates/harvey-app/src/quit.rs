//! The quit hold (#52): a user-initiated quit waits for every window to flush its editors.
//!
//! The first quit request prevents the exit, emits [`QuitRequested`] with a token to every webview and waits until
//! each open window called `app_quit_ready({ token })`, or [`HOLD`] elapsed. A second request while waiting exits at
//! once. Closing the main window (the app keeps running) gets the same hold for that window alone. [`QuitHold`] is the pure state machine; `lib.rs` does the emitting, the timer and the exit.

use std::collections::BTreeSet;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// How long the app waits for the windows before it exits anyway.
pub const HOLD: Duration = Duration::from_secs(2);

/// Every window must flush its editors, then answer `app_quit_ready({ token })`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct QuitRequested {
    pub token: u32,
}

/// Written by hand, like the other events.
impl tauri_specta::Event for QuitRequested {
    const NAME: &'static str = "quit-requested";
}

/// What a hold is for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// The whole app: exit when done.
    App,
    /// One window (the main window's close button): destroy it when done.
    Window(String),
}

/// What to do with a quit or close request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuitDecision {
    /// Prevent it, tell the windows (with this token) and start the timer.
    Hold { token: u32 },
    /// Let it go: nothing to wait for, or the user insisted.
    Exit,
}

#[derive(Debug)]
struct Pending {
    token: u32,
    target: Target,
    waiting: BTreeSet<String>,
}

#[derive(Debug, Default)]
struct State {
    last_token: u32,
    pending: Vec<Pending>,
}

/// The state of the quit holds. Managed by the app; no Tauri type in it.
#[derive(Debug, Default)]
pub struct QuitHold(Mutex<State>);

impl QuitHold {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        // The state stays consistent whatever panicked while holding the lock.
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn start(&self, target: Target, waiting: BTreeSet<String>) -> QuitDecision {
        let mut state = self.state();
        if state.pending.iter().any(|p| p.target == target) {
            // The user insisted: the second request goes through.
            state.pending.retain(|p| p.target != target);
            return QuitDecision::Exit;
        }
        if waiting.is_empty() {
            return QuitDecision::Exit;
        }
        state.last_token = state.last_token.wrapping_add(1);
        let token = state.last_token;
        state.pending.push(Pending {
            token,
            target,
            waiting,
        });
        QuitDecision::Hold { token }
    }

    /// A user-initiated quit with `windows` (webview labels) open.
    pub fn request(&self, windows: impl IntoIterator<Item = String>) -> QuitDecision {
        self.start(Target::App, windows.into_iter().collect())
    }

    /// The close button of `window`: the hold waits for that window only.
    pub fn request_close(&self, window: &str) -> QuitDecision {
        self.start(
            Target::Window(window.to_owned()),
            BTreeSet::from([window.to_owned()]),
        )
    }

    /// `window` flushed. The target to act on when the last one answered; `None` for an unknown token or window or
    /// while others still wait.
    pub fn ready(&self, token: u32, window: &str) -> Option<Target> {
        let mut state = self.state();
        let index = state.pending.iter().position(|p| p.token == token)?;
        state.pending[index].waiting.remove(window);
        if state.pending[index].waiting.is_empty() {
            return Some(state.pending.remove(index).target);
        }
        None
    }

    /// The timer of `token` fired. The target to act on when the hold is still going.
    pub fn expired(&self, token: u32) -> Option<Target> {
        let mut state = self.state();
        let index = state.pending.iter().position(|p| p.token == token)?;
        Some(state.pending.remove(index).target)
    }
}

#[cfg(test)]
mod tests {
    use super::{HOLD, QuitDecision, QuitHold, QuitRequested, Target};

    fn windows(labels: &[&str]) -> Vec<String> {
        labels.iter().map(ToString::to_string).collect()
    }

    fn held(hold: &QuitHold, labels: &[&str]) -> u32 {
        match hold.request(windows(labels)) {
            QuitDecision::Hold { token } => token,
            QuitDecision::Exit => panic!("expected a hold"),
        }
    }

    fn held_close(hold: &QuitHold, label: &str) -> u32 {
        match hold.request_close(label) {
            QuitDecision::Hold { token } => token,
            QuitDecision::Exit => panic!("expected a hold"),
        }
    }

    #[test]
    fn the_first_request_holds_and_the_last_answer_exits() {
        let hold = QuitHold::default();
        let token = held(&hold, &["main", "settings"]);
        assert_eq!(hold.ready(token, "main"), None);
        assert_eq!(hold.ready(token, "settings"), Some(Target::App));
        // Done: the timer finds nothing to do.
        assert_eq!(hold.expired(token), None);
    }

    #[test]
    fn a_second_request_during_the_wait_exits_at_once() {
        let hold = QuitHold::default();
        let token = held(&hold, &["main"]);
        assert_eq!(hold.request(windows(&["main"])), QuitDecision::Exit);
        assert_eq!(hold.expired(token), None);
        assert_eq!(hold.ready(token, "main"), None);
        // The insistence is spent: the next quit holds again.
        held(&hold, &["main"]);
    }

    #[test]
    fn the_timer_exits_when_a_window_never_answers() {
        let hold = QuitHold::default();
        let token = held(&hold, &["main", "settings"]);
        assert_eq!(hold.ready(token, "main"), None);
        assert_eq!(hold.expired(token), Some(Target::App));
        assert_eq!(hold.expired(token), None);
    }

    #[test]
    fn an_old_token_is_ignored() {
        let hold = QuitHold::default();
        let first = held(&hold, &["main"]);
        assert_eq!(hold.expired(first), Some(Target::App));
        let second = held(&hold, &["main"]);
        assert_ne!(first, second);
        assert_eq!(hold.ready(first, "main"), None);
        assert_eq!(hold.expired(first), None);
        assert_eq!(hold.ready(second, "main"), Some(Target::App));
    }

    #[test]
    fn unknown_tokens_and_windows_are_ignored() {
        let hold = QuitHold::default();
        assert_eq!(hold.ready(1, "main"), None);
        assert_eq!(hold.expired(1), None);
        let token = held(&hold, &["main"]);
        assert_eq!(hold.ready(token, "ghost"), None);
        assert_eq!(hold.ready(token.wrapping_add(1), "main"), None);
        assert_eq!(hold.ready(token, "main"), Some(Target::App));
    }

    #[test]
    fn a_window_answering_twice_counts_once() {
        let hold = QuitHold::default();
        let token = held(&hold, &["main", "settings"]);
        assert_eq!(hold.ready(token, "main"), None);
        assert_eq!(hold.ready(token, "main"), None);
        assert_eq!(hold.ready(token, "settings"), Some(Target::App));
    }

    #[test]
    fn no_window_means_nothing_to_wait_for() {
        let hold = QuitHold::default();
        assert_eq!(hold.request(Vec::new()), QuitDecision::Exit);
        // And it did not leave a hold behind: the next request holds.
        held(&hold, &["main"]);
    }

    #[test]
    fn closing_a_window_waits_for_that_window_only() {
        let hold = QuitHold::default();
        let token = held_close(&hold, "main");
        assert_eq!(hold.ready(token, "settings"), None);
        assert_eq!(
            hold.ready(token, "main"),
            Some(Target::Window("main".into()))
        );
    }

    #[test]
    fn a_second_close_or_the_timer_closes_the_window() {
        let hold = QuitHold::default();
        let token = held_close(&hold, "main");
        assert_eq!(hold.request_close("main"), QuitDecision::Exit);
        assert_eq!(hold.expired(token), None);
        let token = held_close(&hold, "main");
        assert_eq!(hold.expired(token), Some(Target::Window("main".into())));
    }

    #[test]
    fn a_close_hold_and_a_quit_hold_are_independent() {
        let hold = QuitHold::default();
        let close = held_close(&hold, "main");
        // ⌘Q while the close is held is a first quit request, not an insistence.
        let quit = held(&hold, &["main"]);
        assert_ne!(close, quit);
        assert_eq!(hold.ready(quit, "main"), Some(Target::App));
        assert_eq!(
            hold.ready(close, "main"),
            Some(Target::Window("main".into()))
        );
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
        assert_eq!(HOLD.as_secs(), 2);
    }
}
