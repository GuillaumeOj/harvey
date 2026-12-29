//! What the native file panels share on macOS: a sheet of a window, and one answer.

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

use crate::save_panel::PanelFailed;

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
    let answer = Cell::new(Some(answer));
    RcBlock::new(move |response: NSModalResponse| {
        let Some(answer) = answer.take() else {
            return;
        };
        let chosen = if response == NSModalResponseOK {
            panel
                .URL()
                .and_then(|url| url.path())
                .map(|path| Some(PathBuf::from(path.to_string())))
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
