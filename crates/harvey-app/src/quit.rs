//! The quit hold (#52): a user-initiated quit waits for every window to flush its editors.
//!
//! The first quit request prevents the exit, emits [`QuitRequested`] with a token to every webview and waits until
//! each open window called `app_quit_ready({ token })`, or [`HOLD`] elapsed. A second request while waiting exits at
//! once. [`QuitHold`] is the pure state machine; `lib.rs` does the emitting, the timer and the exit.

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

/// What to do with a quit request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuitDecision {
    /// Prevent the exit, tell the windows (with this token) and start the timer.
    Hold { token: u32 },
    /// Let the exit go: nothing to wait for, or the user insisted.
    Exit,
}

#[derive(Debug)]
struct Pending {
    token: u32,
    waiting: BTreeSet<String>,
}

#[derive(Debug, Default)]
struct State {
    last_token: u32,
    pending: Option<Pending>,
}

/// The state of the quit hold. Managed by the app; no Tauri type in it.
#[derive(Debug, Default)]
pub struct QuitHold(Mutex<State>);

impl QuitHold {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        // The state stays consistent whatever panicked while holding the lock.
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// A user-initiated quit with `windows` (webview labels) open.
    pub fn request(&self, windows: impl IntoIterator<Item = String>) -> QuitDecision {
        let mut state = self.state();
        if state.pending.take().is_some() {
            return QuitDecision::Exit;
        }
        let waiting: BTreeSet<String> = windows.into_iter().collect();
        if waiting.is_empty() {
            return QuitDecision::Exit;
        }
        state.last_token = state.last_token.wrapping_add(1);
        let token = state.last_token;
        state.pending = Some(Pending { token, waiting });
        QuitDecision::Hold { token }
    }

    /// `window` flushed. True when the last one answered: exit now. An unknown token or window is ignored.
    pub fn ready(&self, token: u32, window: &str) -> bool {
        let mut state = self.state();
        let Some(pending) = state.pending.as_mut().filter(|p| p.token == token) else {
            return false;
        };
        pending.waiting.remove(window);
        if pending.waiting.is_empty() {
            state.pending = None;
            return true;
        }
        false
    }

    /// The timer of `token` fired. True when the hold is still going: exit now.
    pub fn expired(&self, token: u32) -> bool {
        let mut state = self.state();
        if state.pending.as_ref().is_some_and(|p| p.token == token) {
            state.pending = None;
            return true;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::{HOLD, QuitDecision, QuitHold, QuitRequested};

    fn windows(labels: &[&str]) -> Vec<String> {
        labels.iter().map(ToString::to_string).collect()
    }

    fn held(hold: &QuitHold, labels: &[&str]) -> u32 {
        match hold.request(windows(labels)) {
            QuitDecision::Hold { token } => token,
            QuitDecision::Exit => panic!("expected a hold"),
        }
    }

    #[test]
    fn the_first_request_holds_and_the_last_answer_exits() {
        let hold = QuitHold::default();
        let token = held(&hold, &["main", "settings"]);
        assert!(!hold.ready(token, "main"));
        assert!(hold.ready(token, "settings"));
        // Done: the timer finds nothing to do.
        assert!(!hold.expired(token));
    }

    #[test]
    fn a_second_request_during_the_wait_exits_at_once() {
        let hold = QuitHold::default();
        let token = held(&hold, &["main"]);
        assert_eq!(hold.request(windows(&["main"])), QuitDecision::Exit);
        assert!(!hold.expired(token));
        assert!(!hold.ready(token, "main"));
    }

    #[test]
    fn the_timer_exits_when_a_window_never_answers() {
        let hold = QuitHold::default();
        let token = held(&hold, &["main", "settings"]);
        assert!(!hold.ready(token, "main"));
        assert!(hold.expired(token));
        assert!(!hold.expired(token));
    }

    #[test]
    fn an_old_token_is_ignored() {
        let hold = QuitHold::default();
        let first = held(&hold, &["main"]);
        assert!(hold.expired(first));
        let second = held(&hold, &["main"]);
        assert_ne!(first, second);
        assert!(!hold.ready(first, "main"));
        assert!(!hold.expired(first));
        assert!(hold.ready(second, "main"));
    }

    #[test]
    fn unknown_tokens_and_windows_are_ignored() {
        let hold = QuitHold::default();
        assert!(!hold.ready(1, "main"));
        assert!(!hold.expired(1));
        let token = held(&hold, &["main"]);
        assert!(!hold.ready(token, "ghost"));
        assert!(!hold.ready(token.wrapping_add(1), "main"));
        assert!(hold.ready(token, "main"));
    }

    #[test]
    fn a_window_answering_twice_counts_once() {
        let hold = QuitHold::default();
        let token = held(&hold, &["main", "settings"]);
        assert!(!hold.ready(token, "main"));
        assert!(!hold.ready(token, "main"));
        assert!(hold.ready(token, "settings"));
    }

    #[test]
    fn no_window_means_nothing_to_wait_for() {
        let hold = QuitHold::default();
        assert_eq!(hold.request(Vec::new()), QuitDecision::Exit);
        // And it did not leave a hold behind: the next request holds.
        held(&hold, &["main"]);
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
