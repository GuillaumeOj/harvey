//! The native panels, the iCloud probe and the Finder.

use std::path::{Path, PathBuf};

use harvey_core::backup::export::ExportFormat;
use objc2::MainThreadMarker;
use objc2::rc::Retained;
use objc2_app_kit::{NSOpenPanel, NSSavePanel, NSWorkspace};
use objc2_foundation::{NSArray, NSString, NSURL};
use tauri::{AppHandle, Manager, Runtime};

use super::destination::CloudProbe;
use super::picker::{DestinationPicker, PanelRequest, PickFuture, Revealer};
use crate::error::AppError;
use crate::native_panel::{self, PanelFailed};
use crate::settings_window::SETTINGS_WINDOW;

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
            native_panel::ask(&window, move |mtm| panel(&request, mtm))
                .await
                .map_err(|PanelFailed| failed("panel"))
        })
    }
}

fn panel(request: &PanelRequest, mtm: MainThreadMarker) -> Retained<NSSavePanel> {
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
    panel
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
    crate::icloud::macos::is_ubiquitous(&url)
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
