//! The native "save as" panel (`NSSavePanel`, no Tauri plugin, §6.10) behind [`SavePanel`], and the private file
//! written where the user chose. The chosen path stays in Rust: it is never returned to the webview, nor logged.

use std::fs::Permissions;
use std::future::Future;
use std::io::{self, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use tauri::{Runtime, WebviewWindow};

/// The panel could not be shown, or gave no usable file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PanelFailed;

/// Asks the user where to save a file.
pub trait SavePanel: Send + Sync {
    /// The chosen file, `default_name` being proposed; `None` when the user cancelled.
    fn choose(
        &self,
        default_name: &'static str,
    ) -> impl Future<Output = Result<Option<PathBuf>, PanelFailed>> + Send;
}

/// The macOS save panel, as a sheet of `window`. On other systems (CI builds) it always fails.
#[derive(Debug)]
pub struct NativeSavePanel<R: Runtime>(pub WebviewWindow<R>);

#[cfg(target_os = "macos")]
impl<R: Runtime> SavePanel for NativeSavePanel<R> {
    async fn choose(&self, default_name: &'static str) -> Result<Option<PathBuf>, PanelFailed> {
        let (answer, answered) = tokio::sync::oneshot::channel();
        let window = self.0.clone();
        self.0
            .run_on_main_thread(move || macos::begin_sheet(&window, default_name, answer))
            .map_err(|_| PanelFailed)?;
        // No answer: the window was destroyed with its sheet.
        answered.await.unwrap_or(Ok(None))
    }
}

#[cfg(not(target_os = "macos"))]
impl<R: Runtime> SavePanel for NativeSavePanel<R> {
    async fn choose(&self, _default_name: &'static str) -> Result<Option<PathBuf>, PanelFailed> {
        Err(PanelFailed)
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::cell::Cell;
    use std::path::PathBuf;

    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2::rc::Retained;
    use objc2_app_kit::{
        NSModalResponse, NSModalResponseCancel, NSModalResponseOK, NSSavePanel, NSWindow,
    };
    use objc2_foundation::NSString;
    use tauri::{Runtime, WebviewWindow};
    use tokio::sync::oneshot;

    use super::PanelFailed;

    type Answer = oneshot::Sender<Result<Option<PathBuf>, PanelFailed>>;

    /// Opens the sheet and returns at once: `answer` is sent when the user closes it. Main thread only.
    pub(super) fn begin_sheet<R: Runtime>(
        window: &WebviewWindow<R>,
        default_name: &str,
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
        let panel = NSSavePanel::savePanel(mtm);
        panel.setNameFieldStringValue(&NSString::from_str(default_name));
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
}

/// Writes `content` to `path`, readable by its owner only (0600): first to a temp file of the same folder, then by a
/// rename, so that `path` never holds half a file. The temp file is removed on failure.
///
/// # Errors
///
/// The I/O error of the folder, the write or the rename.
pub fn write_private_file(path: &Path, content: &[u8]) -> io::Result<()> {
    let folder = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut file = tempfile::Builder::new()
        .prefix(".harvey-")
        .suffix(".tmp")
        .tempfile_in(folder)?;
    // Whatever the umask. The temp file was created private, so a volume without modes loses nothing here.
    if_supported(
        file.as_file()
            .set_permissions(Permissions::from_mode(0o600)),
    )?;
    file.write_all(content)?;
    if_supported(file.as_file().sync_all())?;
    // A failed rename gives the temp file back inside the error, and dropping it removes it.
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}

/// Lets through a step that the volume cannot do: on macOS `sync_all` is `F_FULLFSYNC`, which network shares refuse,
/// and the key must still be savable there. Every other failure stays one.
fn if_supported(step: io::Result<()>) -> io::Result<()> {
    // Raw codes, as std gives ENOTTY and ENOTSUP no `ErrorKind`. ENOTSUP and EOPNOTSUPP differ on macOS only.
    const UNSUPPORTED: [i32; 4] = [libc::EINVAL, libc::ENOTTY, libc::ENOTSUP, libc::EOPNOTSUPP];
    match step {
        Err(e)
            if e.raw_os_error()
                .is_some_and(|code| UNSUPPORTED.contains(&code)) =>
        {
            Ok(())
        }
        step => step,
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn entries(folder: &Path) -> Vec<String> {
        fs::read_dir(folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect()
    }

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn the_file_is_private_and_alone_in_its_folder() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("key.txt");
        write_private_file(&path, b"secret").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"secret");
        assert_eq!(mode(&path), 0o600);
        assert_eq!(entries(folder.path()), ["key.txt"]);
    }

    #[test]
    fn an_existing_file_is_replaced_and_made_private() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("key.txt");
        fs::write(&path, "older and much longer content").unwrap();
        fs::set_permissions(&path, Permissions::from_mode(0o644)).unwrap();
        write_private_file(&path, b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(mode(&path), 0o600);
    }

    #[test]
    fn a_failed_rename_leaves_no_temp_file() {
        let folder = tempfile::tempdir().unwrap();
        // A directory where the file should go: the write succeeds, the rename does not.
        let path = folder.path().join("key.txt");
        fs::create_dir(&path).unwrap();
        assert!(write_private_file(&path, b"secret").is_err());
        assert_eq!(entries(folder.path()), ["key.txt"]);
        assert!(entries(&path).is_empty());
    }

    #[test]
    fn only_an_unsupported_step_is_let_through() {
        let failed = |code| if_supported(Err(io::Error::from_raw_os_error(code)));
        for code in [libc::EINVAL, libc::ENOTTY, libc::ENOTSUP, libc::EOPNOTSUPP] {
            assert!(failed(code).is_ok(), "{code}");
        }
        for code in [libc::EPERM, libc::EIO, libc::ENOSPC] {
            assert_eq!(failed(code).unwrap_err().raw_os_error(), Some(code));
        }
        assert!(if_supported(Ok(())).is_ok());
    }

    #[test]
    fn a_missing_folder_is_an_error() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("missing").join("key.txt");
        assert_eq!(
            write_private_file(&path, b"secret").unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
    }
}
