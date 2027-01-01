//! The restore commands over a booted app: real database, real backups, a scripted panel and iCloud.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use harvey_core::backup::restore::{FakeCloudDownload, RestoreHook};
use harvey_core::backup::{BackupKey, BackupOutcome};
use harvey_core::migrate::testing::migrated_to;
use harvey_core::reference::{RefColor, RefCreate, RefList, ReferenceService};
use harvey_core::{Clock, FakeClock, SystemClock};
use harvey_db::{DataDir, Generation, LATEST_SCHEMA_VERSION, LocalDir, MIGRATIONS};
use jiff::SignedDuration;
use serde_json::{Value, json};
use tauri::test::{MockRuntime, mock_app};
use tauri::{App, Listener, Manager};
use tempfile::TempDir;
use tokio::sync::Notify;

use super::*;
use crate::backup_schedule::BackupSchedule;
use crate::commands::backup_folder::{backup_list, backup_now};
use crate::commands::settings_window::maintenance_status;
use crate::e2e_counter::E2eCounter;
use crate::events::{BackupRestored, EntityChanged, MaintenanceChanged, MaintenanceState};
use crate::export::Exporter;
use crate::on_quit::{BUDGET, OnQuitHooks};
use crate::quit::{QuitHold, Step};
use crate::restore::{RestoreShell, on_exit, on_settings_closed, register_quit_hook};
use crate::startup::testing::{copies, data_dir, fake_platform, manage_shell, outcomes};
use crate::startup::{Platform, boot, take_app_lock};
use crate::test_logs::CapturedLogs;
use crate::test_support::{open_window, parse, restore_guard, sql};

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
    /// Of the backups to the folder.
    outcomes: Arc<Mutex<Vec<BackupOutcome>>>,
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
        Self::with(cloud, Arc::new(SystemClock)).await
    }

    async fn with(cloud: Option<FakeCloudDownload>, clock: Arc<dyn Clock>) -> Self {
        Self::over(tempfile::tempdir().unwrap(), cloud, clock).await
    }

    /// With the test counter of the e2e build.
    async fn with_counter() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        // With the `e2e` feature (`--all-features`), the registry of the app already has it.
        let mut hooks: Vec<Arc<dyn RestoreHook>> = Vec::new();
        if !cfg!(feature = "e2e") {
            hooks.push(Arc::new(E2eCounter));
        }
        Self::build(tmp, None, Arc::new(SystemClock), hooks).await
    }

    /// Boots on what is already in `tmp`.
    async fn over(tmp: TempDir, cloud: Option<FakeCloudDownload>, clock: Arc<dyn Clock>) -> Self {
        Self::build(tmp, cloud, clock, Vec::new()).await
    }

    async fn build(
        tmp: TempDir,
        cloud: Option<FakeCloudDownload>,
        clock: Arc<dyn Clock>,
        hooks: Vec<Arc<dyn RestoreHook>>,
    ) -> Self {
        let app = mock_app();
        tauri_specta::Builder::<MockRuntime>::new()
            .events(tauri_specta::collect_events![
                EntityChanged,
                MaintenanceChanged,
                BackupRestored,
                BackupRestoreProgress
            ])
            .mount_events(&app);
        let events = Events::default();
        for name in [
            EntityChanged::NAME,
            MaintenanceChanged::NAME,
            BackupRestored::NAME,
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
        for hook in hooks {
            shell.registry.register_hook(hook);
        }
        if let Some(cloud) = cloud {
            shell.cloud = Arc::new(cloud);
        }
        let startup = Startup::pending(take_app_lock(&data_dir(tmp.path())).unwrap());
        let handle = app.handle().clone();
        let (outcomes, on_backup) = outcomes();
        let platform = Platform {
            clock,
            ..fake_platform()
        };
        let booted = boot(
            data_dir(tmp.path()),
            LocalDir::from_path(tmp.path().join("Local")).unwrap(),
            platform,
            PERIOD,
            move |event| event.emit(&handle).unwrap(),
            on_backup,
            shell,
        );
        startup.finish(booted.await);
        app.manage(startup);
        Self {
            tmp,
            app,
            events,
            outcomes,
        }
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

    /// A backup folder, chosen and empty.
    async fn choose_folder(&self) -> PathBuf {
        let folder = self.tmp.path().join("backups");
        std::fs::create_dir(&folder).unwrap();
        let runner = self.state().await.backup_runner();
        runner.choose_folder(Actor::app(), &folder).await.unwrap();
        folder
    }

    /// The id of the newest backup of the folder.
    async fn listed(&self) -> String {
        backup_list(self.startup()).await.unwrap().remove(0).id
    }

    async fn prepare_listed(&self, id: &str) -> Result<RestorePreview, AppError> {
        let source = parse(json!({ "kind": "listed", "id": id }));
        prepare(self.app.handle(), self.state().await, source).await
    }

    fn outcomes(&self) -> Vec<BackupOutcome> {
        self.outcomes.lock().unwrap().clone()
    }

    /// The hooks of the real app, during a quit.
    async fn quit(&self) -> (OnQuitHooks, QuitHold) {
        let state = self.state().await;
        let hooks = OnQuitHooks::default();
        crate::register_quit_hooks(&hooks, state, &BackupSchedule::new(state));
        let hold = QuitHold::default();
        assert_eq!(hold.request(Vec::new()), Some(Step::RunHooks));
        (hooks, hold)
    }

    /// Returns once a commit is running: it keeps the exports out.
    async fn commit_started(&self) {
        let exporter = self.app.state::<Arc<Exporter>>();
        let held = async {
            while exporter.hold().is_ok() {
                tokio::time::sleep(PERIOD).await;
            }
        };
        tokio::time::timeout(WAIT, held).await.unwrap();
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
    (
        MaintenanceChanged::NAME,
        json!({ "active": active, "restart_required": false }),
    )
}

fn restored() -> (&'static str, Value) {
    (BackupRestored::NAME, Value::Null)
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
        Ok(MaintenanceState {
            active: false,
            restart_required: false
        })
    );
    assert!(env.has("Before").await);
    assert!(!env.has("After").await);
    assert_eq!(
        env.events(4).await,
        [
            maintenance(true),
            restored(),
            maintenance(false),
            wildcard()
        ]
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

/// A backup from before the reference lists: they are seeded without a restart.
#[tokio::test]
async fn the_lists_that_an_older_backup_does_not_have_are_seeded() {
    let env = Env::new().await;
    let old = DataDir::from_path(env.tmp.path().join("Old")).unwrap();
    let db = migrated_to(old, 1, MIGRATIONS).await.unwrap();
    let backup = env.state().await.backup();
    let backup = backup.snapshot_encrypted(Actor::app(), &db).await.unwrap();
    db.close().await;
    let path = env.tmp.path().join(FILE_NAME);
    std::fs::copy(backup.path(), &path).unwrap();

    let id = env.prepared(&path).await;
    env.commit(&id).await.unwrap();
    let seeded = async {
        for &list in RefList::ALL {
            while crate::commands::reference::ref_list(env.startup(), list)
                .await
                .unwrap()
                .is_empty()
            {
                tokio::time::sleep(PERIOD).await;
            }
        }
    };
    tokio::time::timeout(WAIT, seeded).await.unwrap();
}

/// The way back after an update: neither the folder of the local copies nor the older schema is refused.
#[tokio::test]
async fn the_copy_made_before_a_migration_can_be_picked_and_restored() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = data_dir(tmp.path());
    let older = LATEST_SCHEMA_VERSION - 1;
    let db = migrated_to(dir.clone(), older, MIGRATIONS).await.unwrap();
    db.close().await;
    let env = Env::over(tmp, None, Arc::new(SystemClock)).await;
    env.add("After").await.unwrap();

    let copy = copies(&dir, "pre-migration-").remove(0);
    let token = env.pick(&copy).await;
    let preview = env.prepare_token(&token).await.unwrap();
    assert_eq!(
        (preview.schema_version, preview.will_migrate),
        (older, true)
    );
    env.commit(&preview.prepared_id.to_string()).await.unwrap();
    assert!(!env.has("After").await);
    assert!(copy.exists());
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

/// The counter ends at max(current, restored), and its row does not disturb the settings.
#[tokio::test]
async fn a_restore_never_takes_the_test_counter_back() {
    const SET: &str = "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
         SELECT 'e2e.counter', '3', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', id, id FROM user";
    let env = Env::with_counter().await;
    let state = env.state().await;
    sql(env.tmp.path(), SET).await;
    let path = env.backup().await;

    // The current one is higher than the restored one, then the mark of that first restore is higher than both.
    for (current, expected) in [
        (
            "UPDATE settings SET value_json = '7' WHERE key = 'e2e.counter'",
            "7",
        ),
        (
            "UPDATE settings SET value_json = '1' WHERE key = 'e2e.counter'",
            "7",
        ),
    ] {
        sql(env.tmp.path(), current).await;
        let id = env.prepared(&path).await;
        env.commit(&id).await.unwrap();

        let ctx = state.ctx().await.unwrap();
        let value: String = ctx
            .read(|c| {
                Box::pin(async move {
                    let query = "SELECT value_json FROM settings WHERE key = 'e2e.counter'";
                    Ok(sqlx::query_scalar(query).fetch_one(c).await?)
                })
            })
            .await
            .unwrap();
        assert_eq!(value, expected);
    }

    // The settings registry does not know the key.
    let ctx = state.ctx().await.unwrap();
    let all = state.settings().get_exposed(&ctx, None).await.unwrap();
    assert!(!all.contains_key("e2e.counter"));
    let key = "backup.retention.daily_days";
    state
        .settings()
        .update(&ctx, key, json!(365))
        .await
        .unwrap();
    let keys = [key.to_owned()];
    let values = state.settings().get_exposed(&ctx, Some(&keys)).await;
    assert_eq!(values.unwrap()[key], json!(365));
}

#[tokio::test]
async fn a_restore_keeps_the_retention_settings() {
    let env = Env::new().await;
    let id = env.ready().await;
    let state = env.state().await;
    let ctx = state.ctx().await.unwrap();
    let key = "backup.retention.daily_days";
    let changed = state.settings().update(&ctx, key, json!(365));
    changed.await.unwrap();

    env.commit(&id).await.unwrap();
    let ctx = state.ctx().await.unwrap();
    let keys = [key.to_owned()];
    let values = state.settings().get_exposed(&ctx, Some(&keys)).await;
    assert_eq!(values.unwrap()[key], json!(365));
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
}

#[tokio::test]
async fn a_backup_of_the_list_is_restored() {
    let env = Env::new().await;
    env.choose_folder().await;
    env.add("Before").await.unwrap();
    assert_eq!(backup_now(env.startup()).await, Ok(BackupOutcome::Ok));
    env.add("After").await.unwrap();
    let id = env.listed().await;
    let preview = env.prepare_listed(&id).await.unwrap();
    env.commit(&preview.prepared_id.to_string()).await.unwrap();
    assert!(env.has("Before").await);
    assert!(!env.has("After").await);
    // The list and the backups work after it.
    assert_eq!(env.listed().await, id);
    assert_eq!(backup_now(env.startup()).await, Ok(BackupOutcome::Ok));
}

#[tokio::test]
async fn a_listed_backup_that_is_gone_or_out_of_reach() {
    let env = Env::new().await;
    let gone = "Harvey-20261201-120000.harvey-backup";
    // No folder, then none of that name.
    assert_eq!(env.prepare_listed(gone).await, Err(AppError::NotFound));
    let folder = env.choose_folder().await;
    for id in [gone, "x", "../backups"] {
        assert_eq!(env.prepare_listed(id).await, Err(AppError::NotFound));
    }
    std::fs::remove_dir(folder).unwrap();
    assert_eq!(
        env.prepare_listed(gone).await,
        Err(AppError::validation("folder", "backup.folder_unreachable"))
    );
}

#[tokio::test]
async fn an_evicted_backup_of_the_list_is_downloaded() {
    let env = Env::with_cloud(Some(FakeCloudDownload {
        steps: vec![None],
        outcome: Some(Ok(())),
    }))
    .await;
    env.choose_folder().await;
    backup_now(env.startup()).await.unwrap();
    env.take_events();
    env.prepare_listed(&env.listed().await).await.unwrap();
    assert_eq!(
        env.take_events()[0].1,
        json!({ "phase": "download", "pct": null })
    );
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
        // Nor a panel of the backup key or folder.
        let other = state.panel_slot().take().err();
        assert_eq!(other, Some(AppError::conflict("backup.save_panel_open")));
        held.close.notify_one();
    };
    let (first, ()) = tokio::join!(pick_file(state, &held), others);
    assert_eq!(first, Ok(None));

    // The other way round, and everything is free again.
    let open = state.panel_slot().take().unwrap();
    let refused = pick_file(state, &FakePanel(Ok(None))).await;
    let in_progress = AppError::conflict("backup.restore_in_progress");
    assert_eq!(refused, Err(in_progress));
    drop(open);
    assert_eq!(pick_file(state, &FakePanel(Ok(None))).await, Ok(None));
}

#[tokio::test]
async fn a_second_commit_is_refused_and_a_quit_waits_for_the_first() {
    let env = Env::new().await;
    let id = env.ready().await;
    let state = env.state().await;
    let hooks = OnQuitHooks::default();
    register_quit_hook(&hooks, state.restore());
    let hold = QuitHold::default();
    assert_eq!(hold.request(Vec::new()), Some(Step::RunHooks));

    // Holds the commit at its first step.
    let paused = state.change_feed().pause().await;
    let second = async {
        env.commit_started().await;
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
    register_quit_hook(&hooks, env.state().await.restore());
    let hold = QuitHold::default();
    hold.request(Vec::new());
    let token = env.pick(&env.tmp.path().join(FILE_NAME)).await;
    hooks.run(&hold).await;
    assert!(!env.has_plaintext());
    assert_eq!(
        env.commit(&id).await,
        Err(AppError::conflict("backup.restore_expired"))
    );
    // The windows still answer while the other hooks run.
    let refused = AppError::conflict("backup.restore_in_progress");
    assert_eq!(env.prepare_token(&token).await.err(), Some(refused));
    assert!(!env.has_plaintext());
}

#[tokio::test]
async fn a_quit_during_a_commit_backs_up_the_restored_database() {
    let env = Env::new().await;
    let folder = env.choose_folder().await;
    let id = env.ready().await;
    let (hooks, hold) = env.quit().await;
    // Holds the commit at its first step.
    let paused = env.state().await.change_feed().pause().await;
    let quit = async {
        env.commit_started().await;
        let mut quit = std::pin::pin!(hooks.run(&hold));
        assert!(tokio::time::timeout(A_WHILE, &mut quit).await.is_err());
        assert!(backup_list(env.startup()).await.unwrap().is_empty());
        paused.resume();
        tokio::time::timeout(WAIT, quit).await.unwrap();
    };
    let (committed, ()) = tokio::join!(env.commit(&id), quit);
    assert_eq!(committed, Ok(()));
    assert_eq!(env.outcomes(), [BackupOutcome::Ok]);
    assert!(!env.has_plaintext());

    // What it saved is the restored content.
    let saved = folder.join(env.listed().await);
    let key = env.state().await.backup().ensure_key(Actor::app()).await;
    let key = key.unwrap().recovery_key_display();
    // After a quit, this app restores nothing more.
    let next = Env::new().await;
    let import = backup_recovery_key_import(next.startup(), parse(json!(key.expose())));
    import.await.unwrap();
    let id = next.prepared(&saved).await;
    next.commit(&id).await.unwrap();
    assert!(next.has("Before").await);
    assert!(!next.has("After").await);
}

/// The commit takes all the time of the hooks: no backup starts beside it.
#[tokio::test]
async fn a_quit_during_a_commit_that_does_not_end_makes_no_backup() {
    let env = Env::new().await;
    env.choose_folder().await;
    let id = env.ready().await;
    let (hooks, hold) = env.quit().await;
    let paused = env.state().await.change_feed().pause().await;
    let quit = async {
        env.commit_started().await;
        tokio::time::pause();
        let started = tokio::time::Instant::now();
        hooks.run(&hold).await;
        assert!(started.elapsed() >= BUDGET);
        tokio::time::resume();
        assert_eq!(env.outcomes(), []);
        paused.resume();
    };
    let (committed, ()) = tokio::join!(env.commit(&id), quit);
    assert_eq!(committed, Ok(()));
}

#[tokio::test]
async fn a_quit_deletes_a_prepared_copy_then_backs_up() {
    let env = Env::new().await;
    env.choose_folder().await;
    env.ready().await;
    let (hooks, hold) = env.quit().await;
    hooks.run(&hold).await;
    assert!(!env.has_plaintext());
    assert_eq!(env.outcomes(), [BackupOutcome::Ok]);
}

/// A second ⌘Q: the process ends without the quit hooks.
#[tokio::test]
async fn an_exit_without_the_quit_hooks_deletes_a_prepared_copy() {
    let env = Env::new().await;
    let id = env.ready().await;
    on_exit(env.app.handle());
    assert!(!env.has_plaintext());
    assert_eq!(
        env.commit(&id).await,
        Err(AppError::conflict("backup.restore_expired"))
    );
}

/// The context of a check before the restore is closed by it.
#[tokio::test]
async fn the_schedule_goes_on_after_a_restore() {
    let clock = FakeClock::at_local("2026-12-01T12:00:00");
    let env = Env::with(None, Arc::new(clock.clone())).await;
    env.choose_folder().await;
    let settings = env.state().await.settings();
    let ctx = env.state().await.ctx().await.unwrap();
    // Longer than the default, 4 h.
    let hours = settings.update(&ctx, "backup.interval_hours", json!(6));
    hours.await.unwrap();
    let schedule = BackupSchedule::new(env.state().await);
    let check = async |after| {
        clock.advance(after);
        schedule.check().await
    };
    let hours = SignedDuration::from_hours;
    let launch = check(SignedDuration::from_secs(30)).await;
    assert_eq!(launch, Ok(Some(BackupOutcome::Ok)));

    let id = env.ready().await;
    env.commit(&id).await.unwrap();
    assert_eq!(check(hours(5)).await, Ok(None));
    assert_eq!(check(hours(1)).await, Ok(Some(BackupOutcome::Ok)));
    let skipped = Ok(Some(BackupOutcome::SkippedNoChange));
    assert_eq!(check(hours(6)).await, skipped);

    // During a maintenance, nothing is attempted.
    let guard = restore_guard(env.state().await.ctx().await.unwrap().db()).await;
    assert_eq!(check(hours(6)).await, Err(AppError::Maintenance));
    guard.finish().await.unwrap();
    assert_eq!(
        check(SignedDuration::ZERO).await,
        Ok(Some(BackupOutcome::Ok))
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

// ---- What the windows hear of a commit that fails, or that cannot end (#66) ----

impl Env {
    /// The safety copy cannot be written: the commit fails under the lock.
    fn block_the_safety_copy(&self) {
        let snapshots = data_dir(self.tmp.path()).snapshots_dir();
        let _ = std::fs::remove_dir_all(&snapshots);
        std::fs::write(&snapshots, "").unwrap();
    }

    async fn until_no_plaintext(&self) {
        let gone = async {
            while self.has_plaintext() {
                tokio::time::sleep(PERIOD).await;
            }
        };
        tokio::time::timeout(WAIT, gone).await.unwrap();
    }
}

fn safety_copy_failed() -> AppError {
    AppError::validation("backup", "backup.safety_copy_failed")
}

#[tokio::test]
async fn a_failed_commit_says_nothing_of_a_restore() {
    let env = Env::new().await;
    let id = env.ready().await;
    env.block_the_safety_copy();
    assert_eq!(env.commit(&id).await, Err(safety_copy_failed()));
    assert_eq!(
        env.events(3).await,
        [maintenance(true), maintenance(false), wildcard()]
    );
    assert!(env.has("After").await);
}

#[tokio::test]
async fn a_maintenance_that_cannot_end_asks_for_a_restart() {
    for fails in [false, true] {
        let env = Env::new().await;
        // In the backup too, so that it is still there after the copy.
        sql(
            env.tmp.path(),
            "CREATE TRIGGER stuck BEFORE UPDATE ON maintenance WHEN NEW.state = 'idle' \
             BEGIN SELECT RAISE(ABORT, 'stuck'); END",
        )
        .await;
        let id = env.ready().await;
        let want = if fails {
            env.block_the_safety_copy();
            Err(safety_copy_failed())
        } else {
            Ok(())
        };
        assert_eq!(env.commit(&id).await, want);
        let events: Vec<_> = env.events(2).await;
        let of_the_windows: Vec<_> = events
            .into_iter()
            .filter(|(name, _)| *name != EntityChanged::NAME)
            .collect();
        let restart = json!({ "active": true, "restart_required": true });
        assert_eq!(
            of_the_windows,
            [maintenance(true), (MaintenanceChanged::NAME, restart)],
            "{fails}"
        );
        for _ in 0..2 {
            assert_eq!(
                maintenance_status(env.startup()).await,
                Ok(MaintenanceState {
                    active: true,
                    restart_required: true
                })
            );
        }
    }
}

// ---- The settings window closes (decision 21 of #66) ----

#[tokio::test]
async fn closing_the_settings_window_deletes_the_prepared_copy() {
    let env = Env::new().await;
    on_settings_closed(env.app.handle());
    let id = env.ready().await;
    assert!(env.has_plaintext());
    on_settings_closed(env.app.handle());
    env.until_no_plaintext().await;
    assert_eq!(
        env.commit(&id).await,
        Err(AppError::conflict("backup.restore_expired"))
    );
}

#[tokio::test]
async fn closing_the_settings_window_stops_a_running_prepare() {
    // A download that does not end.
    let env = Env::with_cloud(Some(FakeCloudDownload {
        steps: vec![None],
        outcome: None,
    }))
    .await;
    let path = env.backup().await;
    let token = env.pick(&path).await;
    let close = async {
        while env.events.lock().unwrap().is_empty() {
            tokio::time::sleep(PERIOD).await;
        }
        on_settings_closed(env.app.handle());
    };
    let both = async { tokio::join!(env.prepare_token(&token), close) };
    let (prepared, ()) = tokio::time::timeout(WAIT, both).await.unwrap();
    assert_eq!(
        prepared.unwrap_err(),
        AppError::conflict("backup.restore_cancelled")
    );
    env.until_no_plaintext().await;
}

#[tokio::test]
async fn closing_the_settings_window_lets_a_commit_end() {
    let env = Env::new().await;
    let id = env.ready().await;
    let paused = env.state().await.change_feed().pause().await;
    let close = async {
        env.commit_started().await;
        on_settings_closed(env.app.handle());
        tokio::time::sleep(A_WHILE).await;
        paused.resume();
    };
    let (committed, ()) = tokio::join!(env.commit(&id), close);
    assert_eq!(committed, Ok(()));
    assert!(!env.has("After").await);
}

#[tokio::test]
async fn a_copy_prepared_for_a_closed_window_is_not_kept() {
    let env = Env::new().await;
    let id = env.ready().await;
    let state = env.state().await;
    assert_eq!(
        keep_if_open(env.app.handle(), state).await,
        Err(AppError::conflict("backup.restore_cancelled"))
    );
    assert!(!env.has_plaintext());
    assert_eq!(
        env.commit(&id).await,
        Err(AppError::conflict("backup.restore_expired"))
    );

    let _window = open_window(&env.app, SETTINGS_WINDOW);
    env.prepared(&env.backup().await).await;
    assert_eq!(keep_if_open(env.app.handle(), state).await, Ok(()));
    assert!(env.has_plaintext());
}
