//! `window_focus_fullscreen`: editor focus mode and native full screen (#53), whose logic is in
//! [`crate::focus_fullscreen`]. `window_print` (#66).

use tauri::{Runtime, State, WebviewWindow};

use super::alias::window_alias;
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

/// Asks macOS for the print panel of the calling window, as its sheet, and returns at once: whether the user prints is not
/// known. What is printed is for the print CSS of the page to say.
#[tauri::command]
#[specta::specta]
pub async fn window_print(window: WebviewWindow) -> Result<(), AppError> {
    print(&window)
}

window_alias!(main, async window_print(window: WebviewWindow) -> Result<(), AppError>);

fn print<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), AppError> {
    window.print().map_err(|_| {
        tracing::warn!("the print panel could not be asked for");
        AppError::Storage
    })
}

#[cfg(test)]
mod tests {
    use tauri::test::mock_app;
    use tauri::utils::config::WindowConfig;

    use super::print;

    #[test]
    fn any_window_can_print() {
        let app = mock_app();
        for label in [crate::MAIN_WINDOW, crate::settings_window::SETTINGS_WINDOW] {
            let config = WindowConfig {
                label: label.into(),
                ..WindowConfig::default()
            };
            let window = crate::guarded_window(app.handle(), &config)
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(print(&window), Ok(()));
        }
    }
}
