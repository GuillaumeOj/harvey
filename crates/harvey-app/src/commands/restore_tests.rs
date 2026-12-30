//! The restore commands over a booted app: real database, real backups, a scripted panel and iCloud.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use harvey_core::backup::BackupKey;
use harvey_core::backup::restore::FakeCloudDownload;
use harvey_core::reference::{RefColor, RefCreate, RefList, ReferenceService};
use harvey_db::{Generation, LocalDir};
use serde_json::{Value, json};
use tauri::test::{MockRuntime, mock_app};
use tauri::{App, Listener, Manager};
use tempfile::TempDir;
use tokio::sync::Notify;

use super::*;
use crate::commands::settings_window::maintenance_status;
use crate::events::{EntityChanged, MaintenanceChanged, MaintenanceState};
use crate::export::Exporter;
use crate::on_quit::OnQuitHooks;
use crate::quit::{QuitHold, Step};
use crate::restore::{RestoreShell, on_exit, register_quit_hook};
use crate::startup::testing::{data_dir, fake_platform, manage_shell};
use crate::startup::{boot, take_app_lock};
use crate::test_logs::CapturedLogs;
use crate::test_support::{parse, restore_guard};

/// The period of the change feed.
const PERIOD: Duration = Duration::from_millis(10);

const WAIT: Duration = Duration::from_secs(20);
/// Long enough for a commit that does not wait to be over.
const A_WHILE: Duration = Duration::from_millis(200);
const FILE_NAME: &str = "Jeanne Dupont.harvey-backup";

type Events = Arc<Mutex<Vec<(&'static str, Value)>>>;

struct Env {
    tmp: TempDir,
    app: App<MockRuntime>,
    events: Events,
}

/// Always answers the same.
struct FakePanel(Result<Option<PathBuf>, PanelFailed>);

impl OpenPanel for FakePanel {
    async fn choose(&self) -> Result<Option<PathBuf>, PanelFailed> {
        self.0.clone()
    }
}

impl Env {
    async fn new() -> Self {
        Self::with_cloud(None).await
    }

    async fn with_cloud(cloud: Option<FakeCloudDownload>) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let app = mock_app();
        tauri_specta::Builder::<MockRuntime>::new()
            .events(tauri_specta::collect_events![
                EntityChanged,
                MaintenanceChanged,
                BackupRestoreProgress
            ])
            .mount_events(&app);
        let events = Events::default();
        for name in [
            EntityChanged::NAME,
            MaintenanceChanged::NAME,
            BackupRestoreProgress::NAME,
        ] {
            let sink = Arc::clone(&events);
            app.listen_any(name, move |event| {
                let payload = serde_json::from_str(event.payload()).unwrap();
                sink.lock().unwrap().push((name, payload));
            });
        }
        manage_shell(&app);
        let mut shell = RestoreShell::new(app.handle());
        if let Some(cloud) = cloud {
            shell.cloud = Arc::new(cloud);
        }
        let startup = Startup::pending(take_app_lock(&data_dir(tmp.path())).unwrap());
        let handle = app.handle().clone();
        let booted = boot(
            data_dir(tmp.path()),
            LocalDir::from_path(tmp.path().join("Local")).unwrap(),
            fake_platform(),
            PERIOD,
            move |event| event.emit(&handle).unwrap(),
            |_| {},
            shell,
        );
        startup.finish(booted.await);
        app.manage(startup);
        Self { tmp, app, events }
    }

    fn startup(&self) -> State<'_, Startup> {
        self.app.state()
    }

    async fn state(&self) -> &AppState {
        self.startup().inner().services().await.unwrap()
    }

    fn take_events(&self) -> Vec<(&'static str, Value)> {
        std::mem::take(&mut *self.events.lock().unwrap())
    }

    /// Waits for `n` events, then a little more for one too many.
    async fn events(&self, n: usize) -> Vec<(&'static str, Value)> {
        let all = async {
            while self.events.lock().unwrap().len() < n {
                tokio::time::sleep(PERIOD).await;
            }
        };
        let _ = tokio::time::timeout(WAIT, all).await;
        tokio::time::sleep(PERIOD * 5).await;
        self.take_events()
    }

    /// One write, as a command makes it.
    async fn add(&self, label: &str) -> Result<(), AppError> {
        let input = RefCreate {
            list: RefList::NoteType,
            label: label.into(),
            color: RefColor::Ocre,
            semantic: None,
            code: None,
        };
        let ctx = self.state().await.ctx().await?;
        ReferenceService::new(ctx).create(&input).await?;
        Ok(())
    }

    async fn has(&self, label: &str) -> bool {
        let values = crate::commands::reference::ref_list(self.startup(), RefList::NoteType)
            .await
            .unwrap();
        values.iter().any(|value| value.label == label)
    }

    /// A backup of the database as it is now, outside the data directory.
    async fn backup(&self) -> PathBuf {
        let state = self.state().await;
        let ctx = state.ctx().await.unwrap();
        let backup = state.backup().snapshot_encrypted(Actor::app(), ctx.db());
        let path = self.tmp.path().join(FILE_NAME);
        std::fs::copy(backup.await.unwrap().path(), &path).unwrap();
        path
    }

    async fn pick(&self, path: &Path) -> String {
        let panel = FakePanel(Ok(Some(path.to_owned())));
        let picked = pick_file(self.state().await, &panel).await.unwrap();
        picked.unwrap().token
    }

    async fn prepare_token(&self, token: &str) -> Result<RestorePreview, AppError> {
        let source = parse(json!({ "kind": "picked", "token": token }));
        prepare(self.app.handle(), self.state().await, source).await
    }

    async fn prepared(&self, path: &Path) -> String {
        let token = self.pick(path).await;
        let preview = self.prepare_token(&token).await.unwrap();
        preview.prepared_id.to_string()
    }

    async fn commit(&self, id: &str) -> Result<(), AppError> {
        backup_restore_commit(self.startup(), id.to_owned()).await
    }

    /// Whether a plaintext copy is left in `tmp/`.
    fn has_plaintext(&self) -> bool {
        std::fs::read_dir(data_dir(self.tmp.path()).tmp_dir())
            .is_ok_and(|mut entries| entries.next().is_some())
    }

    /// « Before » is in the backup, « After » is not. Returns the id of the prepared copy, with no event waiting.
    async fn ready(&self) -> String {
        self.add("Before").await.unwrap();
        let path = self.backup().await;
        self.add("After").await.unwrap();
        let id = self.prepared(&path).await;
        self.events(2).await;
        id
    }
}

fn wildcard() -> (&'static str, Value) {
    (
        EntityChanged::NAME,
        json!({ "entity": "*", "ids": [], "source": "app" }),
    )
}

fn maintenance(active: bool) -> (&'static str, Value) {
    (MaintenanceChanged::NAME, json!({ "active": active }))
}

#[tokio::test]
async fn a_restore_tells_the_windows_and_the_commands_work_after_it() {
    let env = Env::new().await;
    let id = env.ready().await;
    let before = env.state().await.db().managed().generation();
    env.commit(&id).await.unwrap();
    // No other command came first to reopen the database.
    assert_eq!(
        maintenance_status(env.startup()).await,
        Ok(MaintenanceState { active: false })
    );
    assert!(env.has("Before").await);
    assert!(!env.has("After").await);
    assert_eq!(
        env.events(3).await,
        [maintenance(true), maintenance(false), wildcard()]
    );
    assert_eq!(
        env.state().await.db().managed().generation(),
        Generation(before.0 + 1)
    );
    assert!(!env.has_plaintext());

    // The feed and the writes go on, without a restart.
    env.add("Later").await.unwrap();
    assert!(env.has("Later").await);
    let events = env.events(1).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(events[0].1["entity"], "ref_value");
}

#[tokio::test]
async fn the_steps_of_a_prepare_are_told_in_order() {
    let env = Env::with_cloud(Some(FakeCloudDownload {
        steps: vec![None, Some(40)],
        outcome: Some(Ok(())),
    }))
    .await;
    let path = env.backup().await;
    let token = env.pick(&path).await;
    env.take_events();
    let preview = env.prepare_token(&token).await.unwrap();
    assert!(!preview.will_migrate);
    let events = env.take_events();
    assert!(
        events
            .iter()
            .all(|(name, _)| *name == BackupRestoreProgress::NAME)
    );
    assert_eq!(events[0].1, json!({ "phase": "download", "pct": null }));
    assert_eq!(events[1].1, json!({ "phase": "download", "pct": 40 }));
    let mut phases: Vec<&str> = events
        .iter()
        .map(|(_, payload)| payload["phase"].as_str().unwrap())
        .collect();
    phases.dedup();
    assert_eq!(phases, ["download", "decrypt", "check"]);
}

#[tokio::test]
async fn a_token_lasts_until_the_next_pick() {
    let env = Env::new().await;
    let path = env.backup().await;
    assert_eq!(
        env.prepare_token("unknown").await.unwrap_err(),
        AppError::NotFound
    );
    let first = env.pick(&path).await;
    // Twice: the wizard prepares again with the same source once it has the recovery key.
    let before = env.prepare_token(&first).await.unwrap().prepared_id;
    let after = env.prepare_token(&first).await.unwrap().prepared_id;
    assert_ne!(before, after);
    assert_eq!(
        env.commit(&before.to_string()).await,
        Err(AppError::conflict("backup.restore_expired"))
    );

    let second = env.pick(&path).await;
    assert_eq!(
        env.prepare_token(&first).await.unwrap_err(),
        AppError::NotFound
    );
    // A panel closed without a file changes nothing.
    let cancelled = pick_file(env.state().await, &FakePanel(Ok(None))).await;
    assert_eq!(cancelled, Ok(None));
    env.prepare_token(&second).await.unwrap();

    // Nothing is listed before the backup folder (#63).
    let listed = parse(json!({ "kind": "listed", "id": "x" }));
    let refused = prepare(env.app.handle(), env.state().await, listed).await;
    assert_eq!(refused.unwrap_err(), AppError::NotFound);
}

#[tokio::test]
async fn a_picked_file_is_a_token_and_a_name() {
    let env = Env::new().await;
    let path = env.tmp.path().join(FILE_NAME);
    let picked = pick_file(env.state().await, &FakePanel(Ok(Some(path)))).await;
    let picked = picked.unwrap().unwrap();
    assert_eq!(
        serde_json::to_value(&picked).unwrap(),
        json!({ "token": picked.token, "file_name": FILE_NAME })
    );
    assert_eq!(format!("{picked:?}"), "PickedBackup { .. }");

    let failed = pick_file(env.state().await, &FakePanel(Err(PanelFailed))).await;
    assert_eq!(failed, Err(AppError::Storage));
}

#[tokio::test]
async fn an_open_panel_refuses_the_other_steps() {
    /// Stays open until released.
    #[derive(Default)]
    struct HeldPanel {
        opened: Notify,
        close: Notify,
    }

    impl OpenPanel for HeldPanel {
        async fn choose(&self) -> Result<Option<PathBuf>, PanelFailed> {
            self.opened.notify_one();
            self.close.notified().await;
            Ok(None)
        }
    }

    let env = Env::new().await;
    let state = env.state().await;
    let held = HeldPanel::default();
    let others = async {
        held.opened.notified().await;
        let in_progress = AppError::conflict("backup.restore_in_progress");
        let second = pick_file(state, &FakePanel(Ok(None))).await;
        assert_eq!(second, Err(in_progress.clone()));
        assert_eq!(env.commit("x").await, Err(in_progress));
        held.close.notify_one();
    };
    let (first, ()) = tokio::join!(pick_file(state, &held), others);
    assert_eq!(first, Ok(None));
}

#[tokio::test]
async fn a_second_commit_is_refused_and_a_quit_waits_for_the_first() {
    let env = Env::new().await;
    let id = env.ready().await;
    let state = env.state().await;
    let hooks = OnQuitHooks::default();
    register_quit_hook(env.app.handle(), &hooks, state.restore());
    let hold = QuitHold::default();
    assert_eq!(hold.request(Vec::new()), Some(Step::RunHooks));

    // Holds the commit at its first step.
    let paused = state.change_feed().pause().await;
    let second = async {
        // The exports are out meanwhile.
        let exporter = env.app.state::<Arc<Exporter>>();
        let held = async {
            while exporter.hold().is_ok() {
                tokio::time::sleep(PERIOD).await;
            }
        };
        tokio::time::timeout(WAIT, held).await.unwrap();
        assert_eq!(
            env.commit(&id).await,
            Err(AppError::conflict("backup.restore_in_progress"))
        );

        let mut quit = std::pin::pin!(hooks.run(&hold));
        let early = tokio::time::timeout(A_WHILE, &mut quit).await;
        assert!(early.is_err(), "the quit did not wait");
        paused.resume();
        tokio::time::timeout(WAIT, quit).await.unwrap();
    };
    let (first, ()) = tokio::join!(env.commit(&id), second);
    assert_eq!(first, Ok(()));
    assert!(!env.has("After").await);
}

#[tokio::test]
async fn a_quit_deletes_a_prepared_copy() {
    let env = Env::new().await;
    let id = env.ready().await;
    assert!(env.has_plaintext());
    let hooks = OnQuitHooks::default();
    register_quit_hook(env.app.handle(), &hooks, env.state().await.restore());
    let hold = QuitHold::default();
    hold.request(Vec::new());
    hooks.run(&hold).await;
    assert!(!env.has_plaintext());
    assert_eq!(
        env.commit(&id).await,
        Err(AppError::conflict("backup.restore_expired"))
    );
}

/// A second ⌘Q: the process ends without the quit hooks.
#[tokio::test]
async fn an_exit_without_the_quit_hooks_deletes_a_prepared_copy() {
    let env = Env::new().await;
    // Nothing is managed yet.
    on_exit(env.app.handle());
    let id = env.ready().await;
    let restore = env.state().await.restore();
    register_quit_hook(env.app.handle(), &OnQuitHooks::default(), restore);
    on_exit(env.app.handle());
    assert!(!env.has_plaintext());
    assert_eq!(
        env.commit(&id).await,
        Err(AppError::conflict("backup.restore_expired"))
    );
}

/// The window that asked is gone: its future is dropped.
#[tokio::test]
async fn a_commit_goes_on_without_its_caller() {
    let env = Env::new().await;
    let id = env.ready().await;
    let state = env.state().await;
    let paused = state.change_feed().pause().await;
    let dropped = tokio::time::timeout(A_WHILE, env.commit(&id)).await;
    assert!(dropped.is_err());
    paused.resume();
    let done = state.restore().wait_for_commit();
    tokio::time::timeout(WAIT, done).await.unwrap();
    assert!(!env.has("After").await);
}

#[tokio::test]
async fn a_running_export_refuses_a_commit_that_can_be_tried_again() {
    let env = Env::new().await;
    let id = env.ready().await;
    // What an open panel or a running export holds.
    let export = env.app.state::<Arc<Exporter>>().hold().unwrap();
    assert_eq!(
        env.commit(&id).await,
        Err(AppError::conflict("export.in_progress"))
    );
    assert!(env.has("After").await);
    assert_eq!(env.events(0).await, [], "no maintenance");
    drop(export);
    env.commit(&id).await.unwrap();
    assert!(!env.has("After").await);
}

#[tokio::test]
async fn a_cancel_deletes_the_prepared_copy() {
    let env = Env::new().await;
    backup_restore_cancel(env.startup()).await.unwrap();
    let id = env.ready().await;
    backup_restore_cancel(env.startup()).await.unwrap();
    assert!(!env.has_plaintext());
    assert_eq!(
        env.commit(&id).await,
        Err(AppError::conflict("backup.restore_expired"))
    );
}

#[tokio::test]
async fn every_step_is_refused_during_maintenance() {
    let env = Env::new().await;
    let id = env.ready().await;
    let token = env.pick(&env.tmp.path().join(FILE_NAME)).await;
    let state = env.state().await;
    let guard = restore_guard(state.ctx().await.unwrap().db()).await;
    let refused = Some(AppError::Maintenance);
    let pick = pick_file(state, &FakePanel(Ok(None))).await;
    assert_eq!(pick.err(), refused);
    let text = parse(json!("x"));
    let import = backup_recovery_key_import(env.startup(), text).await;
    assert_eq!(import.err(), refused);
    // Before the prepare, which deletes the copy.
    assert_eq!(env.commit(&id).await.err(), refused);
    assert_eq!(env.prepare_token(&token).await.err(), refused);
    guard.finish().await.unwrap();
    env.prepare_token(&token).await.unwrap();
}

#[tokio::test]
async fn an_imported_key_is_active_only_when_there_is_none() {
    let env = Env::new().await;
    let import =
        async |text: &str| backup_recovery_key_import(env.startup(), parse(json!(text))).await;
    let key = |key: &BackupKey| key.recovery_key_display().expose().to_owned();
    assert_eq!(
        import("AGE-SECRET-KEY-1").await,
        Err(AppError::validation(
            "recovery_key",
            "backup.recovery_key_invalid"
        ))
    );
    for active in [true, false] {
        let text = key(&BackupKey::generate());
        let imported = import(&text).await.unwrap();
        assert_eq!(imported, RecoveryKeyImport { active });
        assert_eq!(
            serde_json::to_value(imported).unwrap(),
            json!({ "active": active })
        );
    }
    let typed: TypedKey = parse(json!("secret"));
    assert!(!format!("{typed:?}").contains("secret"));
}

/// The logs of this thread; `harvey-core`'s `restore_leaks` covers the other threads.
#[tokio::test]
async fn no_path_no_name_and_no_key_in_logs_or_errors() {
    let logs = CapturedLogs::start();
    let env = Env::new().await;
    let id = env.ready().await;
    env.commit(&id).await.unwrap();

    let key = BackupKey::generate().recovery_key_display();
    let typed = parse(json!(key.expose()));
    let import = backup_recovery_key_import(env.startup(), typed);
    import.await.unwrap();
    let mut errors = Vec::new();
    let wrong = parse(json!(key.expose().replace("KEY-1", "KEY-2")));
    let import = backup_recovery_key_import(env.startup(), wrong).await;
    errors.push(import.unwrap_err());
    let failed = pick_file(env.state().await, &FakePanel(Err(PanelFailed))).await;
    errors.push(failed.unwrap_err());
    let path = env.tmp.path().join(FILE_NAME);
    std::fs::write(&path, "damaged").unwrap();
    let token = env.pick(&path).await;
    errors.push(env.prepare_token(&token).await.unwrap_err());
    std::fs::remove_file(&path).unwrap();
    errors.push(env.prepare_token(&token).await.unwrap_err());

    let logs = logs.finish();
    for line in ["restore done", "restore not prepared", "open panel failed"] {
        assert!(logs.contains(line), "{line} not in {logs}");
    }
    let errors = format!("{errors:?} {}", serde_json::to_string(&errors).unwrap());
    let group = key.expose().lines().nth(1).unwrap().split(' ').next();
    let root = env.tmp.path().file_name().unwrap().to_str();
    for secret in [
        "Dupont",
        "harvey-backup",
        "AGE-SECRET",
        group.unwrap(),
        root.unwrap(),
        "harvey.sqlite",
        &token,
    ] {
        assert!(!logs.contains(secret), "{secret} in {logs}");
        assert!(!errors.contains(secret), "{secret} in {errors}");
    }
}
