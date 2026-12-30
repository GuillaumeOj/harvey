//! The native "open" panel (`NSOpenPanel`, no Tauri plugin, §6.10) behind [`OpenPanel`], to pick a backup to restore
//! (#65). The path of the chosen file stays in Rust, behind a token: only its name goes to the webview.
//!
//! With `fake-platform`, and on every OS but macOS, the panel answers the file named by [`FILE_ENV`], or is cancelled.

use std::future::Future;
use std::path::PathBuf;

use tauri::{Runtime, WebviewWindow};

use crate::native_panel::PanelFailed;

/// The file that the fake panel answers. Unset or empty: the panel is cancelled.
pub const FILE_ENV: &str = "HARVEY_FAKE_RESTORE_FILE";

/// Asks the user for the file of a backup.
pub trait OpenPanel: Send + Sync {
    /// The chosen file; `None` when the user cancelled.
    fn choose(&self) -> impl Future<Output = Result<Option<PathBuf>, PanelFailed>> + Send;
}

/// The panel of this build, as a sheet of `window`.
#[derive(Debug)]
pub struct PlatformOpenPanel<R: Runtime>(pub WebviewWindow<R>);

#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
impl<R: Runtime> OpenPanel for PlatformOpenPanel<R> {
    async fn choose(&self) -> Result<Option<PathBuf>, PanelFailed> {
        crate::native_panel::ask(&self.0, macos::panel).await
    }
}

#[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
impl<R: Runtime> OpenPanel for PlatformOpenPanel<R> {
    async fn choose(&self) -> Result<Option<PathBuf>, PanelFailed> {
        let file = std::env::var_os(FILE_ENV).filter(|file| !file.is_empty());
        Ok(file.map(PathBuf::from))
    }
}

#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod macos {
    use objc2::MainThreadMarker;
    use objc2::rc::Retained;
    use objc2_app_kit::{NSOpenPanel, NSSavePanel};
    use objc2_foundation::NSString;

    const MESSAGE: &str = "Choisissez la sauvegarde à restaurer.";
    const PROMPT: &str = "Choisir";

    /// No filter on the extension: a renamed backup must stay usable, and any other file is refused by the prepare.
    pub(super) fn panel(mtm: MainThreadMarker) -> Retained<NSSavePanel> {
        let panel = NSOpenPanel::openPanel(mtm);
        panel.setCanChooseFiles(true);
        panel.setCanChooseDirectories(false);
        panel.setAllowsMultipleSelection(false);
        // Otherwise the panel refuses a file that iCloud evicted: the prepare downloads it, with its progress.
        panel.setCanDownloadUbiquitousContents(false);
        let message = NSString::from_str(MESSAGE);
        panel.setTitle(Some(&message));
        panel.setMessage(Some(&message));
        panel.setPrompt(Some(&NSString::from_str(PROMPT)));
        panel.into_super()
    }
}
