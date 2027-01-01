//! The native folder panel (`NSOpenPanel`, no Tauri plugin, §6.10) behind [`FolderPanel`], for the backup folder (#63).
//! The path stays in Rust: it is never returned to the webview, nor logged.
//!
//! The e2e test build opens no panel: it answers from `e2e_panels`.

use std::future::Future;
use std::path::PathBuf;

use tauri::{Runtime, WebviewWindow};

use crate::native_panel::PanelFailed;

/// Asks the user for a folder.
pub trait FolderPanel: Send + Sync {
    /// The chosen folder, `None` when the user cancelled. The panel opens in `start`, or where the system decides.
    fn choose(
        &self,
        start: Option<PathBuf>,
    ) -> impl Future<Output = Result<Option<PathBuf>, PanelFailed>> + Send;
}

/// The macOS folder panel, as a sheet of `window`: one folder, which the user can create there. On other systems (CI
/// builds) it always fails. In the e2e build, on every system, no panel opens.
#[derive(Debug)]
pub struct NativeFolderPanel<R: Runtime>(pub WebviewWindow<R>);

#[cfg(all(target_os = "macos", not(feature = "e2e")))]
impl<R: Runtime> FolderPanel for NativeFolderPanel<R> {
    async fn choose(&self, start: Option<PathBuf>) -> Result<Option<PathBuf>, PanelFailed> {
        use objc2_app_kit::NSOpenPanel;
        use objc2_foundation::{NSURL, ns_string};

        crate::native_panel::ask(&self.0, move |mtm| {
            let panel = NSOpenPanel::openPanel(mtm);
            panel.setCanChooseDirectories(true);
            panel.setCanChooseFiles(false);
            panel.setAllowsMultipleSelection(false);
            panel.setCanCreateDirectories(true);
            panel.setMessage(Some(ns_string!(
                "Choisissez le dossier où Harvey enregistrera vos sauvegardes."
            )));
            panel.setPrompt(Some(ns_string!("Choisir")));
            if let Some(url) = start.and_then(NSURL::from_directory_path) {
                panel.setDirectoryURL(Some(&url));
            }
            panel.into_super()
        })
        .await
    }
}

#[cfg(all(not(target_os = "macos"), not(feature = "e2e")))]
impl<R: Runtime> FolderPanel for NativeFolderPanel<R> {
    async fn choose(&self, _start: Option<PathBuf>) -> Result<Option<PathBuf>, PanelFailed> {
        Err(PanelFailed)
    }
}

#[cfg(feature = "e2e")]
impl<R: Runtime> FolderPanel for NativeFolderPanel<R> {
    async fn choose(&self, _start: Option<PathBuf>) -> Result<Option<PathBuf>, PanelFailed> {
        use crate::e2e_panels::{folder_answer, pick_path};

        Ok(folder_answer(pick_path()))
    }
}
