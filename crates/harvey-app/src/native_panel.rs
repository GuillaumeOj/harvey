//! What the native file panels ([`save_panel`](crate::save_panel), [`folder_panel`](crate::folder_panel),
//! [`open_panel`](crate::open_panel) and the [`export`](crate::export)'s) share: one error, and on macOS a sheet of a
//! window with one answer. [`PanelSlot`] lets one panel of the backups open at a time: the key's, the folder's or the
//! restore's. A chosen path stays in Rust: it is never returned to the webview, nor logged.

use std::sync::atomic::{AtomicBool, Ordering};

use crate::error::AppError;

/// The panel could not be shown, or gave no usable file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PanelFailed;

/// One of these panels at a time, whichever it is.
#[derive(Debug, Default)]
pub struct PanelSlot(AtomicBool);

/// The slot, taken until dropped.
pub(crate) struct OpenPanel<'a>(&'a AtomicBool);

impl PanelSlot {
    pub(crate) fn take(&self) -> Result<OpenPanel<'_>, AppError> {
        if self.0.swap(true, Ordering::AcqRel) {
            return Err(AppError::conflict("backup.save_panel_open"));
        }
        Ok(OpenPanel(&self.0))
    }
}

impl Drop for OpenPanel<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[cfg(all(target_os = "macos", not(feature = "e2e")))]
pub(crate) use macos::ask;

// The e2e build has no native panel left.
#[cfg(all(target_os = "macos", not(feature = "e2e")))]
mod macos {
    use std::cell::Cell;
    use std::path::PathBuf;

    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2::rc::Retained;
    use objc2_app_kit::{
        NSModalResponse, NSModalResponseCancel, NSModalResponseOK, NSSavePanel, NSWindow,
    };
    use tauri::{Runtime, WebviewWindow};
    use tokio::sync::oneshot;

    use super::PanelFailed;

    type Answer = oneshot::Sender<Result<Option<PathBuf>, PanelFailed>>;

    /// Shows the panel that `make` builds on the main thread, as a sheet of `window`, and waits for the user. `None`: the
    /// panel was cancelled, or the window was destroyed with it.
    pub(crate) async fn ask<R: Runtime>(
        window: &WebviewWindow<R>,
        make: impl FnOnce(MainThreadMarker) -> Retained<NSSavePanel> + Send + 'static,
    ) -> Result<Option<PathBuf>, PanelFailed> {
        let (answer, answered) = oneshot::channel();
        let owner = window.clone();
        window
            .run_on_main_thread(move || begin(&owner, make, answer))
            .map_err(|_| PanelFailed)?;
        // No answer: the window was destroyed with its sheet.
        answered.await.unwrap_or(Ok(None))
    }

    /// Opens the sheet and returns at once: `answer` is sent when the user closes it. Main thread only.
    fn begin<R: Runtime>(
        window: &WebviewWindow<R>,
        make: impl FnOnce(MainThreadMarker) -> Retained<NSSavePanel>,
        answer: Answer,
    ) {
        let (Some(mtm), Ok(ns_window)) = (MainThreadMarker::new(), window.ns_window()) else {
            let _ = answer.send(Err(PanelFailed));
            return;
        };
        // SAFETY: `ns_window` is the `NSWindow` of `window`, which is alive: we hold its handle, and windows are only
        // destroyed on the main thread, where this runs.
        #[allow(unsafe_code, reason = "Tauri hands out the NSWindow as a raw pointer")]
        let Some(ns_window) = (unsafe { ns_window.cast::<NSWindow>().as_ref() }) else {
            let _ = answer.send(Err(PanelFailed));
            return;
        };
        let panel = make(mtm);
        let handler = completion_handler(panel.clone(), answer);
        panel.beginSheetModalForWindow_completionHandler(ns_window, &handler);
    }

    fn completion_handler(
        panel: Retained<NSSavePanel>,
        answer: Answer,
    ) -> RcBlock<dyn Fn(NSModalResponse)> {
        // Taken by the first call, which also ends the cycle between the panel and its handler.
        let state = Cell::new(Some((panel, answer)));
        RcBlock::new(move |response: NSModalResponse| {
            let Some((panel, answer)) = state.take() else {
                return;
            };
            let chosen = if response == NSModalResponseOK {
                panel
                    .URL()
                    .and_then(|url| url.to_file_path())
                    .map(Some)
                    .ok_or(PanelFailed)
            } else if response == NSModalResponseCancel {
                Ok(None)
            } else {
                // `NSModalResponseAbort`: the panel could not be displayed.
                Err(PanelFailed)
            };
            let _ = answer.send(chosen);
        })
    }
}
