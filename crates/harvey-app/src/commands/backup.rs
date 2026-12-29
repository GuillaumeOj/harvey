//! The recovery key of this Mac's backup key (#62, ADR-007): show it once, save it to a file, record that the user
//! saved it. Thin adapters over [`BackupService`], in the settings window.
//!
//! The key text goes to the webview in `display` mode only (spec decision 19). It is never in a log, an error or an
//! event, and the path of the saved file never leaves Rust.

use std::sync::atomic::{AtomicBool, Ordering};

use harvey_core::Actor;
use harvey_core::backup::{BackupService, SecretText};
use serde::{Deserialize, Serialize, Serializer};
use tauri::{State, WebviewWindow};

use crate::error::AppError;
use crate::save_panel::{NativeSavePanel, SavePanel, write_private_file};
use crate::startup::Startup;

/// The name the save panel proposes.
pub const RECOVERY_KEY_FILE_NAME: &str = "Harvey-cle-de-recuperation.txt";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum RecoveryKeyExportMode {
    /// Return the key, to show or print it. Refused once the user confirmed that it is saved.
    Display,
    /// Save it to a file chosen in the native save panel.
    File,
}

/// What `backup_recovery_key_export` did.
#[derive(Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RecoveryKeyExport {
    /// `text` is ready to show in a monospace block or to print. Never cache it, log it or put it in a query cache.
    Displayed { text: KeyText },
    /// The file is written.
    Saved,
    /// The panel was closed: nothing was written.
    Cancelled,
}

/// The recovery key on its way to the webview, zeroised and redacted until then.
#[derive(Debug, specta::Type)]
#[specta(transparent, inline)]
pub struct KeyText(#[specta(type = String)] SecretText);

/// The one place the key leaves its wrapper: the IPC answer.
impl Serialize for KeyText {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.0.expose())
    }
}

/// One save panel at a time.
#[derive(Debug, Default)]
pub struct PanelSlot(AtomicBool);

/// The slot, taken until dropped.
struct OpenPanel<'a>(&'a AtomicBool);

impl PanelSlot {
    fn take(&self) -> Result<OpenPanel<'_>, AppError> {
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

/// Shows this Mac's recovery key (`display`, until the user confirmed that it is saved) or saves it to a file
/// (`file`, through the native save panel). Creates the key if there is none.
#[tauri::command]
#[specta::specta]
pub async fn backup_recovery_key_export(
    window: WebviewWindow,
    startup: State<'_, Startup>,
    mode: RecoveryKeyExportMode,
) -> Result<RecoveryKeyExport, AppError> {
    let state = startup.services().await?;
    export(
        state.backup(),
        state.save_panel(),
        &NativeSavePanel(window),
        mode,
    )
    .await
}

/// Records that the user saved the recovery key of this Mac's active key. A second call keeps the first date.
#[tauri::command]
#[specta::specta]
pub async fn backup_recovery_key_confirm_saved(
    startup: State<'_, Startup>,
) -> Result<(), AppError> {
    let state = startup.services().await?;
    confirm_saved(state.backup()).await
}

async fn export(
    backup: &BackupService,
    slot: &PanelSlot,
    panel: &impl SavePanel,
    mode: RecoveryKeyExportMode,
) -> Result<RecoveryKeyExport, AppError> {
    match mode {
        RecoveryKeyExportMode::Display => {
            let text = backup.recovery_key_text(Actor::app()).await?;
            Ok(RecoveryKeyExport::Displayed {
                text: KeyText(text),
            })
        }
        RecoveryKeyExportMode::File => save(backup, slot, panel).await,
    }
}

async fn save(
    backup: &BackupService,
    slot: &PanelSlot,
    panel: &impl SavePanel,
) -> Result<RecoveryKeyExport, AppError> {
    // Before the key, so that a second call does not queue behind a Keychain prompt and then open a second panel.
    let _open = slot.take()?;
    // Before the panel: no point in asking where to save a key that cannot be read.
    let content = backup.recovery_key_file(Actor::app()).await?;
    let chosen = panel.choose(RECOVERY_KEY_FILE_NAME).await.map_err(|_| {
        tracing::warn!("the save panel failed");
        AppError::Storage
    })?;
    let Some(path) = chosen else {
        return Ok(RecoveryKeyExport::Cancelled);
    };
    let written = tauri::async_runtime::spawn_blocking(move || {
        write_private_file(&path, content.expose().as_bytes())
    })
    .await
    .map_err(|_| AppError::Internal)?;
    written.map_err(|e| {
        // The kind only: the error itself may name the path.
        tracing::warn!(kind = ?e.kind(), "the recovery key file could not be written");
        AppError::Storage
    })?;
    Ok(RecoveryKeyExport::Saved)
}

async fn confirm_saved(backup: &BackupService) -> Result<(), AppError> {
    Ok(backup.confirm_recovery_key_saved(Actor::app()).await?)
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use std::{fs, io};

    use harvey_core::SystemClock;
    use harvey_core::backup::{BackupKey, FakeKeyStore, KeyStore, KeyStoreError};
    use harvey_core::settings::{MemoryDeviceStore, REGISTRY, SettingsService};
    use harvey_db::DataDir;
    use serde_json::json;
    use tempfile::TempDir;
    use tokio::sync::Notify;

    use super::*;
    use crate::save_panel::PanelFailed;

    struct Env {
        tmp: TempDir,
        keys: Arc<FakeKeyStore>,
        backup: BackupService,
        slot: PanelSlot,
    }

    fn env() -> Env {
        let tmp = tempfile::tempdir().unwrap();
        let data_dir = DataDir::from_path(tmp.path()).unwrap();
        let keys = Arc::new(FakeKeyStore::new());
        let backup = BackupService::new(
            data_dir,
            Arc::clone(&keys) as Arc<dyn KeyStore>,
            Arc::new(SettingsService::new(
                &REGISTRY,
                Arc::new(MemoryDeviceStore::new()),
            )),
            Arc::new(SystemClock),
            "1.2.3",
        );
        Env {
            tmp,
            keys,
            backup,
            slot: PanelSlot::default(),
        }
    }

    /// Answers with `answer`, and counts how often it was asked.
    struct FakePanel {
        answer: Result<Option<PathBuf>, PanelFailed>,
        asked: Mutex<Vec<&'static str>>,
    }

    impl FakePanel {
        fn new(answer: Result<Option<PathBuf>, PanelFailed>) -> Self {
            Self {
                answer,
                asked: Mutex::default(),
            }
        }

        fn saving(path: PathBuf) -> Self {
            Self::new(Ok(Some(path)))
        }

        fn asked(&self) -> Vec<&'static str> {
            self.asked.lock().unwrap().clone()
        }
    }

    impl SavePanel for FakePanel {
        async fn choose(&self, default_name: &'static str) -> Result<Option<PathBuf>, PanelFailed> {
            self.asked.lock().unwrap().push(default_name);
            self.answer.clone()
        }
    }

    impl Env {
        async fn export(
            &self,
            panel: &FakePanel,
            mode: RecoveryKeyExportMode,
        ) -> Result<RecoveryKeyExport, AppError> {
            export(&self.backup, &self.slot, panel, mode).await
        }

        async fn display(&self) -> Result<String, AppError> {
            let panel = FakePanel::new(Err(PanelFailed));
            match self.export(&panel, RecoveryKeyExportMode::Display).await? {
                RecoveryKeyExport::Displayed { text } => {
                    assert!(panel.asked().is_empty());
                    Ok(text.0.expose().to_owned())
                }
                other => panic!("unexpected: {other:?}"),
            }
        }

        fn key_count(&self) -> usize {
            self.keys.list().unwrap().len()
        }
    }

    const KEY_DENIED: fn() -> AppError = || AppError::permission_denied("backup_key");

    #[tokio::test]
    async fn display_creates_the_key_and_returns_its_text() {
        let env = env();
        let text = env.display().await.unwrap();
        assert!(
            text.starts_with("AGE-SECRET-KEY-1\n"),
            "{:?}",
            text.lines().next()
        );
        assert_eq!(env.key_count(), 1);
        // The same key, as long as the user has not confirmed.
        assert_eq!(env.display().await.unwrap(), text);
        assert_eq!(env.key_count(), 1);
    }

    #[tokio::test]
    async fn display_is_refused_once_confirmed_and_file_still_works() {
        let env = env();
        env.display().await.unwrap();
        confirm_saved(&env.backup).await.unwrap();
        assert_eq!(
            env.display().await.unwrap_err(),
            AppError::conflict("backup.recovery_key_already_saved")
        );
        let path = env.tmp.path().join("key.txt");
        let saved = env
            .export(
                &FakePanel::saving(path.clone()),
                RecoveryKeyExportMode::File,
            )
            .await;
        assert!(matches!(saved, Ok(RecoveryKeyExport::Saved)), "{saved:?}");
        assert!(path.is_file());
    }

    #[tokio::test]
    async fn file_writes_a_private_identity_file() {
        let env = env();
        let path = env.tmp.path().join("chosen.txt");
        let panel = FakePanel::saving(path.clone());
        let saved = env.export(&panel, RecoveryKeyExportMode::File).await;
        assert!(matches!(saved, Ok(RecoveryKeyExport::Saved)), "{saved:?}");
        assert_eq!(panel.asked(), ["Harvey-cle-de-recuperation.txt"]);
        assert_eq!(env.key_count(), 1);
        let content = fs::read_to_string(&path).unwrap();
        let key = BackupKey::parse_recovery_key(&content).unwrap();
        assert_eq!(env.keys.list().unwrap(), [key.id()]);
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[tokio::test]
    async fn a_closed_panel_is_cancelled_and_frees_the_slot() {
        let env = env();
        let panel = FakePanel::new(Ok(None));
        for _ in 0..2 {
            let cancelled = env.export(&panel, RecoveryKeyExportMode::File).await;
            assert!(
                matches!(cancelled, Ok(RecoveryKeyExport::Cancelled)),
                "{cancelled:?}"
            );
        }
        assert_eq!(panel.asked().len(), 2);
    }

    #[tokio::test]
    async fn a_second_panel_is_a_conflict() {
        /// Stays open until released.
        #[derive(Default)]
        struct HeldPanel {
            opened: Notify,
            close: Notify,
        }

        impl SavePanel for HeldPanel {
            async fn choose(
                &self,
                _default_name: &'static str,
            ) -> Result<Option<PathBuf>, PanelFailed> {
                self.opened.notify_one();
                self.close.notified().await;
                Ok(None)
            }
        }

        let env = env();
        let held = HeldPanel::default();
        let first = export(&env.backup, &env.slot, &held, RecoveryKeyExportMode::File);
        let second = async {
            held.opened.notified().await;
            let panel = FakePanel::new(Ok(None));
            let refused = env.export(&panel, RecoveryKeyExportMode::File).await;
            assert!(panel.asked().is_empty());
            // Display does not use the panel.
            env.display().await.unwrap();
            held.close.notify_one();
            refused
        };
        let (first, second) = tokio::join!(first, second);
        assert!(matches!(first, Ok(RecoveryKeyExport::Cancelled)));
        assert_eq!(
            second.unwrap_err(),
            AppError::conflict("backup.save_panel_open")
        );
        assert!(env.slot.take().is_ok());
    }

    #[tokio::test]
    async fn a_refused_or_missing_key_is_permission_denied_before_any_panel() {
        for failure in [KeyStoreError::AccessDenied, KeyStoreError::Missing] {
            let env = env();
            env.keys.set_failure(Some(failure));
            assert_eq!(env.display().await.unwrap_err(), KEY_DENIED());
            let panel = FakePanel::new(Ok(None));
            let refused = env.export(&panel, RecoveryKeyExportMode::File).await;
            assert_eq!(refused.unwrap_err(), KEY_DENIED());
            assert!(panel.asked().is_empty());
            // The slot is free again.
            assert!(env.slot.take().is_ok());
        }
    }

    #[tokio::test]
    async fn an_unwritable_file_is_a_storage_error_and_leaves_nothing() {
        let env = env();
        let folder = env.tmp.path().join("folder");
        fs::create_dir(&folder).unwrap();
        // A directory where the file should go.
        let path = folder.join("key.txt");
        fs::create_dir(&path).unwrap();
        for panel in [
            FakePanel::saving(path),
            FakePanel::saving(folder.join("missing").join("key.txt")),
            FakePanel::new(Err(PanelFailed)),
        ] {
            let failed = env.export(&panel, RecoveryKeyExportMode::File).await;
            assert_eq!(failed.unwrap_err(), AppError::Storage);
        }
        let left: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(left, ["key.txt"]);
    }

    #[tokio::test]
    async fn confirm_needs_an_active_key_and_can_be_repeated() {
        let env = env();
        assert_eq!(confirm_saved(&env.backup).await.unwrap_err(), KEY_DENIED());
        env.display().await.unwrap();
        confirm_saved(&env.backup).await.unwrap();
        let first = env
            .backup
            .recovery_key_saved_at(Actor::app())
            .await
            .unwrap();
        assert!(first.is_some());
        confirm_saved(&env.backup).await.unwrap();
        assert_eq!(
            env.backup
                .recovery_key_saved_at(Actor::app())
                .await
                .unwrap(),
            first
        );
    }

    #[test]
    fn the_answer_serializes_as_the_contract_says() {
        let text = BackupKey::generate().recovery_key_display();
        let shown = text.expose().to_owned();
        let displayed = RecoveryKeyExport::Displayed {
            text: KeyText(text),
        };
        assert!(!format!("{displayed:?}").contains("AGE-SECRET-KEY"));
        assert_eq!(
            serde_json::to_value(&displayed).unwrap(),
            json!({ "kind": "displayed", "text": shown })
        );
        assert_eq!(
            serde_json::to_value(RecoveryKeyExport::Saved).unwrap(),
            json!({ "kind": "saved" })
        );
        assert_eq!(
            serde_json::to_value(RecoveryKeyExport::Cancelled).unwrap(),
            json!({ "kind": "cancelled" })
        );
        for (mode, name) in [
            (RecoveryKeyExportMode::Display, "display"),
            (RecoveryKeyExportMode::File, "file"),
        ] {
            assert_eq!(
                serde_json::from_value::<RecoveryKeyExportMode>(json!(name)).unwrap(),
                mode
            );
        }
    }

    thread_local! {
        static LOGS: RefCell<Vec<u8>> = RefCell::default();
    }

    struct ThreadLogs;

    impl io::Write for ThreadLogs {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            LOGS.with_borrow_mut(|logs| logs.extend_from_slice(buf));
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    /// Captures this thread's log lines until the guard is dropped.
    fn capture_logs() -> tracing::subscriber::DefaultGuard {
        // As in `links`: without a global subscriber, a test running beside this one can reach a log statement first
        // and leave it disabled. Whichever test comes first sets it.
        let _ = tracing::subscriber::set_global_default(tracing_subscriber::registry());
        LOGS.take();
        let subscriber = tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_writer(|| ThreadLogs)
            .finish();
        tracing::subscriber::set_default(subscriber)
    }

    /// The command's own logs, on this thread (`harvey-core`'s `backup_leaks` covers the service's).
    #[tokio::test]
    async fn no_key_and_no_path_in_logs_or_errors() {
        let _capture = capture_logs();

        let env = env();
        let text = env.display().await.unwrap();
        let path = env.tmp.path().join("secret-folder").join("secret-name.txt");
        let mut errors = String::new();
        for panel in [FakePanel::saving(path), FakePanel::new(Err(PanelFailed))] {
            let error = env
                .export(&panel, RecoveryKeyExportMode::File)
                .await
                .unwrap_err();
            errors.push_str(&format!("{error} {error:?}"));
        }

        let logs = String::from_utf8(LOGS.take()).unwrap();
        assert!(
            logs.contains("the recovery key file could not be written"),
            "{logs}"
        );
        let first_group = text.lines().nth(1).unwrap().split(' ').next().unwrap();
        for secret in [
            "AGE-SECRET-KEY",
            first_group,
            "secret-folder",
            "secret-name",
        ] {
            assert!(!logs.contains(secret), "in the logs: {logs}");
            assert!(!errors.contains(secret), "in an error: {errors}");
        }
    }
}
