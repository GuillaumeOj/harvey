//! `BackupRunner` (#63) on temp folders: when an attempt runs, what it writes, what it leaves in the log, and what the
//! screens read. The scheduler's own rules are tested next to it.

mod backup_common;

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use std::{fmt, fs};

use backup_common::{APP, Fixture, Logs, Platform, Step, T0, heard};
use harvey_backup::{CoordinationError, DownloadState, FolderKind};
use harvey_core::backup::restore::BackupLocator;
use harvey_core::backup::{
    BackupAlert, BackupAttempt, BackupDownload, BackupEvent, BackupFailure, BackupFile,
    BackupFolderKind, BackupFolderLocation, BackupFolderState, BackupKey, BackupOutcome,
    BackupRunner, BackupStatus, FakeKeyStore, KeyId, KeyStore, KeyStoreError, LiveDbIntegrity,
};
use harvey_core::contacts::ContactService;
use harvey_core::dashboard::{BackupSection, DashboardBackupAlert};
use harvey_core::matters::MatterService;
use harvey_core::onboarding::BackupSetup;
use harvey_core::reference::ReferenceService;
use harvey_core::settings::{BACKUP_FOLDER, BACKUP_INTERVAL_HOURS, BackupFolder};
use harvey_core::{Actor, Clock, CoreError, Ctx, Id, UtcInstant};
use harvey_db::{LATEST_SCHEMA_VERSION, LocalDir};
use jiff::SignedDuration;
use serde_json::{Value, json};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};

const OK: BackupOutcome = BackupOutcome::Ok;
const SKIPPED: BackupOutcome = BackupOutcome::SkippedNoChange;
const IN_PROGRESS: CoreError = CoreError::Conflict {
    key: "backup.in_progress",
};

const ICLOUD: BackupFolderLocation = BackupFolderLocation::ICloud;
const OTHER: BackupFolderLocation = BackupFolderLocation::Other;

const fn failed(key: BackupFailure) -> BackupOutcome {
    BackupOutcome::Failed { key }
}

const fn refused(key: &'static str) -> CoreError {
    CoreError::Validation {
        field: "folder",
        key,
    }
}

/// An attempt that waits in the middle of its write, until this is dropped.
struct Held {
    task: tokio::task::JoinHandle<Result<BackupOutcome, CoreError>>,
    open: Sender<()>,
}

struct App {
    fx: Fixture,
    ctx: Ctx,
    platform: Arc<Platform>,
    runner: BackupRunner,
    events: Arc<Mutex<Vec<BackupOutcome>>>,
    folder: PathBuf,
}

impl App {
    /// Started, with no folder.
    async fn new() -> Self {
        Self::over(Fixture::new()).await
    }

    async fn over(fx: Fixture) -> Self {
        let db = fx.migrated(LATEST_SCHEMA_VERSION).await;
        let ctx = Ctx::new(Arc::new(db), Arc::new(fx.clock.clone()), APP);
        let platform = Arc::new(Platform::default());
        let events = Arc::new(Mutex::new(Vec::new()));
        let runner = fx.runner(Arc::clone(&platform) as _, {
            let events = Arc::clone(&events);
            move |outcome| events.lock().unwrap().push(outcome)
        });
        Self {
            folder: fx.folder("backups"),
            fx,
            ctx,
            platform,
            runner,
            events,
        }
    }

    async fn with_folder() -> Self {
        let app = Self::new().await;
        app.choose(&app.folder).await.unwrap();
        app
    }

    async fn choose(&self, folder: &Path) -> Result<bool, CoreError> {
        self.runner.choose_folder(APP, folder).await
    }

    async fn setting(&self) -> Option<BackupFolder> {
        let settings = &self.fx.settings;
        settings.get(&self.ctx, BACKUP_FOLDER).await.unwrap()
    }

    async fn now(&self) -> BackupOutcome {
        self.runner.back_up_now(&self.ctx).await.unwrap()
    }

    async fn quit(&self) -> BackupOutcome {
        let outcome = self.runner.back_up_on_quit(&self.ctx).await.unwrap();
        outcome.expect("a folder is set")
    }

    async fn tick(&self, after: SignedDuration) -> Option<BackupOutcome> {
        self.fx.clock.advance(after);
        self.runner.run_due(&self.ctx).await.unwrap()
    }

    async fn status(&self) -> BackupStatus {
        self.runner.status(&self.ctx).await.unwrap()
    }

    async fn list(&self) -> Vec<BackupFile> {
        self.runner.list(APP).await.unwrap()
    }

    /// One more row in `change_log`.
    async fn change(&self) {
        let hours = self
            .fx
            .settings
            .get(&self.ctx, BACKUP_INTERVAL_HOURS)
            .await
            .unwrap();
        let next = json!(if hours == 4 { 5 } else { 4 });
        self.fx
            .settings
            .update(&self.ctx, "backup.interval_hours", next)
            .await
            .unwrap();
    }

    async fn sql(&self, sql: &'static str) {
        let options = SqliteConnectOptions::new().filename(self.fx.dir.database());
        let mut conn = options.connect().await.unwrap();
        sqlx::query(sql).execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    }

    fn files(&self) -> Vec<PathBuf> {
        files(&self.folder)
    }

    /// `backup-log.json`, its entries.
    fn log(&self) -> Vec<Value> {
        let json = fs::read(self.fx.dir.backup_log()).unwrap_or(b"{\"entries\":[]}".into());
        let log: Value = serde_json::from_slice(&json).unwrap();
        log["entries"].as_array().unwrap().clone()
    }

    /// A manual backup that has started to write.
    async fn held(&self) -> Held {
        let (is_entered, open) = self.platform.fake.hold_next_write();
        let (runner, ctx) = (self.runner.clone(), self.ctx.clone());
        let task = tokio::spawn(async move { runner.back_up_now(&ctx).await });
        heard(is_entered).await;
        Held { task, open }
    }
}

fn files(folder: &Path) -> Vec<PathBuf> {
    let entries = fs::read_dir(folder).unwrap();
    let mut files: Vec<_> = entries.map(|entry| entry.unwrap().path()).collect();
    files.sort();
    files
}

fn hours(hours: i64) -> SignedDuration {
    SignedDuration::from_hours(hours)
}

fn plus(at: UtcInstant, duration: SignedDuration) -> UtcInstant {
    at.checked_add(duration).unwrap()
}

// ---- One attempt ----

#[tokio::test]
async fn a_backup_is_written_logged_announced_and_opens_again() {
    let app = App::with_folder().await;
    app.change().await;
    assert_eq!(app.now().await, OK);
    let [file] = &app.files()[..] else {
        panic!("one file")
    };
    // T0 in Paris.
    assert!(file.ends_with("Harvey-20260528-222640.harvey-backup"));
    let input = fs::File::open(file).unwrap();
    let opened = app.fx.svc.open_backup(APP, input, None).await.unwrap();
    assert!(opened.manifest().last_change_log_id.is_some());
    assert_eq!(*app.events.lock().unwrap(), [OK]);
    let [entry] = &app.log()[..] else {
        panic!("one entry")
    };
    assert_eq!(entry["trigger"], "manual");
    assert_eq!(entry["outcome"], "ok");
    assert_eq!(entry["generation"], 0);
    assert_eq!(entry["live_db"], "ok");
    assert_eq!(
        entry["last_change_log_id"],
        json!(opened.manifest().last_change_log_id)
    );
    assert_eq!(entry["file"]["size"], fs::metadata(file).unwrap().len());
    assert_eq!(entry["file"]["verified"], true);
    drop(opened);
    assert_eq!(app.fx.temp_files(), 0);
}

#[tokio::test]
async fn an_unchanged_database_is_skipped_except_on_demand() {
    let app = App::with_folder().await;
    assert_eq!(app.quit().await, OK);
    assert_eq!(app.quit().await, SKIPPED);
    assert_eq!(app.tick(hours(4)).await, Some(SKIPPED));
    assert_eq!(app.files().len(), 1);
    assert_eq!(app.now().await, OK);
    assert_eq!(app.files().len(), 2);
    app.change().await;
    app.fx.clock.advance(hours(1));
    assert_eq!(app.quit().await, OK);
    assert_eq!(app.quit().await, SKIPPED);
    assert_eq!(
        *app.events.lock().unwrap(),
        [OK, SKIPPED, SKIPPED, OK, OK, SKIPPED]
    );
    let triggers: Vec<_> = app.log().iter().map(|e| e["trigger"].clone()).collect();
    assert_eq!(
        triggers,
        ["quit", "quit", "interval", "manual", "quit", "quit"]
    );
}

/// A new matter.
async fn matter(ctx: &Ctx) -> Id {
    let refs = ReferenceService::new(ctx.clone());
    refs.seed_defaults_if_empty().await.unwrap();
    let client = json!({ "new_person": { "last_name": "Dupont" }, "stage": "client" });
    let client = serde_json::from_value(client).unwrap();
    let client = ContactService::new(ctx.clone()).client_create(client).await;
    let input = json!({ "client_id": client.unwrap().id, "title": "Divorce" });
    let input = serde_json::from_value(input).unwrap();
    let matter = MatterService::new(ctx.clone()).create(input).await;
    matter.unwrap().id
}

#[tokio::test]
async fn an_opening_is_no_change_and_a_pin_is_one() {
    let app = App::with_folder().await;
    let id = matter(&app.ctx).await;
    let matters = MatterService::new(app.ctx.clone());
    let last_id = async || {
        let read = app.ctx.read(|c| {
            Box::pin(async move {
                let sql = "SELECT max(id) FROM change_log";
                Ok(sqlx::query_scalar::<_, i64>(sql).fetch_one(c).await?)
            })
        });
        read.await.unwrap()
    };
    assert_eq!(app.quit().await, OK);
    // What the versions before the recent matters wrote, and such an entry still counts as unchanged.
    assert_eq!(app.log()[0]["last_change_log_id"], json!(last_id().await));
    assert_eq!(
        app.local_record()["last_change_log_id"],
        json!(last_id().await)
    );
    assert_eq!(app.quit().await, SKIPPED);

    let before = last_id().await;
    matters.get(id, true).await.unwrap();
    assert!(last_id().await > before);
    assert_eq!(app.tick(hours(4)).await, Some(SKIPPED));
    assert_eq!((app.files().len(), app.copies().len()), (1, 1));

    matters.pin(id).await.unwrap();
    assert_eq!(app.tick(hours(4)).await, Some(OK));
    assert_eq!((app.files().len(), app.copies().len()), (2, 2));

    // The snapshot and the live database agree when the last row is an opening.
    matters.get(id, true).await.unwrap();
    assert_eq!(app.now().await, OK);
    assert_eq!(app.quit().await, SKIPPED);
    assert_eq!((app.files().len(), app.copies().len()), (3, 2));
}

#[tokio::test]
async fn a_restore_is_a_change_even_with_the_same_last_id() {
    let app = App::with_folder().await;
    assert_eq!(app.quit().await, OK);
    app.sql("UPDATE maintenance SET generation = generation + 1")
        .await;
    assert_eq!(app.quit().await, OK);
    assert_eq!(app.quit().await, SKIPPED);
}

#[tokio::test]
async fn another_key_is_a_change() {
    let app = App::with_folder().await;
    assert_eq!(app.quit().await, OK);
    // Another key becomes active only once a saved one is gone.
    app.fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    for id in app.fx.keys.list().unwrap() {
        app.fx.keys.delete(&id).unwrap();
    }
    let key = BackupKey::generate().recovery_key_display();
    let imported = app.fx.svc.import_recovery_key(APP, key).await.unwrap();
    assert!(imported.active);
    assert_eq!(app.quit().await, OK);
    assert_eq!(app.quit().await, SKIPPED);
}

#[tokio::test]
async fn the_last_good_file_must_still_be_there() {
    let app = App::with_folder().await;
    assert_eq!(app.quit().await, OK);
    let file = app.files().remove(0);
    fs::write(&file, "truncated").unwrap();
    assert_eq!(app.quit().await, OK);
    assert_eq!(app.quit().await, SKIPPED);
    for file in app.files() {
        fs::remove_file(file).unwrap();
    }
    assert_eq!(app.quit().await, OK);

    let other = app.fx.folder("other");
    app.choose(&other).await.unwrap();
    assert_eq!(app.quit().await, OK);
    assert_eq!(files(&other).len(), 1);
    assert_eq!(app.quit().await, SKIPPED);
}

#[tokio::test]
async fn a_failure_does_not_replace_the_last_good_backup() {
    let app = App::with_folder().await;
    assert_eq!(app.quit().await, OK);
    let fake = &app.platform.fake;
    fake.set_coordination_error(Some(CoordinationError::TimedOut));
    assert_eq!(app.now().await, failed(BackupFailure::DestinationBusy));
    fake.set_coordination_error(None);
    assert_eq!(app.quit().await, SKIPPED);
}

#[tokio::test]
async fn failures_have_their_keys() {
    let app = App::with_folder().await;
    let fake = &app.platform.fake;
    fake.set_available_space(Some(1));
    assert_eq!(app.now().await, failed(BackupFailure::DiskFull));
    fake.set_available_space(None);

    app.fx.keys.set_failure(Some(KeyStoreError::AccessDenied));
    assert_eq!(app.now().await, failed(BackupFailure::KeyUnavailable));
    app.fx.keys.set_failure(None);

    app.sql("UPDATE maintenance SET state = 'restoring'").await;
    assert_eq!(app.now().await, failed(BackupFailure::SnapshotFailed));
    app.sql("UPDATE maintenance SET state = 'idle'").await;

    // Never created again.
    fs::remove_dir(&app.folder).unwrap();
    assert_eq!(app.now().await, failed(BackupFailure::FolderUnreachable));
    assert!(!app.folder.exists());
    fs::create_dir(&app.folder).unwrap();

    fs::set_permissions(&app.folder, fs::Permissions::from_mode(0o500)).unwrap();
    // Root may write anywhere.
    if fs::write(app.folder.join("probe"), "").is_err() {
        assert_eq!(app.now().await, failed(BackupFailure::FolderNotWritable));
        assert_eq!(
            app.status().await.folder_state,
            BackupFolderState::Unreachable
        );
    }
    fs::set_permissions(&app.folder, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(app.fx.temp_files(), 0);
    assert_eq!(app.now().await, OK);
}

#[tokio::test]
async fn a_corrupt_database_is_reported() {
    let app = App::with_folder().await;
    assert_eq!(
        app.status().await.live_db_integrity,
        LiveDbIntegrity::Unknown
    );
    assert_eq!(app.now().await, OK);
    assert_eq!(app.status().await.live_db_integrity, LiveDbIntegrity::Ok);
    // A failure that did not get to the check says nothing.
    app.fx.keys.set_failure(Some(KeyStoreError::Locked));
    app.now().await;
    app.fx.keys.set_failure(None);
    assert_eq!(app.status().await.live_db_integrity, LiveDbIntegrity::Ok);

    // Only the snapshot opens the file by its path: the pools keep the sound one, with its WAL.
    let database = app.fx.dir.database();
    let sound = app.fx.folder("sound");
    let parts = files(app.fx.dir.dir())
        .into_iter()
        .map(|part| (sound.join(part.file_name().unwrap()), part))
        .filter(|(_, part)| part.to_str().unwrap().contains("harvey.sqlite"))
        .collect::<Vec<_>>();
    for (aside, part) in &parts {
        fs::rename(part, aside).unwrap();
    }
    fs::write(&database, [0x42; 8192]).unwrap();
    assert_eq!(app.now().await, failed(BackupFailure::IntegrityFailed));
    assert_eq!(
        app.status().await.live_db_integrity,
        LiveDbIntegrity::Failed
    );
    for (aside, part) in &parts {
        fs::rename(aside, part).unwrap();
    }
    app.sql("UPDATE maintenance SET generation = generation + 1")
        .await;
    assert_eq!(
        app.status().await.live_db_integrity,
        LiveDbIntegrity::Unknown
    );
}

#[tokio::test]
async fn a_panic_ends_the_attempt() {
    let app = App::with_folder().await;
    *app.platform.panics.lock().unwrap() = true;
    assert_eq!(app.now().await, failed(BackupFailure::Unexpected));
    assert_eq!(app.log()[0]["outcome"], "failed:backup.failed");
    *app.platform.panics.lock().unwrap() = false;
    assert_eq!(app.now().await, OK);
}

// ---- One at a time ----

#[tokio::test]
async fn a_second_backup_is_refused_and_a_scheduled_one_dropped() {
    let app = App::with_folder().await;
    let held = app.held().await;
    assert!(app.status().await.in_progress);
    let second = app.runner.back_up_now(&app.ctx).await;
    assert_eq!(second, Err(IN_PROGRESS));
    assert_eq!(app.tick(hours(5)).await, None);
    drop(held.open);
    assert_eq!(held.task.await.unwrap(), Ok(OK));
    assert!(!app.status().await.in_progress);
    assert_eq!(app.log().len(), 1);
}

#[tokio::test]
async fn the_start_of_an_attempt_is_announced_before_its_end() {
    let app = App::new().await;
    let local = LocalDir::from_path(app.fx.root.path().join("local")).unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&events);
    let platform = Arc::clone(&app.platform) as _;
    let on_event = move |event| sink.lock().unwrap().push(event);
    let runner = BackupRunner::new(app.fx.svc.clone(), platform, local, on_event);
    // No folder: a local copy only, and nothing to announce.
    runner.back_up_on_quit(&app.ctx).await.unwrap();
    assert_eq!(*events.lock().unwrap(), []);
    runner.choose_folder(APP, &app.folder).await.unwrap();
    runner.back_up_now(&app.ctx).await.unwrap();
    runner.back_up_on_quit(&app.ctx).await.unwrap();
    assert_eq!(
        *events.lock().unwrap(),
        [
            // The folder.
            BackupEvent::Changed,
            BackupEvent::Changed,
            BackupEvent::Finished(OK),
            BackupEvent::Changed,
            BackupEvent::Finished(SKIPPED),
        ]
    );
}

#[tokio::test]
async fn a_lost_key_is_replaced_between_two_attempts() {
    let app = App::with_folder().await;
    let held = app.held().await;
    let refused = app.runner.replace_missing_key(APP).await;
    assert_eq!(refused, Err(IN_PROGRESS));
    drop(held.open);
    held.task.await.unwrap().unwrap();

    let old = app.fx.svc.ensure_key(APP).await.unwrap().id();
    app.fx.keys.delete(&old).unwrap();
    assert_eq!(app.now().await, failed(BackupFailure::KeyUnavailable));
    app.runner.replace_missing_key(APP).await.unwrap();
    // Nothing changed but the key: a backup all the same.
    assert_eq!(app.quit().await, OK);
    let new = app.fx.svc.ensure_key(APP).await.unwrap().id();
    assert_eq!(app.fx.keys.list().unwrap(), [new]);
    assert!(app.status().await.recovery_key_saved_at.is_none());
}

/// A Keychain that asks the user, who takes time to refuse.
#[derive(Debug)]
struct AskingStore {
    keys: Arc<FakeKeyStore>,
    gate: Mutex<Option<(Sender<()>, Receiver<()>)>>,
}

impl KeyStore for AskingStore {
    fn load(&self, id: &KeyId) -> Result<BackupKey, KeyStoreError> {
        let gate = self.gate.lock().unwrap().take();
        if let Some((asked, answered)) = gate {
            asked.send(()).unwrap();
            let _ = answered.recv();
            return Err(KeyStoreError::AccessDenied);
        }
        self.keys.load(id)
    }
    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError> {
        self.keys.store(key)
    }
    fn list(&self) -> Result<Vec<KeyId>, KeyStoreError> {
        self.keys.list()
    }
    fn delete(&self, id: &KeyId) -> Result<(), KeyStoreError> {
        self.keys.delete(id)
    }
}

#[tokio::test]
async fn a_key_replacement_that_waits_for_the_user_is_not_shown_as_a_backup() {
    let keys = Arc::new(FakeKeyStore::new());
    let store = Arc::new(AskingStore {
        keys: Arc::clone(&keys),
        gate: Mutex::default(),
    });
    let fx = Fixture::build(serde_json::Map::new(), keys, Arc::clone(&store) as _);
    let app = App::over(fx).await;
    app.choose(&app.folder).await.unwrap();
    assert_eq!(app.now().await, OK);

    let (asked, is_asked) = channel();
    let (answer, answered) = channel::<()>();
    *store.gate.lock().unwrap() = Some((asked, answered));
    let runner = app.runner.clone();
    let task = tokio::spawn(async move { runner.replace_missing_key(APP).await });
    heard(is_asked).await;
    assert!(!app.status().await.in_progress);
    // No backup beside it all the same.
    assert_eq!(app.tick(hours(5)).await, None);
    drop(answer);
    let refused = CoreError::PermissionDenied {
        resource: "backup_key",
    };
    assert_eq!(task.await.unwrap(), Err(refused));
    assert_eq!(app.log().len(), 1);
}

#[tokio::test]
async fn an_attempt_outlives_its_caller_and_quit_waits_for_it() {
    for changed in [false, true] {
        let app = App::with_folder().await;
        let held = app.held().await;
        held.task.abort();
        assert!(held.task.await.unwrap_err().is_cancelled());
        assert!(app.status().await.in_progress);
        if changed {
            app.change().await;
        }

        let mut quit = std::pin::pin!(app.runner.back_up_on_quit(&app.ctx));
        // Polled once: it is in the queue, and nothing has ended.
        let waiting = tokio::select! {
            biased;
            _ = &mut quit => false,
            () = std::future::ready(()) => true,
        };
        assert!(waiting);
        assert!(app.events.lock().unwrap().is_empty());
        drop(held.open);
        let want = if changed { OK } else { SKIPPED };
        assert_eq!(quit.await, Ok(Some(want)));
        assert_eq!(*app.events.lock().unwrap(), [OK, want]);
        assert_eq!(app.files().len(), 1 + usize::from(changed));
    }
}

#[tokio::test]
async fn a_quit_that_gives_up_waiting_starts_nothing() {
    let app = App::with_folder().await;
    let held = app.held().await;
    let gave_up = tokio::time::timeout(Duration::ZERO, app.runner.back_up_on_quit(&app.ctx)).await;
    assert!(gave_up.is_err());
    drop(held.open);
    assert_eq!(held.task.await.unwrap(), Ok(OK));
    assert_eq!(app.now().await, OK);
    assert_eq!(app.log().len(), 2);
}

#[tokio::test]
async fn an_attempt_cut_off_by_the_end_of_the_app_was_interrupted() {
    let app = App::with_folder().await;
    let held = app.held().await;
    // What the next launch reads.
    let next = app.fx.runner(Arc::clone(&app.platform) as _, |_| {});
    let status = next.status(&app.ctx).await.unwrap();
    assert_eq!(
        status.last_attempt,
        Some(BackupAttempt {
            at: T0,
            outcome: failed(BackupFailure::Interrupted),
        })
    );
    assert!(!status.in_progress);
    assert_eq!(status.last_success_at, None);
    drop(held.open);
    held.task.await.unwrap().unwrap();
}

// ---- When it is due ----

#[tokio::test]
async fn the_launch_backup_then_the_interval() {
    let app = App::with_folder().await;
    let delay = SignedDuration::from_secs(30);
    assert_eq!(app.status().await.next_scheduled_at, Some(plus(T0, delay)));
    assert_eq!(app.tick(SignedDuration::ZERO).await, None);
    assert_eq!(app.tick(delay).await, Some(OK));
    let ended = app.fx.clock.now();
    let status = app.status().await;
    assert_eq!(status.next_scheduled_at, Some(plus(ended, hours(4))));
    // A new interval counts at once.
    app.change().await;
    let status = app.status().await;
    assert_eq!(status.next_scheduled_at, Some(plus(ended, hours(5))));
    assert_eq!(app.tick(hours(4)).await, None);
    assert_eq!(app.tick(hours(1)).await, Some(OK));
    let triggers: Vec<_> = app.log().iter().map(|e| e["trigger"].clone()).collect();
    assert_eq!(triggers, ["launch", "interval"]);

    // The next launch is soon after: the log says that a backup is recent.
    let next = app.fx.runner(Arc::clone(&app.platform) as _, |_| {});
    app.fx.clock.advance(delay);
    assert_eq!(next.run_due(&app.ctx).await, Ok(None));
}

#[tokio::test]
async fn without_a_folder_only_a_local_copy_is_made() {
    let app = App::new().await;
    assert_eq!(app.tick(hours(5)).await, None);
    assert_eq!(app.copies().len(), 1);
    let refusal = refused("backup.folder_not_set");
    assert_eq!(app.runner.back_up_now(&app.ctx).await, Err(refusal));
    assert_eq!(app.runner.back_up_on_quit(&app.ctx).await, Ok(None));
    assert_eq!(app.list().await, []);
    assert!(app.log().is_empty());
    assert!(app.events.lock().unwrap().is_empty());
    assert_eq!(
        serde_json::to_value(app.status().await).unwrap(),
        json!({
            "folder_configured": false,
            "folder_state": "not_set",
            "folder": null,
            "in_progress": false,
            "last_success_at": null,
            "last_attempt": null,
            "next_scheduled_at": null,
            "encrypted": true,
            "live_db_integrity": "unknown",
            "recovery_key_saved_at": null,
            "covered_at": null,
            "alert": "folder_not_set",
            "icloud_available": false,
        })
    );
}

/// The warnings of this thread until the guard is dropped.
fn warnings() -> (Logs, tracing::subscriber::DefaultGuard) {
    // A test running beside this one, without a subscriber, would else leave a log statement disabled.
    let _ = tracing::subscriber::set_global_default(tracing_subscriber::registry());
    let logs = Logs::default();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::WARN)
        .with_ansi(false)
        .with_writer(logs.clone())
        .finish();
    (logs, tracing::subscriber::set_default(subscriber))
}

fn fallbacks(log: &Logs) -> usize {
    log.text()
        .matches("backup interval unreadable; using default")
        .count()
}

/// A settings table that cannot be read is a real `Internal`, as a damaged database is.
#[tokio::test]
async fn an_unreadable_interval_counts_as_the_default_and_warns_once() {
    let app = App::with_folder().await;
    let (log, _guard) = warnings();
    app.sql("ALTER TABLE settings RENAME TO damaged").await;
    let unreadable = app.fx.settings.get(&app.ctx, BACKUP_INTERVAL_HOURS).await;
    assert_eq!(unreadable, Err(CoreError::Internal));

    assert_eq!(app.tick(SignedDuration::from_secs(30)).await, Some(OK));
    assert_eq!(app.tick(hours(3)).await, None);
    // Nothing changed since the launch backup.
    let unchanged = Some(BackupOutcome::SkippedNoChange);
    assert_eq!(app.tick(hours(1)).await, unchanged);
    let triggers: Vec<_> = app.log().iter().map(|e| e["trigger"].clone()).collect();
    assert_eq!(triggers, ["launch", "interval"]);
    assert_eq!(fallbacks(&log), 1);

    // It works, then fails again: a second warning.
    app.sql("ALTER TABLE damaged RENAME TO settings").await;
    assert_eq!(app.tick(hours(1)).await, None);
    app.sql("ALTER TABLE settings RENAME TO damaged").await;
    assert_eq!(app.tick(hours(1)).await, None);
    assert_eq!(app.tick(hours(1)).await, None);
    assert_eq!(fallbacks(&log), 2);
}

#[tokio::test]
async fn an_invalid_stored_interval_counts_as_the_default() {
    let app = App::with_folder().await;
    app.change().await;
    app.sql("UPDATE settings SET value_json = '0' WHERE key = 'backup.interval_hours'")
        .await;
    assert_eq!(app.tick(SignedDuration::from_secs(30)).await, Some(OK));
    assert_eq!(app.tick(hours(3)).await, None);
    // Nothing changed since the launch backup.
    let unchanged = Some(BackupOutcome::SkippedNoChange);
    assert_eq!(app.tick(hours(1)).await, unchanged);
}

#[tokio::test]
async fn nothing_is_scheduled_during_maintenance() {
    let app = App::with_folder().await;
    app.sql("UPDATE maintenance SET state = 'restoring'").await;
    app.fx.clock.advance(hours(5));
    let due = app.runner.run_due(&app.ctx).await;
    assert_eq!(due, Err(CoreError::Maintenance));
    assert!(app.log().is_empty());

    // The launch backup is still to come.
    app.sql("UPDATE maintenance SET state = 'idle'").await;
    assert_eq!(app.tick(SignedDuration::ZERO).await, Some(OK));
    assert_eq!(app.log()[0]["trigger"], "launch");
}

// ---- The folder ----

#[tokio::test]
async fn a_refused_folder_keeps_the_previous_one() {
    let app = App::with_folder().await;
    let before = app.setting().await;
    assert_eq!(before.as_ref().unwrap().path, app.folder);
    fs::create_dir_all(app.fx.root.path().join("local")).unwrap();
    for (folder, key) in [
        (app.fx.dir.dir().to_owned(), "backup.folder_in_container"),
        (
            app.fx.root.path().join("local"),
            "backup.folder_in_container",
        ),
        (app.fx.folder(".Trash/old"), "backup.folder_in_trash"),
        (
            app.fx.root.path().join("missing"),
            "backup.folder_not_writable",
        ),
    ] {
        assert_eq!(app.choose(&folder).await, Err(refused(key)));
        assert_eq!(app.setting().await, before);
    }
    let other = app.fx.folder("other");
    *app.fx.device.refuse.lock().unwrap() = Some("backup.folder");
    assert_eq!(app.choose(&other).await, Err(CoreError::Storage));
    assert_eq!(app.setting().await, before);
}

#[tokio::test]
async fn the_panel_opens_where_the_location_says() {
    let app = App::new().await;
    let icloud = || async { app.runner.panel_folder(APP, ICLOUD).await.unwrap() };
    let other = || async { app.runner.panel_folder(APP, OTHER).await.unwrap() };
    let home = std::env::home_dir();
    assert_eq!((icloud().await, other().await), (None, home.clone()));
    assert!(!app.status().await.icloud_available);
    let root = app.fx.folder("iCloud");
    app.platform.fake.set_icloud_drive(&root);
    assert!(app.status().await.icloud_available);
    assert_eq!(
        (icloud().await, other().await),
        (Some(root.clone()), home.clone())
    );
    // Asking created nothing.
    assert!(files(&root).is_empty());
    let subfolder = app.fx.folder("iCloud/Harvey Backups");
    assert_eq!(icloud().await, Some(subfolder.clone()));

    // The current folder, for the location where it is.
    let current = Some(app.folder.clone());
    app.choose(&app.folder).await.unwrap();
    for kind in [FolderKind::Local, FolderKind::External] {
        app.platform.fake.set_folder_kind(kind);
        assert_eq!(
            (icloud().await, other().await),
            (Some(subfolder.clone()), current.clone())
        );
    }
    app.platform.fake.set_folder_kind(FolderKind::ICloudDrive);
    assert_eq!((icloud().await, other().await), (current, home.clone()));

    fs::remove_dir(&app.folder).unwrap();
    assert_eq!(icloud().await, Some(subfolder));
    app.platform.fake.set_folder_kind(FolderKind::Local);
    assert_eq!(other().await, home);
}

#[tokio::test]
async fn icloud_drive_itself_means_its_subfolder() {
    let app = App::new().await;
    let root = app.fx.folder("CloudDocs");
    app.platform.fake.set_icloud_drive(&root);
    app.platform.fake.set_folder_kind(FolderKind::ICloudDrive);
    app.choose(&root).await.unwrap();
    assert_eq!(
        app.setting().await.unwrap().path,
        root.join("Harvey Backups")
    );
    let folder = app.status().await.folder.unwrap();
    assert_eq!(folder.name, "Harvey Backups");
    assert_eq!(folder.kind, BackupFolderKind::ICloudDrive);
}

#[tokio::test]
async fn a_moved_folder_is_followed_and_its_bookmark_refreshed() {
    let app = App::with_folder().await;
    let moved = app.fx.root.path().join("renamed");
    fs::rename(&app.folder, &moved).unwrap();
    app.platform.fake.set_moved(&app.folder, &moved);
    assert_eq!(app.status().await.folder.unwrap().name, "renamed");
    assert_eq!(app.setting().await.unwrap().path, app.folder);
    assert_eq!(app.now().await, OK);
    assert_eq!(files(&moved).len(), 1);
    let setting = app.setting().await.unwrap();
    assert_eq!(setting.path, moved);
    assert_eq!(
        setting.bookmark.unwrap(),
        moved.to_str().unwrap().as_bytes()
    );

    // Not written: the backup is made all the same.
    let again = app.fx.root.path().join("again");
    fs::rename(&moved, &again).unwrap();
    app.platform.fake.set_moved(&moved, &again);
    *app.fx.device.refuse.lock().unwrap() = Some("backup.folder");
    assert_eq!(app.now().await, OK);
    assert_eq!(app.setting().await.unwrap().path, moved);
}

#[tokio::test]
async fn a_folder_moved_to_the_trash_is_unreachable() {
    let app = App::with_folder().await;
    let trashed = app.fx.folder(".Trash").join("backups");
    fs::rename(&app.folder, &trashed).unwrap();
    app.platform.fake.set_moved(&app.folder, &trashed);
    let status = app.status().await;
    assert_eq!(status.folder_state, BackupFolderState::Unreachable);
    assert_eq!(status.folder.unwrap().name, "backups");
    assert_eq!(app.now().await, failed(BackupFailure::FolderUnreachable));
    let unreachable = refused("backup.folder_unreachable");
    assert_eq!(app.runner.list(APP).await, Err(unreachable));
    assert!(files(&trashed).is_empty());
}

#[tokio::test]
async fn a_choice_says_whether_it_left_another_folder() {
    let app = App::new().await;
    let other = app.fx.folder("other");
    assert_eq!(app.choose(&app.folder).await, Ok(false));
    assert_eq!(app.choose(&app.folder).await, Ok(false));
    assert_eq!(app.choose(&other).await, Ok(true));
    // Gone: its stored path says that it was another one.
    fs::remove_dir(&other).unwrap();
    assert_eq!(app.choose(&app.folder).await, Ok(true));
}

#[tokio::test]
async fn the_root_of_icloud_drive_twice_is_one_folder() {
    let app = App::new().await;
    let icloud = app.fx.folder("iCloud");
    app.platform.fake.set_icloud_drive(&icloud);
    assert_eq!(app.choose(&icloud).await, Ok(false));
    assert_eq!(app.choose(&icloud).await, Ok(false));
    let subfolder = icloud.join("Harvey Backups");
    assert_eq!(app.choose(&subfolder).await, Ok(false));
}

#[tokio::test]
async fn a_renamed_folder_is_the_same_one() {
    let app = App::with_folder().await;
    let renamed = app.fx.root.path().join("renamed");
    fs::rename(&app.folder, &renamed).unwrap();
    app.platform.fake.set_moved(&app.folder, &renamed);
    assert_eq!(app.choose(&renamed).await, Ok(false));

    // A new folder under the old name is not the one that was chosen.
    let app = App::with_folder().await;
    fs::rename(&app.folder, app.fx.root.path().join("renamed")).unwrap();
    app.platform
        .fake
        .set_moved(&app.folder, app.fx.root.path().join("renamed"));
    fs::create_dir(&app.folder).unwrap();
    assert_eq!(app.choose(&app.folder).await, Ok(true));
}

/// On the paused clock, as below.
#[tokio::test]
async fn a_previous_folder_that_never_answers_is_compared_by_its_stored_path() {
    for same in [true, false] {
        let app = App::with_folder().await;
        let chosen = if same {
            app.folder.clone()
        } else {
            app.fx.folder("other")
        };
        let (release, stuck) = channel();
        *app.platform.stuck.lock().unwrap() = Some(stuck);
        tokio::time::pause();
        assert_eq!(app.choose(&chosen).await, Ok(!same));
        tokio::time::resume();
        assert_eq!(app.setting().await.unwrap().path, chosen);
        drop(release);
    }
}

/// On the paused clock: the 5 s pass as soon as nothing else can run.
#[tokio::test]
async fn a_folder_that_never_answers_is_unreachable() {
    let app = App::with_folder().await;
    // In the cache, and the database is not asked: only the folder is waited for.
    app.list().await;
    let (release, stuck) = channel();
    *app.platform.stuck.lock().unwrap() = Some(stuck);
    tokio::time::pause();
    let unreachable = refused("backup.folder_unreachable");
    assert_eq!(app.runner.list(APP).await, Err(unreachable));
    // Past what a backup gives a sleeping disk too.
    tokio::time::advance(Duration::from_secs(30)).await;
    tokio::time::resume();
    // Still stuck: the answers come at once, and an attempt does not hang.
    let status = app.status().await;
    assert_eq!(status.folder_state, BackupFolderState::Unreachable);
    let folder = status.folder.unwrap();
    assert_eq!(folder.name, "backups");
    assert_eq!(folder.kind, BackupFolderKind::External);
    assert_eq!(app.now().await, failed(BackupFailure::FolderUnreachable));
    // Another folder is not held back by the one that is stuck.
    app.choose(&app.fx.folder("other")).await.unwrap();
    assert_eq!(app.status().await.folder_state, BackupFolderState::Ok);
    assert_eq!(app.now().await, OK);
    drop(release);
}

#[tokio::test]
async fn a_restore_does_not_wait_for_a_folder_that_never_answers() {
    let app = App::with_folder().await;
    assert_eq!(app.now().await, OK);
    let id = app.list().await.remove(0).id;
    assert_eq!(app.runner.locate(&id).await, Ok(app.folder.join(&id)));
    let (release, stuck) = channel();
    *app.platform.stuck.lock().unwrap() = Some(stuck);
    tokio::time::pause();
    let unreachable = refused("backup.folder_unreachable");
    assert_eq!(app.runner.locate(&id).await, Err(unreachable));
    tokio::time::resume();
    // Once the stuck check has ended.
    drop(release);
    let answers = async {
        while app.runner.locate(&id).await == Err(unreachable) {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    let answers = tokio::time::timeout(Duration::from_secs(20), answers);
    answers.await.unwrap();
    assert_eq!(app.runner.locate(&id).await, Ok(app.folder.join(&id)));
}

// ---- What the screens read ----

#[tokio::test]
async fn the_status_after_a_backup() {
    let app = App::with_folder().await;
    assert_eq!(app.now().await, OK);
    app.fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    app.fx.clock.advance(hours(1));
    app.fx.keys.set_failure(Some(KeyStoreError::Locked));
    app.now().await;
    let later = plus(T0, hours(1));
    assert_eq!(
        serde_json::to_value(app.status().await).unwrap(),
        json!({
            "folder_configured": true,
            "folder_state": "ok",
            "folder": { "name": "backups", "kind": "local" },
            "in_progress": false,
            "last_success_at": T0,
            "last_attempt": {
                "at": later,
                "outcome": { "kind": "failed", "key": "backup.key_unavailable" },
            },
            "next_scheduled_at": plus(later, hours(4)),
            "encrypted": true,
            "live_db_integrity": "ok",
            "recovery_key_saved_at": T0,
            "covered_at": T0,
            "alert": null,
            "icloud_available": false,
        })
    );
}

/// The alert, from the log and the checks of every minute.
#[tokio::test]
async fn the_alert_of_a_backup_that_gets_old() {
    let app = App::new().await;
    let alert = || async { app.status().await.alert };
    let minutes = SignedDuration::from_mins;
    assert_eq!(alert().await, Some(BackupAlert::FolderNotSet));
    app.choose(&app.folder).await.unwrap();
    // Before any attempt.
    app.fx.clock.advance(minutes(2));
    assert_eq!(alert().await, None);
    assert_eq!(app.now().await, OK);

    // Nothing changed: skipped, and covered all the same.
    let saved = app.status().await.covered_at;
    assert_eq!(app.tick(hours(47)).await, Some(SKIPPED));
    let covered = saved.map(|at| plus(at, hours(47)));
    let status = app.status().await;
    assert_eq!(
        (status.last_success_at, status.covered_at),
        (saved, covered)
    );
    app.fx.keys.set_failure(Some(KeyStoreError::Locked));
    app.change().await;
    assert_eq!(
        app.tick(hours(5)).await,
        Some(failed(BackupFailure::KeyUnavailable))
    );
    for _ in 0..6 {
        app.tick(minutes(1)).await;
    }
    // Over 48 h after the last file, and 5 h after the last skip.
    assert_eq!(alert().await, None);

    // The Mac sleeps until 50 h after the skip, and the attempt that follows fails.
    app.fx.clock.advance(hours(45));
    assert_eq!(alert().await, None);
    assert!(app.tick(minutes(1)).await.is_some());
    for _ in 0..4 {
        app.tick(minutes(1)).await;
        assert_eq!(alert().await, None);
    }
    app.tick(minutes(1)).await;
    let status = app.status().await;
    // The failures since change nothing to it.
    assert_eq!(
        (status.alert, status.covered_at),
        (Some(BackupAlert::Stale), covered)
    );

    fs::rename(&app.folder, app.fx.root.path().join("away")).unwrap();
    assert_eq!(alert().await, Some(BackupAlert::FolderUnreachable));
}

/// The loop waits for the attempt it started, so no check comes after it.
#[tokio::test]
async fn a_scheduled_attempt_that_never_ends_does_not_hide_the_alert() {
    let app = App::with_folder().await;
    assert_eq!(app.now().await, OK);
    app.change().await;
    let (is_entered, open) = app.platform.fake.hold_next_write();
    app.fx.clock.advance(hours(49));
    let (runner, ctx) = (app.runner.clone(), app.ctx.clone());
    let task = tokio::spawn(async move { runner.run_due(&ctx).await });
    heard(is_entered).await;

    app.fx.clock.advance(hours(1));
    assert_eq!(app.status().await.alert, None);
    app.fx.clock.advance(SignedDuration::from_mins(5));
    let status = app.status().await;
    assert!(status.in_progress);
    assert_eq!(status.alert, Some(BackupAlert::Stale));
    drop(open);
    assert_eq!(task.await.unwrap(), Ok(Some(OK)));
    assert_eq!(app.status().await.alert, None);
}

#[tokio::test]
async fn a_success_dated_in_the_future_covers_nothing() {
    let app = App::with_folder().await;
    app.fx.clock.advance(hours(24));
    assert_eq!(app.now().await, OK);
    app.fx.clock.advance(-hours(24));
    app.change().await;
    app.fx.keys.set_failure(Some(KeyStoreError::Locked));
    app.now().await;
    for _ in 0..6 {
        app.tick(SignedDuration::from_mins(1)).await;
    }
    let status = app.status().await;
    assert_eq!(
        (status.alert, status.covered_at),
        (Some(BackupAlert::Stale), None)
    );
}

#[tokio::test]
async fn the_list_shows_the_folder_and_what_the_log_knows() {
    let app = App::with_folder().await;
    assert_eq!(app.now().await, OK);
    app.fx.clock.advance(hours(1));
    assert_eq!(app.now().await, OK);
    let [first, second] = &app.files()[..] else {
        panic!("two files")
    };
    fs::write(first, "damaged").unwrap();
    let foreign = "Harvey-20260601-120000.harvey-backup";
    fs::write(app.folder.join(foreign), "12345").unwrap();
    fs::write(app.folder.join("notes.txt"), "").unwrap();
    app.platform
        .fake
        .set_download_state(foreign, DownloadState::Evicted);

    let name = |path: &Path| name(path).to_owned();
    let list = app.list().await;
    assert_eq!(
        list,
        [
            BackupFile {
                id: foreign.to_owned(),
                // Noon in Paris.
                created_at: "2026-06-01T10:00:00.000Z".parse().unwrap(),
                size: 5,
                verified: false,
                download: BackupDownload::Evicted,
            },
            BackupFile {
                id: name(second),
                // To the millisecond, which the name does not have.
                created_at: plus(T0, hours(1)),
                size: fs::metadata(second).unwrap().len(),
                verified: true,
                download: BackupDownload::Local,
            },
            BackupFile {
                id: name(first),
                created_at: T0,
                size: 7,
                verified: false,
                download: BackupDownload::Local,
            },
        ]
    );
    for file in &list {
        let parsed = BackupFile::parse_id(&file.id).unwrap();
        assert!(app.folder.join(parsed.file_name()).exists());
    }
}

#[tokio::test]
async fn only_the_app_may_call_the_runner() {
    let app = App::with_folder().await;
    let denied = CoreError::PermissionDenied { resource: "backup" };
    for actor in [Actor::mcp(), Actor::widget()] {
        let ctx = app.ctx.with_actor(actor);
        let runner = &app.runner;
        let errors = [
            runner.run_due(&ctx).await.err(),
            runner.back_up_now(&ctx).await.err(),
            runner.back_up_on_quit(&ctx).await.err(),
            runner.status(&ctx).await.err(),
            runner.list(actor).await.err(),
            runner.panel_folder(actor, OTHER).await.err(),
            runner.replace_missing_key(actor).await.err(),
            runner.choose_folder(actor, &app.folder).await.err(),
        ];
        assert_eq!(errors, [Some(denied); 8]);
    }
    assert!(app.log().is_empty());
    assert!(app.files().is_empty());
}

// ---- Pruning ----

/// The times of the backups that [`App::prunable`] makes, and of the next one: 00:46 in Paris, the day after.
const OLD: [i64; 3] = [0, 10, 20];
const NEXT: i64 = 140;

impl App {
    /// Three backups of one evening, now over an hour old, with a policy of 1 / 1 / 1. The next good backup deletes the
    /// first two: the third is the last one of its day.
    async fn prunable() -> Self {
        let app = Self::with_folder().await;
        app.fx.keep_the_least(&app.ctx).await;
        for minutes in OLD {
            app.at(minutes);
            assert_eq!(app.now().await, OK);
        }
        app.at(NEXT);
        assert_eq!(app.files().len(), 3);
        app
    }

    /// Sets the clock to `minutes` after `T0`.
    fn at(&self, minutes: i64) {
        self.fx
            .clock
            .set(plus(T0, SignedDuration::from_mins(minutes)));
    }

    /// [`Fixture::damage`].
    fn damage(&self) -> impl FnOnce() + use<> {
        self.fx.damage()
    }

    /// Runs `step` once the next backup is written, before anything is deleted.
    fn once_written(&self, step: impl FnOnce() + Send + 'static) {
        *self.platform.after_next.lock().unwrap() = Some(Box::new(step));
    }

    fn pruned_entries(&self) -> usize {
        let log = self.log();
        log.iter().filter(|e| !e["pruned_at"].is_null()).count()
    }

    /// The next backup deletes nothing, and is good all the same.
    async fn assert_not_pruned(&self) {
        let before = self.files();
        assert_eq!(self.now().await, OK);
        let after = self.files();
        assert_eq!(after.len(), before.len() + 1);
        assert!(before.iter().all(|file| after.contains(file)));
        assert_eq!(self.pruned_entries(), 0);
        assert_eq!(self.events.lock().unwrap().last(), Some(&OK));
    }

    /// The next backup deletes the two that were due.
    async fn assert_pruned(&self) {
        let before = self.files();
        assert_eq!(self.now().await, OK);
        assert_eq!(self.pruned_entries(), 2);
        let after = self.files();
        assert!(before[..2].iter().all(|file| !after.contains(file)));
        assert!(before[2..].iter().all(|file| after.contains(file)));
    }
}

#[tokio::test]
async fn a_good_backup_deletes_the_old_ones_and_the_log_remembers_them() {
    let app = App::prunable().await;
    app.assert_pruned().await;
    assert_eq!(app.files().len(), 2);
    let now = plus(T0, SignedDuration::from_mins(NEXT));
    let log = app.log();
    let pruned_at: Vec<_> = log.iter().map(|e| e["pruned_at"].clone()).collect();
    assert_eq!(
        pruned_at,
        [json!(now), json!(now), json!(null), json!(null)]
    );
    assert!(
        log.iter()
            .all(|e| e["outcome"] == "ok" && e["file"].is_object())
    );
    assert!(app.list().await.iter().all(|file| file.verified));
    assert_eq!(app.status().await.last_success_at, Some(now));
    // Nothing changed, and the last backup is still there.
    assert_eq!(app.quit().await, SKIPPED);
    assert_eq!(app.now().await, OK);
    assert_eq!(app.files().len(), 3);
    assert_eq!(app.pruned_entries(), 2);
}

#[tokio::test]
async fn the_backup_is_announced_once_the_old_ones_are_deleted() {
    let app = App::prunable().await;
    let events = app.events.lock().unwrap().len();
    let (hold, held) = channel();
    let platform = Arc::clone(&app.platform);
    app.once_written(move || hold.send(platform.fake.hold_next_write()).unwrap());
    let (runner, ctx) = (app.runner.clone(), app.ctx.clone());
    let task = tokio::spawn(async move { runner.back_up_now(&ctx).await });
    let open = tokio::task::spawn_blocking(move || {
        let (is_entered, open) = held.recv().unwrap();
        is_entered.recv().unwrap();
        open
    })
    .await
    .unwrap();

    let status = app.status().await;
    assert!(status.in_progress);
    // A crash now does not lose the backup.
    assert_eq!(status.last_attempt.unwrap().outcome, OK);
    assert_eq!(app.runner.back_up_now(&app.ctx).await, Err(IN_PROGRESS));
    assert_eq!(app.events.lock().unwrap().len(), events);
    assert_eq!(app.files().len(), 4);
    drop(open);
    assert_eq!(task.await.unwrap(), Ok(OK));
    assert_eq!(app.events.lock().unwrap().len(), events + 1);
    assert_eq!(app.files().len(), 2);
}

#[tokio::test]
async fn only_this_macs_untouched_backups_are_deleted() {
    let app = App::prunable().await;
    let [resized, ..] = &app.files()[..] else {
        panic!("three files")
    };
    fs::write(resized, "resized").unwrap();
    let foreign = [
        "Harvey-20200101-000000.harvey-backup",
        "Harvey-20200101-000000.harvey-backup.bak",
        "harvey-20200101-000001.harvey-backup",
        "notes.txt",
    ]
    .map(|name| app.folder.join(name));
    for file in &foreign {
        fs::write(file, "foreign").unwrap();
    }
    assert_eq!(app.now().await, OK);
    assert_eq!(app.pruned_entries(), 1);
    assert!(resized.exists());
    assert!(foreign.iter().all(|file| file.exists()));
    // The resized one, the last of its day and the new one.
    assert_eq!(app.files().len(), foreign.len() + 3);
}

#[tokio::test]
async fn nothing_is_deleted_after_a_failed_or_a_skipped_attempt() {
    let app = App::prunable().await;
    let fake = &app.platform.fake;
    fake.set_available_space(Some(1));
    assert_eq!(app.now().await, failed(BackupFailure::DiskFull));
    fake.set_available_space(None);
    assert_eq!(app.quit().await, SKIPPED);
    assert_eq!(app.files().len(), 3);
    assert_eq!(app.pruned_entries(), 0);
    app.assert_pruned().await;
}

#[tokio::test]
async fn nothing_is_deleted_while_the_live_database_is_damaged() {
    let app = App::prunable().await;
    app.sql("PRAGMA wal_checkpoint(TRUNCATE)").await;
    let repair = app.damage();
    app.assert_not_pruned().await;
    let integrity = app.status().await.live_db_integrity;
    assert_eq!(integrity, LiveDbIntegrity::Failed);

    repair();
    app.assert_pruned().await;
    assert_eq!(app.status().await.live_db_integrity, LiveDbIntegrity::Ok);
}

#[tokio::test]
async fn nothing_is_deleted_without_the_three_settings() {
    let app = App::prunable().await;
    app.sql("ALTER TABLE settings RENAME TO damaged").await;
    app.assert_not_pruned().await;
    app.sql("ALTER TABLE damaged RENAME TO settings").await;
    // Not the default instead.
    app.sql("UPDATE settings SET value_json = '0' WHERE key = 'backup.retention.monthly_months'")
        .await;
    app.assert_not_pruned().await;
    app.sql("UPDATE settings SET value_json = '1' WHERE key = 'backup.retention.monthly_months'")
        .await;
    app.assert_pruned().await;
}

#[tokio::test]
async fn nothing_is_deleted_when_the_folder_goes_away() {
    let app = App::prunable().await;
    let aside = app.fx.root.path().join("aside");
    let (from, to) = (app.folder.clone(), aside.clone());
    app.once_written(move || fs::rename(from, to).unwrap());
    assert_eq!(app.now().await, OK);
    assert_eq!(files(&aside).len(), 4);
    assert_eq!(app.pruned_entries(), 0);
    fs::rename(&aside, &app.folder).unwrap();

    // It answers, then refuses the deletion.
    let platform = Arc::clone(&app.platform);
    app.once_written(move || {
        let busy = Some(CoordinationError::TimedOut);
        platform.fake.set_coordination_error(busy);
    });
    app.assert_not_pruned().await;
    app.platform.fake.set_coordination_error(None);
    app.assert_pruned().await;
}

#[tokio::test]
async fn nothing_is_deleted_unless_the_new_backup_is_listed_whole() {
    for is_deleted in [true, false] {
        let app = App::prunable().await;
        let (folder, old) = (app.folder.clone(), app.files());
        app.once_written(move || {
            let new = files(&folder).into_iter().find(|file| !old.contains(file));
            if is_deleted {
                fs::remove_file(new.unwrap()).unwrap();
            } else {
                fs::write(new.unwrap(), "cut").unwrap();
            }
        });
        assert_eq!(app.now().await, OK);
        assert_eq!(app.files().len(), 4 - usize::from(is_deleted));
        assert_eq!(app.pruned_entries(), 0);
    }
}

#[tokio::test]
async fn a_file_that_is_not_deleted_stays_in_the_log_and_the_others_go() {
    let app = App::prunable().await;
    let (log, _guard) = warnings();
    let first = app.files().remove(0);
    let whole = fs::read(&first).unwrap();
    // Between the listing and the deletion.
    let (platform, file) = (Arc::clone(&app.platform), first.clone());
    app.once_written(move || {
        let resize: Step = Box::new(move || fs::write(file, "resized").unwrap());
        *platform.before_next.lock().unwrap() = Some(resize);
    });
    assert_eq!(app.now().await, OK);
    assert!(first.exists());
    assert_eq!(app.files().len(), 3);
    assert_eq!(app.pruned_entries(), 1);
    assert!(
        log.text()
            .contains("some old backups not deleted deleted=1 left=1")
    );

    fs::write(&first, whole).unwrap();
    assert_eq!(app.now().await, OK);
    assert!(!first.exists());
    assert_eq!(app.pruned_entries(), 2);
}

#[tokio::test]
async fn a_panic_in_the_deletion_does_not_change_the_outcome() {
    let app = App::prunable().await;
    let platform = Arc::clone(&app.platform);
    app.once_written(move || *platform.panics.lock().unwrap() = true);
    app.assert_not_pruned().await;
    assert!(!app.status().await.in_progress);
    *app.platform.panics.lock().unwrap() = false;
    app.assert_pruned().await;
}

#[tokio::test]
async fn a_lost_log_deletes_nothing() {
    let app = App::prunable().await;
    fs::remove_file(app.fx.dir.backup_log()).unwrap();
    let next = app.fx.runner(Arc::clone(&app.platform) as _, |_| {});
    assert_eq!(next.back_up_now(&app.ctx).await, Ok(OK));
    assert_eq!(app.files().len(), 4);
    assert_eq!(app.pruned_entries(), 0);
}

/// Years ahead, as soon as the backup is written.
#[tokio::test]
async fn a_clock_that_jumps_ahead_does_not_delete_the_new_backup() {
    let app = App::prunable().await;
    let clock = app.fx.clock.clone();
    app.once_written(move || clock.advance(hours(24 * 365 * 3)));
    app.assert_pruned().await;
    assert_eq!(app.files().len(), 2);
}

#[tokio::test]
async fn a_last_good_backup_that_was_pruned_is_not_a_backup_any_more() {
    let app = App::with_folder().await;
    assert_eq!(app.quit().await, OK);
    let path = app.fx.dir.backup_log();
    let mut log: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    log["entries"][0]["pruned_at"] = json!(T0);
    fs::write(&path, log.to_string()).unwrap();

    // Its file is back, from another Mac for example.
    let next = app.fx.runner(Arc::clone(&app.platform) as _, |_| {});
    assert!(!next.list(APP).await.unwrap()[0].verified);
    // It was made all the same: the interval counts from there.
    let status = next.status(&app.ctx).await.unwrap();
    assert_eq!(status.last_success_at, Some(T0));
    assert_eq!(next.back_up_on_quit(&app.ctx).await, Ok(Some(OK)));
    assert_eq!(next.back_up_on_quit(&app.ctx).await, Ok(Some(SKIPPED)));
    assert_eq!(app.files().len(), 2);
}

#[tokio::test]
async fn a_backup_of_a_damaged_database_does_not_replace_the_sound_one_of_its_day() {
    let app = App::with_folder().await;
    app.fx.keep_the_least(&app.ctx).await;
    for minutes in [0, 10] {
        app.at(minutes);
        assert_eq!(app.now().await, OK);
    }
    let sound = app.files();
    app.sql("PRAGMA wal_checkpoint(TRUNCATE)").await;
    let repaired = app.damage();
    app.at(20);
    assert_eq!(app.now().await, OK);
    repaired();
    let before = app.files();

    app.at(NEXT);
    assert_eq!(app.now().await, OK);
    // The older sound one only: the newer is still the sound one of that day, the last is its doubtful one.
    assert_eq!(app.pruned_entries(), 1);
    let after = app.files();
    assert!(!after.contains(&sound[0]));
    assert!(before[1..].iter().all(|file| after.contains(file)));
}

// ---- Local copies ----

const HALF_A_MINUTE: SignedDuration = SignedDuration::from_secs(30);
const MINUTE: SignedDuration = SignedDuration::from_mins(1);

impl App {
    /// The files of `snapshots/`.
    fn copies(&self) -> Vec<PathBuf> {
        self.fx.safety_copies()
    }

    fn local_record(&self) -> Value {
        let log = fs::read(self.fx.dir.backup_log()).unwrap();
        let log: Value = serde_json::from_slice(&log).unwrap();
        log["local_copy"].clone()
    }

    async fn quit_without_folder(&self) {
        assert_eq!(self.runner.back_up_on_quit(&self.ctx).await, Ok(None));
    }

    /// Writes files to `snapshots/`, as if they were older copies.
    fn plant(&self, names: &[&str]) {
        fs::create_dir_all(self.fx.dir.snapshots_dir()).unwrap();
        for name in names {
            fs::write(self.fx.dir.snapshots_dir().join(name), "old").unwrap();
        }
    }
}

fn name(path: &Path) -> &str {
    path.file_name().unwrap().to_str().unwrap()
}

#[tokio::test]
async fn a_backup_keeps_a_local_copy_of_the_same_snapshot() {
    let app = App::with_folder().await;
    app.change().await;
    assert_eq!(app.now().await, OK);
    let [copy] = &app.copies()[..] else {
        panic!("one copy")
    };
    let [file] = &app.files()[..] else {
        panic!("one file")
    };
    assert_eq!(name(copy), name(file));
    assert_eq!(fs::read(copy).unwrap(), fs::read(file).unwrap());
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(copy), 0o600);
    assert_eq!(mode(&app.fx.dir.snapshots_dir()), 0o700);
    let input = fs::File::open(copy).unwrap();
    let opened = app.fx.svc.open_backup(APP, input, None).await.unwrap();
    let record = app.local_record();
    assert_eq!(record["name"], name(copy));
    assert_eq!(record["generation"], 0);
    assert_eq!(
        record["last_change_log_id"],
        json!(opened.manifest().last_change_log_id)
    );
    drop(opened);

    // Unchanged: a second file in the folder, on demand, and no second copy.
    assert_eq!(app.now().await, OK);
    assert_eq!((app.files().len(), app.copies().len()), (2, 1));
    assert_eq!(app.fx.temp_files(), 0);
}

#[tokio::test]
async fn a_missing_local_copy_is_made_again_and_the_attempt_stays_skipped() {
    let app = App::with_folder().await;
    assert_eq!(app.quit().await, OK);
    for is_deleted in [true, false] {
        let copy = app.copies().pop().unwrap();
        if is_deleted {
            fs::remove_file(copy).unwrap();
        } else {
            fs::write(copy, "cut").unwrap();
        }
        assert_eq!(app.quit().await, SKIPPED);
        let record = app.local_record();
        let copies = app.copies();
        let new = copies.iter().find(|path| record["name"] == name(path));
        assert_eq!(fs::metadata(new.unwrap()).unwrap().len(), record["size"]);
        assert_eq!(app.quit().await, SKIPPED);
        assert_eq!(app.copies(), copies);
    }
    assert_eq!(app.files().len(), 1);

    // Even when it cannot be made.
    for copy in app.copies() {
        fs::remove_file(copy).unwrap();
    }
    app.fx.keys.set_failure(Some(KeyStoreError::Locked));
    assert_eq!(app.quit().await, SKIPPED);
    assert!(app.copies().is_empty());
}

#[tokio::test]
async fn a_failing_folder_does_not_prevent_the_local_copy() {
    let app = App::with_folder().await;
    let fake = &app.platform.fake;
    fake.set_available_space(Some(1));
    assert_eq!(app.quit().await, failed(BackupFailure::DiskFull));
    assert_eq!(app.copies().len(), 1);
    fake.set_available_space(None);

    app.change().await;
    fs::remove_dir(&app.folder).unwrap();
    for _ in 0..2 {
        assert_eq!(app.quit().await, failed(BackupFailure::FolderUnreachable));
        // Once: nothing changed since.
        assert_eq!(app.copies().len(), 2);
    }
    // The folder is back, with nothing in it.
    fs::create_dir(&app.folder).unwrap();
    assert_eq!(app.quit().await, OK);
    assert_eq!((app.files().len(), app.copies().len()), (1, 2));
}

#[tokio::test]
async fn a_folder_that_does_not_answer_does_not_delay_the_local_copy() {
    let app = App::with_folder().await;
    let (release, stuck) = channel::<()>();
    *app.platform.stuck.lock().unwrap() = Some(stuck);
    let (runner, ctx) = (app.runner.clone(), app.ctx.clone());
    let quit = tokio::spawn(async move { runner.back_up_on_quit(&ctx).await });
    tokio::time::timeout(Duration::from_secs(4), app.fx.first_safety_copy())
        .await
        .expect("before the limit of the folder");
    assert!(app.events.lock().unwrap().is_empty());
    drop(release);
    assert_eq!(quit.await.unwrap(), Ok(Some(OK)));
    assert_eq!((app.files().len(), app.copies().len()), (1, 1));
}

#[tokio::test]
async fn a_local_copy_that_cannot_be_kept_is_only_a_warning() {
    let app = App::with_folder().await;
    // As a full disk would, it stops the copy and not the snapshot.
    fs::write(app.fx.dir.snapshots_dir(), "").unwrap();
    assert_eq!(app.quit().await, OK);
    assert_eq!(app.files().len(), 1);
    assert_eq!(app.quit().await, SKIPPED);
    assert!(app.local_record().is_null());
    fs::remove_file(app.fx.dir.snapshots_dir()).unwrap();
    assert_eq!(app.quit().await, SKIPPED);
    assert_eq!(app.copies().len(), 1);
}

#[tokio::test]
async fn without_a_folder_copies_are_made_at_launch_then_every_interval_and_on_quit() {
    let app = App::new().await;
    assert_eq!(app.tick(SignedDuration::ZERO).await, None);
    assert!(app.copies().is_empty());
    assert_eq!(app.tick(HALF_A_MINUTE).await, None);
    assert_eq!(app.copies().len(), 1);
    let first = app.local_record();
    // Due, and nothing changed.
    app.tick(hours(4)).await;
    assert_eq!(app.local_record(), first);
    app.change().await;
    // From here every 5 h, counted from the last look.
    app.tick(hours(5) - MINUTE).await;
    assert_eq!(app.copies().len(), 1);
    app.tick(MINUTE).await;
    assert_eq!(app.copies().len(), 2);
    app.quit_without_folder().await;
    assert_eq!(app.copies().len(), 2);
    app.change().await;
    app.quit_without_folder().await;
    assert_eq!(app.copies().len(), 3);

    // The next launch: soon after, then a day later.
    app.change().await;
    for (later, is_copied) in [(hours(1), false), (hours(25), true)] {
        app.fx.clock.advance(later);
        let before = app.local_record();
        let next = app.fx.runner(Arc::clone(&app.platform) as _, |_| {});
        app.fx.clock.advance(HALF_A_MINUTE);
        assert_eq!(next.run_due(&app.ctx).await, Ok(None));
        assert_eq!(app.local_record() != before, is_copied);
    }
    assert!(app.log().is_empty());
    assert!(app.events.lock().unwrap().is_empty());
    let status = app.status().await;
    assert_eq!(
        (status.last_attempt, status.next_scheduled_at),
        (None, None)
    );
}

#[tokio::test]
async fn a_restore_or_another_key_makes_another_local_copy() {
    let app = App::new().await;
    app.quit_without_folder().await;
    app.sql("UPDATE maintenance SET generation = generation + 1")
        .await;
    app.quit_without_folder().await;
    assert_eq!(app.copies().len(), 2);
    assert_eq!(app.local_record()["generation"], 1);
    let key = BackupKey::generate().recovery_key_display();
    let import = app.fx.svc.import_recovery_key(APP, key).await.unwrap();
    // Nobody saved the one that the first copy made, and it still opens its files.
    assert!(import.active);
    app.quit_without_folder().await;
    let copies = app.copies();
    assert_eq!(copies.len(), 3);
    for copy in copies {
        let input = fs::File::open(copy).unwrap();
        app.fx.svc.open_backup(APP, input, None).await.unwrap();
    }
}

#[tokio::test]
async fn an_unknown_generation_is_never_current() {
    let app = App::new().await;
    app.sql("ALTER TABLE maintenance RENAME TO damaged").await;
    for copies in [1, 2] {
        app.quit_without_folder().await;
        assert_eq!(app.copies().len(), copies);
        assert!(app.local_record()["generation"].is_null());
    }
    app.sql("ALTER TABLE damaged RENAME TO maintenance").await;
    app.quit_without_folder().await;
    assert_eq!(app.copies().len(), 3);
    app.quit_without_folder().await;
    assert_eq!(app.copies().len(), 3);
    // A database in maintenance is left alone.
    app.change().await;
    app.sql("UPDATE maintenance SET state = 'restoring'").await;
    let before = app.local_record();
    app.quit_without_folder().await;
    assert_eq!(app.local_record(), before);
}

#[tokio::test]
async fn a_failing_local_copy_waits_for_the_next_interval() {
    let asked = Arc::new(AtomicU32::new(0));
    let count = Arc::clone(&asked);
    let app = App::hooked(move || _ = count.fetch_add(1, Ordering::SeqCst)).await;
    app.fx.keys.set_failure(Some(KeyStoreError::Locked));
    let asked = || asked.load(Ordering::SeqCst);
    app.tick(HALF_A_MINUTE).await;
    assert_eq!(asked(), 1);
    for _ in 0..5 {
        app.tick(MINUTE).await;
    }
    assert_eq!(asked(), 1);
    app.tick(hours(4)).await;
    assert_eq!(asked(), 2);
    app.quit_without_folder().await;
    assert_eq!(asked(), 3);
    assert!(app.copies().is_empty());
    assert!(!app.status().await.in_progress);
}

/// Runs a step whenever it is asked for its list: the first question of a copy, while there is no key.
struct HookedStore {
    keys: Arc<FakeKeyStore>,
    on_list: Box<dyn Fn() + Send + Sync>,
}

impl fmt::Debug for HookedStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HookedStore").finish_non_exhaustive()
    }
}

impl KeyStore for HookedStore {
    fn load(&self, id: &KeyId) -> Result<BackupKey, KeyStoreError> {
        self.keys.load(id)
    }
    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError> {
        self.keys.store(key)
    }
    fn list(&self) -> Result<Vec<KeyId>, KeyStoreError> {
        (self.on_list)();
        self.keys.list()
    }
    fn delete(&self, id: &KeyId) -> Result<(), KeyStoreError> {
        self.keys.delete(id)
    }
}

impl App {
    /// Started, with no folder and no key.
    async fn hooked(on_list: impl Fn() + Send + Sync + 'static) -> Self {
        let keys = Arc::new(FakeKeyStore::new());
        let store = HookedStore {
            keys: Arc::clone(&keys),
            on_list: Box::new(on_list),
        };
        Self::over(Fixture::build(
            serde_json::Map::new(),
            keys,
            Arc::new(store),
        ))
        .await
    }
}

#[tokio::test]
async fn a_backup_on_demand_waits_for_the_local_copy() {
    let (entered, is_entered) = channel();
    let (open, is_open) = channel::<()>();
    let gate = Mutex::new(Some((entered, is_open)));
    let app = App::hooked(move || {
        let gate = gate.lock().unwrap().take();
        if let Some((entered, is_open)) = gate {
            entered.send(()).unwrap();
            let _ = is_open.recv();
        }
    })
    .await;
    app.fx.clock.advance(HALF_A_MINUTE);
    let (runner, ctx) = (app.runner.clone(), app.ctx.clone());
    let copying = tokio::spawn(async move { runner.run_due(&ctx).await });
    heard(is_entered).await;
    // It goes on without its caller.
    copying.abort();
    assert!(copying.await.unwrap_err().is_cancelled());
    assert!(!app.status().await.in_progress);
    app.choose(&app.folder).await.unwrap();
    assert!(!app.status().await.in_progress);
    // Nothing else starts, nor waits.
    assert_eq!(app.tick(hours(5)).await, None);
    assert!(!app.status().await.in_progress);

    let mut now = std::pin::pin!(app.runner.back_up_now(&app.ctx));
    let waits = tokio::time::timeout(Duration::from_millis(100), &mut now).await;
    assert!(waits.is_err());
    assert!(app.status().await.in_progress);
    let second = app.runner.back_up_now(&app.ctx).await;
    assert_eq!(second, Err(IN_PROGRESS));
    // What it finds after the wait counts.
    let other = app.fx.folder("other");
    app.choose(&other).await.unwrap();
    app.sql("UPDATE maintenance SET generation = 7").await;
    drop(open);
    assert_eq!(now.await, Ok(OK));
    assert_eq!((app.files().len(), files(&other).len()), (0, 1));
    assert_eq!(app.log()[0]["generation"], 7);
    assert_eq!(app.copies().len(), 2);
    assert!(!app.status().await.in_progress);
}

#[tokio::test]
async fn the_three_newest_copies_are_kept_and_the_others_left_alone() {
    let app = App::new().await;
    let others = [
        "pre-migration-v1-to-v2-20200101-000000.harvey-backup",
        "pre-restore-20200101-000000.harvey-backup",
        "harvey-20200101-000000.harvey-backup",
    ];
    app.plant(&others);
    let mut made = Vec::new();
    for _ in 0..5 {
        app.fx.clock.advance(MINUTE);
        app.change().await;
        app.quit_without_folder().await;
        made.push(app.local_record()["name"].as_str().unwrap().to_owned());
    }
    let mut want: Vec<_> = others.map(str::to_owned).to_vec();
    want.extend_from_slice(&made[2..]);
    want.sort();
    let kept = || {
        app.copies()
            .iter()
            .map(|p| name(p).to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(kept(), want);

    // Set back: the new one has the oldest name, and stays.
    app.fx.clock.advance(-hours(48));
    app.change().await;
    app.quit_without_folder().await;
    let new = app.local_record()["name"].as_str().unwrap().to_owned();
    assert!(new < made[0]);
    want.retain(|name| *name != made[2]);
    want.push(new);
    want.sort();
    assert_eq!(kept(), want);
}

#[tokio::test]
async fn no_copy_is_deleted_while_the_live_database_is_damaged() {
    let app = App::new().await;
    app.plant(&[
        "Harvey-20200101-000000.harvey-backup",
        "Harvey-20200102-000000.harvey-backup",
        "Harvey-20200103-000000.harvey-backup",
    ]);
    app.sql("PRAGMA wal_checkpoint(TRUNCATE)").await;
    let repair = app.damage();
    app.quit_without_folder().await;
    assert_eq!(app.copies().len(), 4);
    // The contract: without a folder, the status says nothing.
    let integrity = app.status().await.live_db_integrity;
    assert_eq!(integrity, LiveDbIntegrity::Unknown);

    repair();
    app.change().await;
    app.quit_without_folder().await;
    // The new one, two of the planted ones and the doubtful one.
    assert_eq!(app.copies().len(), 4);
}

impl App {
    /// A change, then a copy of it a minute later. Returns its name.
    async fn copy_a_change(&self) -> String {
        self.fx.clock.advance(MINUTE);
        self.change().await;
        self.quit_without_folder().await;
        self.local_record()["name"].as_str().unwrap().to_owned()
    }

    /// A copy made while the live database is damaged, repaired just after.
    async fn doubtful_copy(&self) -> String {
        self.fx.clock.advance(MINUTE);
        self.change().await;
        self.sql("PRAGMA wal_checkpoint(TRUNCATE)").await;
        let repair = self.damage();
        self.quit_without_folder().await;
        repair();
        self.local_record()["name"].as_str().unwrap().to_owned()
    }

    fn assert_copies(&self, want: &[&String]) {
        let mut want: Vec<&str> = want.iter().map(|name| name.as_str()).collect();
        want.sort_unstable();
        assert_eq!(
            self.copies().iter().map(|p| name(p)).collect::<Vec<_>>(),
            want
        );
    }

    fn recorded_as_doubtful(&self) -> Value {
        let log = fs::read(self.fx.dir.backup_log()).unwrap();
        serde_json::from_slice::<Value>(&log).unwrap()["doubtful_copies"].clone()
    }
}

#[tokio::test]
async fn sound_copies_from_before_a_damage_stay_after_the_repair() {
    let app = App::new().await;
    let (s1, s2, s3) = (
        app.copy_a_change().await,
        app.copy_a_change().await,
        app.copy_a_change().await,
    );
    let d1 = app.doubtful_copy().await;
    let d2 = app.doubtful_copy().await;
    app.assert_copies(&[&s1, &s2, &s3, &d1, &d2]);
    assert_eq!(app.recorded_as_doubtful(), json!([d1, d2]));

    let n1 = app.copy_a_change().await;
    app.assert_copies(&[&s2, &s3, &n1, &d2]);
    // Trimmed with the file.
    assert_eq!(app.recorded_as_doubtful(), json!([d2]));
    let n2 = app.copy_a_change().await;
    app.assert_copies(&[&s3, &n1, &n2, &d2]);
    let n3 = app.copy_a_change().await;
    app.assert_copies(&[&n1, &n2, &n3, &d2]);
}

#[tokio::test]
async fn with_a_lost_log_every_copy_counts_as_sound() {
    let app = App::new().await;
    let s1 = app.copy_a_change().await;
    let s2 = app.copy_a_change().await;
    let d1 = app.doubtful_copy().await;
    app.assert_copies(&[&s1, &s2, &d1]);
    fs::remove_file(app.fx.dir.backup_log()).unwrap();
    let next = app.fx.runner(Arc::clone(&app.platform) as _, |_| {});
    app.fx.clock.advance(MINUTE);
    app.change().await;
    assert_eq!(next.back_up_on_quit(&app.ctx).await, Ok(None));
    let n1 = app.local_record()["name"].as_str().unwrap().to_owned();
    app.assert_copies(&[&s2, &d1, &n1]);
}

/// The onboarding and the dashboard: from the settings and the log, without looking at the folder.
#[tokio::test]
async fn the_dashboard_section_and_the_setup_do_not_look_at_the_folder() {
    let app = App::new().await;
    let section = || async { app.runner.dashboard_section(&app.ctx).await.unwrap() };
    let setup = || async { app.runner.setup(APP).await.unwrap() };
    assert_eq!(setup().await, BackupSetup::default());
    assert_eq!(
        section().await,
        BackupSection {
            alert: Some(DashboardBackupAlert::FolderNotSet),
            last_success_at: None,
            last_attempt_failed: false,
            recovery_key_saved: false,
            encrypted: true,
        }
    );

    app.choose(&app.folder).await.unwrap();
    assert_eq!(app.now().await, OK);
    app.fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
    let both = BackupSetup {
        folder_set: true,
        key_saved: true,
    };
    assert_eq!(setup().await, both);
    let healthy = section().await;
    assert_eq!(
        (
            healthy.alert,
            healthy.last_success_at,
            healthy.recovery_key_saved
        ),
        (None, Some(T0), true)
    );

    // Gone: for `status` to say.
    fs::rename(&app.folder, app.fx.root.path().join("away")).unwrap();
    assert_eq!(section().await, healthy);
    app.fx.clock.advance(hours(49));
    app.now().await;
    for _ in 0..6 {
        app.tick(SignedDuration::from_mins(1)).await;
    }
    let late = section().await;
    assert_eq!(
        (late.alert, late.last_attempt_failed),
        (Some(DashboardBackupAlert::Stale), true)
    );

    let mcp = app.ctx.with_actor(Actor::mcp());
    assert!(app.runner.dashboard_section(&mcp).await.is_err());
    assert!(app.runner.setup(Actor::mcp()).await.is_err());
}
