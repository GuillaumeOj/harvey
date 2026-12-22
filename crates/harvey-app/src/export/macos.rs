//! The native panels, the iCloud probe and the Finder. The only `unsafe` code of the export.

use std::cell::Cell;
use std::path::{Path, PathBuf};

use block2::RcBlock;
use harvey_core::backup::export::ExportFormat;
use objc2::rc::Retained;
use objc2::{MainThreadMarker, Message};
use objc2_app_kit::{
    NSModalResponse, NSModalResponseCancel, NSModalResponseOK, NSOpenPanel, NSSavePanel, NSWindow,
    NSWorkspace,
};
use objc2_foundation::{NSArray, NSNumber, NSString, NSURL, NSURLIsUbiquitousItemKey};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tokio::sync::oneshot;

use super::destination::CloudProbe;
use super::picker::{DestinationPicker, PanelRequest, PickFuture, Revealer};
use crate::error::AppError;
use crate::settings_window::SETTINGS_WINDOW;

type Answer = Result<Option<PathBuf>, AppError>;

/// Logs why the system call could not be made: never the cause's own text, which may name a file.
fn failed(what: &'static str) -> AppError {
    tracing::error!(what, "export platform call failed");
    AppError::Internal
}

/// The real system.
#[derive(Debug)]
pub struct MacPlatform<R: Runtime>(AppHandle<R>);

impl<R: Runtime> MacPlatform<R> {
    pub fn new(app: AppHandle<R>) -> Self {
        Self(app)
    }
}

impl<R: Runtime> DestinationPicker for MacPlatform<R> {
    fn pick(&self, request: PanelRequest) -> PickFuture<'_> {
        Box::pin(async move {
            let window = self
                .0
                .get_webview_window(SETTINGS_WINDOW)
                .ok_or_else(|| failed("no_window"))?;
            let (sender, receiver) = oneshot::channel();
            self.0
                .run_on_main_thread(move || open_sheet(&window, &request, sender))
                .map_err(|_| failed("main_thread"))?;
            // The sender is dropped without an answer when the window goes away with its sheet: nothing was picked.
            receiver.await.unwrap_or(Ok(None))
        })
    }
}

/// Opens the panel as a sheet of `window` and returns; `sender` gets the answer when the user closes it.
fn open_sheet<R: Runtime>(
    window: &WebviewWindow<R>,
    request: &PanelRequest,
    sender: oneshot::Sender<Answer>,
) {
    let (Some(mtm), Some(window)) = (MainThreadMarker::new(), ns_window(window)) else {
        let _ = sender.send(Err(failed("no_window")));
        return;
    };
    let panel = match request.format {
        ExportFormat::Json => save_panel(request, mtm),
        ExportFormat::Csv => folder_panel(mtm),
    };
    let strings = request.strings();
    let message = NSString::from_str(strings.message);
    panel.setTitle(Some(&message));
    panel.setMessage(Some(&message));
    panel.setPrompt(Some(&NSString::from_str(strings.prompt)));
    if let Some(label) = strings.name_label {
        panel.setNameFieldLabel(Some(&NSString::from_str(label)));
    }
    panel.setCanCreateDirectories(true);

    // Taken by the first call, which also ends the cycle between the panel and its handler.
    let state = Cell::new(Some((sender, panel.clone())));
    let handler = RcBlock::new(move |response: NSModalResponse| {
        if let Some((sender, panel)) = state.take() {
            let _ = sender.send(answer(response, &panel));
        }
    });
    panel.beginSheetModalForWindow_completionHandler(&window, &handler);
}

fn answer(response: NSModalResponse, panel: &NSSavePanel) -> Answer {
    if response == NSModalResponseCancel {
        return Ok(None);
    }
    if response != NSModalResponseOK {
        return Err(failed("panel"));
    }
    let path = panel.URL().and_then(|url| url.to_file_path());
    path.map(Some).ok_or_else(|| failed("panel_url"))
}

fn save_panel(request: &PanelRequest, mtm: MainThreadMarker) -> Retained<NSSavePanel> {
    let panel = NSSavePanel::savePanel(mtm);
    #[allow(
        deprecated,
        reason = "`allowedContentTypes` needs objc2-uniform-type-identifiers, a new crate in Cargo.lock"
    )]
    panel.setAllowedFileTypes(Some(&NSArray::from_retained_slice(&[NSString::from_str(
        "json",
    )])));
    panel.setNameFieldStringValue(&NSString::from_str(&request.name));
    panel
}

fn folder_panel(mtm: MainThreadMarker) -> Retained<NSSavePanel> {
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseDirectories(true);
    panel.setCanChooseFiles(false);
    panel.setAllowsMultipleSelection(false);
    panel.into_super()
}

/// The native window behind `window`. Main thread only: `open_sheet` checks it first.
fn ns_window<R: Runtime>(window: &WebviewWindow<R>) -> Option<Retained<NSWindow>> {
    let pointer = window.ns_window().ok()?.cast::<NSWindow>();
    // SAFETY: Tauri returns the window's live `NSWindow` (or a subclass), or null, which gives `None`. We are on the
    // main thread, the only one that closes windows, so it is still alive when it is retained here.
    #[allow(
        unsafe_code,
        reason = "Tauri gives the native window as a raw pointer only"
    )]
    unsafe { pointer.as_ref() }.map(Message::retain)
}

impl<R: Runtime> CloudProbe for MacPlatform<R> {
    fn home(&self) -> Option<PathBuf> {
        harvey_db::real_home().ok()
    }

    fn is_ubiquitous(&self, path: &Path) -> Option<bool> {
        is_ubiquitous(path)
    }
}

fn is_ubiquitous(path: &Path) -> Option<bool> {
    let url = NSURL::from_directory_path(path)?;
    let mut value = None;
    // SAFETY: the key is a constant of Foundation, valid for the life of the process. The call only sets `value`, an
    // out-parameter that lives through it, and its type is checked below by `downcast`.
    #[allow(
        unsafe_code,
        reason = "an extern static and an untyped out-parameter, both from Foundation"
    )]
    let result = unsafe { url.getResourceValue_forKey_error(&mut value, NSURLIsUbiquitousItemKey) };
    result.ok()?;
    let answer = value?.downcast::<NSNumber>().ok()?;
    Some(answer.as_bool())
}

impl<R: Runtime> Revealer for MacPlatform<R> {
    fn reveal(&self, path: &Path) -> Result<(), AppError> {
        let path = path.to_owned();
        self.0
            .run_on_main_thread(move || {
                if let Some(url) = NSURL::from_file_path(&path) {
                    NSWorkspace::sharedWorkspace()
                        .activateFileViewerSelectingURLs(&NSArray::from_retained_slice(&[url]));
                }
            })
            .map_err(|_| failed("main_thread"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_temporary_folder_is_not_ubiquitous() {
        let tmp = tempfile::tempdir().unwrap();
        assert_ne!(is_ubiquitous(tmp.path()), Some(true));
    }

    #[test]
    fn a_missing_folder_has_no_positive_answer() {
        assert_ne!(is_ubiquitous(Path::new("/nonexistent/x")), Some(true));
    }
}
