//! `window_focus_fullscreen`: editor focus mode and native full screen (#53). The logic is in
//! [`crate::focus_fullscreen`].

use tauri::{State, WebviewWindow};

use crate::error::AppError;
use crate::focus_fullscreen::{FocusFullscreen, FocusFullscreenState};

/// Focus mode starts (`enter: true`) or ends (`enter: false`). Enters full screen only when it is not in it already,
/// and leaves only what it entered. Returns the state the window is in or heading to, not the settled one: the UI
/// waits for `focus_fullscreen_changed`. `transition` says this call asked the system to change. Ordering is the
/// caller's job: the UI chains its calls. Granted to the main window only.
#[tauri::command]
#[specta::specta]
#[allow(
    clippy::needless_pass_by_value,
    reason = "Tauri passes injected arguments by value"
)]
pub async fn window_focus_fullscreen(
    window: WebviewWindow,
    focus: State<'_, FocusFullscreen>,
    enter: bool,
) -> Result<FocusFullscreenState, AppError> {
    focus.request(window.label(), enter, &window).map_err(|_| {
        // The kind only: no window content in the logs.
        tracing::warn!(enter, "the full-screen request failed");
        AppError::Internal
    })
}
