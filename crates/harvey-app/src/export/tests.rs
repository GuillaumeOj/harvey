//! The flow, over scripted panels and a real database.

use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use harvey_core::migrate::{self, NoopHooks};
use harvey_core::{Actor, Db, SystemClock};
use harvey_db::maintenance::MaintenanceGuard;
use harvey_db::{DataDir, DbConfig, LATEST_SCHEMA_VERSION, ManagedDb, OpenRole};
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::sync::Notify;

use super::*;
use crate::test_support::restore_guard;

/// Panels that answer from a list, one probe answer for every folder, and a Finder that remembers.
#[derive(Clone, Default)]
struct Script(Arc<Inner>);

#[derive(Default)]
struct Inner {
    /// Each panel's answer: the folder, or `None` to cancel.
    picks: Mutex<VecDeque<Option<PathBuf>>>,
    requests: Mutex<Vec<PanelRequest>>,
    ubiquitous: AtomicBool,
    /// When set, a panel stays open until `close`.
    hold: AtomicBool,
    opened: Notify,
    close: Notify,
    revealed: Mutex<Vec<PathBuf>>,
}

impl DestinationPicker for Script {
    fn pick(&self, request: PanelRequest) -> PickFuture<'_> {
        Box::pin(async move {
            self.0.requests.lock().unwrap().push(request.clone());
            self.0.opened.notify_one();
            if self.0.hold.load(Ordering::SeqCst) {
                self.0.close.notified().await;
            }
            let folder = self.0.picks.lock().unwrap().pop_front().expect("a pick");
            Ok(folder.map(|folder| match request.format {
                ExportFormat::Json => folder.join("mon export.json"),
                ExportFormat::Csv => folder,
            }))
        })
    }
}

impl CloudProbe for Script {
    fn home(&self) -> Option<PathBuf> {
        Some("/nonexistent/home".into())
    }

    fn is_ubiquitous(&self, _: &Path) -> Option<bool> {
        Some(self.0.ubiquitous.load(Ordering::SeqCst))
    }
}

impl Revealer for Script {
    fn reveal(&self, path: &Path) -> Result<(), AppError> {
        self.0.revealed.lock().unwrap().push(path.to_owned());
        Ok(())
    }
}

struct Env {
    _tmp: TempDir,
    /// Where the exports go, symlinks followed.
    out: PathBuf,
    ctx: Ctx,
    db: AppDb,
    script: Script,
    exporter: Exporter,
}

impl Env {
    async fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let out = tmp.path().canonicalize().unwrap().join("out");
        std::fs::create_dir(&out).unwrap();
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let config = DbConfig::new(
            dir,
            OpenRole::App {
                latest_version: LATEST_SCHEMA_VERSION,
            },
        );
        let db = Db::open(config.clone()).await.unwrap();
        migrate::run(&db, &NoopHooks).await.unwrap();
        let script = Script::default();
        Self {
            _tmp: tmp,
            out,
            ctx: Ctx::new(Arc::new(db), Arc::new(SystemClock), Actor::app()),
            db: AppDb::new(
                ManagedDb::open(config).await.unwrap(),
                Arc::new(SystemClock),
            ),
            exporter: Exporter::new(script.clone()),
            script,
        }
    }

    fn will_pick(&self, folder: Option<&Path>) {
        let folder = folder.map(Path::to_owned);
        self.script.0.picks.lock().unwrap().push_back(folder);
    }

    fn synced(&self, ubiquitous: bool) {
        self.script.0.ubiquitous.store(ubiquitous, Ordering::SeqCst);
    }

    fn panels(&self) -> usize {
        self.script.0.requests.lock().unwrap().len()
    }

    async fn export(&self, format: ExportFormat, confirm: bool) -> Result<ExportOutcome, AppError> {
        self.export_with(format, confirm, |_| {}).await
    }

    async fn export_with(
        &self,
        format: ExportFormat,
        confirm: bool,
        emit: impl FnMut(ExportProgress) + Send,
    ) -> Result<ExportOutcome, AppError> {
        let session = Session {
            db: &self.db,
            app_version: "0.1.0",
        };
        self.exporter.export(session, format, confirm, emit).await
    }

    fn files(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(&self.out)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    async fn maintenance(&self) -> MaintenanceGuard {
        restore_guard(self.ctx.db()).await
    }
}

const ICLOUD: ExportOutcome = ExportOutcome::NeedsConfirmation {
    reason: SyncReason::Icloud,
};

fn nothing_to_confirm() -> AppError {
    AppError::conflict("export.nothing_to_confirm")
}

#[tokio::test]
async fn json_goes_to_the_picked_file() {
    let env = Env::new().await;
    env.will_pick(Some(&env.out));
    let mut events = Vec::new();
    let outcome = env
        .export_with(ExportFormat::Json, false, |p| events.push(p))
        .await
        .unwrap();
    let ExportOutcome::Done { tables, rows } = outcome else {
        panic!("{outcome:?}");
    };
    assert_eq!(env.files(), ["mon export.json"]);
    let text = std::fs::read_to_string(env.out.join("mon export.json")).unwrap();
    let export: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(export["tables"].as_object().unwrap().len(), tables as usize);
    assert_eq!(export["app_version"], "0.1.0");
    assert_eq!(
        events[0],
        ExportProgress {
            done: 0,
            total: rows
        }
    );
}

#[tokio::test]
async fn csv_goes_to_a_new_folder_in_the_picked_one() {
    let env = Env::new().await;
    env.will_pick(Some(&env.out));
    let outcome = env.export(ExportFormat::Csv, false).await.unwrap();
    assert!(matches!(outcome, ExportOutcome::Done { .. }));
    let request = env.script.0.requests.lock().unwrap()[0].clone();
    assert_eq!(env.files(), [request.name.as_str()]);
    assert!(env.out.join(request.name).join("manifest.json").is_file());
}

#[tokio::test]
async fn a_cancelled_panel_writes_nothing() {
    let env = Env::new().await;
    env.will_pick(None);
    assert_eq!(
        env.export(ExportFormat::Json, false).await,
        Ok(ExportOutcome::Cancelled)
    );
    assert!(env.files().is_empty());
    assert_eq!(env.exporter.reveal().await, Err(AppError::NotFound));
}

#[tokio::test]
async fn a_synced_destination_is_written_once_confirmed_without_a_second_panel() {
    let env = Env::new().await;
    env.synced(true);
    env.will_pick(Some(&env.out));
    let mut events = 0;
    let first = env
        .export_with(ExportFormat::Json, false, |_| events += 1)
        .await;
    assert_eq!(first, Ok(ICLOUD));
    assert_eq!(events, 0, "no progress before the confirmation");
    assert!(env.files().is_empty());

    let confirmed = env.export(ExportFormat::Json, true).await.unwrap();
    assert!(matches!(confirmed, ExportOutcome::Done { .. }));
    assert_eq!(env.files(), ["mon export.json"]);
    assert_eq!(env.panels(), 1);
    // The destination is used once.
    assert_eq!(
        env.export(ExportFormat::Json, true).await,
        Err(nothing_to_confirm())
    );
}

#[tokio::test]
async fn only_a_file_that_was_there_at_the_pick_is_replaced() {
    let env = Env::new().await;
    env.synced(true);
    let file = env.out.join("mon export.json");
    env.will_pick(Some(&env.out));
    assert_eq!(env.export(ExportFormat::Json, false).await, Ok(ICLOUD));
    // Synced from another Mac while the warning is on screen: the panel never asked about it.
    std::fs::write(&file, "other").unwrap();
    env.export(ExportFormat::Json, true).await.unwrap();
    assert_eq!(env.files(), ["mon export-2.json", "mon export.json"]);
    assert_eq!(std::fs::read(&file).unwrap(), b"other");

    // Picked again, now that it exists: the panel asked.
    env.will_pick(Some(&env.out));
    assert_eq!(env.export(ExportFormat::Json, false).await, Ok(ICLOUD));
    env.export(ExportFormat::Json, true).await.unwrap();
    assert_eq!(env.files(), ["mon export-2.json", "mon export.json"]);
    assert_ne!(std::fs::read(&file).unwrap(), b"other");
}

#[tokio::test]
async fn a_confirmation_needs_a_destination_of_the_same_format() {
    let env = Env::new().await;
    assert_eq!(
        env.export(ExportFormat::Json, true).await,
        Err(nothing_to_confirm())
    );
    env.synced(true);
    env.will_pick(Some(&env.out));
    assert_eq!(env.export(ExportFormat::Json, false).await, Ok(ICLOUD));
    assert_eq!(
        env.export(ExportFormat::Csv, true).await,
        Err(nothing_to_confirm())
    );
    assert!(env.files().is_empty());
}

#[tokio::test]
async fn a_new_panel_forgets_the_kept_destination() {
    let env = Env::new().await;
    env.synced(true);
    env.will_pick(Some(&env.out));
    env.will_pick(None);
    assert_eq!(env.export(ExportFormat::Json, false).await, Ok(ICLOUD));
    assert_eq!(
        env.export(ExportFormat::Json, false).await,
        Ok(ExportOutcome::Cancelled)
    );
    assert_eq!(
        env.export(ExportFormat::Json, true).await,
        Err(nothing_to_confirm())
    );
}

#[tokio::test]
async fn a_second_export_is_refused_while_the_first_one_is_busy() {
    let env = Env::new().await;
    env.script.0.hold.store(true, Ordering::SeqCst);
    env.will_pick(Some(&env.out));
    let second = async {
        env.script.0.opened.notified().await;
        for confirm in [false, true] {
            assert_eq!(
                env.export(ExportFormat::Json, confirm).await,
                Err(AppError::conflict("export.in_progress"))
            );
        }
        env.script.0.close.notify_one();
    };
    let (first, ()) = tokio::join!(env.export(ExportFormat::Json, false), second);
    assert!(matches!(first, Ok(ExportOutcome::Done { .. })));
    assert_eq!(env.panels(), 1);

    // Free again.
    env.script.0.hold.store(false, Ordering::SeqCst);
    env.will_pick(None);
    assert_eq!(
        env.export(ExportFormat::Json, false).await,
        Ok(ExportOutcome::Cancelled)
    );
}

#[tokio::test]
async fn maintenance_refuses_an_export_before_the_panel_and_at_the_confirmation() {
    let env = Env::new().await;
    env.synced(true);
    env.will_pick(Some(&env.out));
    assert_eq!(env.export(ExportFormat::Json, false).await, Ok(ICLOUD));

    let guard = env.maintenance().await;
    assert_eq!(
        env.export(ExportFormat::Json, true).await,
        Err(AppError::Maintenance)
    );
    assert_eq!(
        env.export(ExportFormat::Json, false).await,
        Err(AppError::Maintenance)
    );
    assert_eq!(env.panels(), 1);
    guard.finish().await.unwrap();
    assert!(env.files().is_empty());
    // The refusals did not use up the destination: the confirmation works now.
    let outcome = env.export(ExportFormat::Json, true).await;
    assert!(
        matches!(outcome, Ok(ExportOutcome::Done { .. })),
        "{outcome:?}"
    );
}

#[tokio::test]
async fn maintenance_that_starts_behind_the_panel_refuses_the_export() {
    let env = Env::new().await;
    env.script.0.hold.store(true, Ordering::SeqCst);
    env.will_pick(Some(&env.out));
    let hold = async {
        env.script.0.opened.notified().await;
        let guard = env.maintenance().await;
        env.script.0.close.notify_one();
        guard
    };
    let (outcome, guard) = tokio::join!(env.export(ExportFormat::Json, false), hold);
    assert_eq!(outcome, Err(AppError::Maintenance));
    guard.finish().await.unwrap();
    assert!(env.files().is_empty());
}

/// The export reads the database of after the panel, not the connections the command started with.
#[tokio::test]
async fn a_maintenance_that_ends_behind_the_panel_does_not_stop_the_export() {
    let env = Env::new().await;
    env.script.0.hold.store(true, Ordering::SeqCst);
    env.will_pick(Some(&env.out));
    let hold = async {
        env.script.0.opened.notified().await;
        env.maintenance().await.finish().await.unwrap();
        env.db.managed().close().await;
        env.script.0.close.notify_one();
    };
    let (outcome, ()) = tokio::join!(env.export(ExportFormat::Json, false), hold);
    assert!(
        matches!(outcome, Ok(ExportOutcome::Done { .. })),
        "{outcome:?}"
    );
}

#[tokio::test]
async fn a_missing_folder_is_not_writable_and_frees_the_exporter() {
    let env = Env::new().await;
    let absent = env.out.join("absent");
    for format in [ExportFormat::Json, ExportFormat::Csv] {
        env.will_pick(Some(&absent));
        assert_eq!(env.export(format, false).await, Err(not_writable()));
    }
    // Gone between the pick and the confirmation: the target reports it.
    std::fs::create_dir(&absent).unwrap();
    env.synced(true);
    env.will_pick(Some(&absent));
    assert_eq!(env.export(ExportFormat::Csv, false).await, Ok(ICLOUD));
    std::fs::remove_dir(&absent).unwrap();
    assert_eq!(
        env.export(ExportFormat::Csv, true).await,
        Err(not_writable())
    );
}

#[tokio::test]
async fn a_symlinked_destination_is_checked_and_written_where_it_points() {
    let env = Env::new().await;
    let link = env.out.parent().unwrap().join("link");
    std::os::unix::fs::symlink(&env.out, &link).unwrap();
    env.synced(true);
    env.will_pick(Some(&link));
    assert_eq!(env.export(ExportFormat::Json, false).await, Ok(ICLOUD));
    // Pointing the link elsewhere changes nothing: the confirmed folder is the checked one.
    std::fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink("/nonexistent", &link).unwrap();
    env.export(ExportFormat::Json, true).await.unwrap();
    assert_eq!(env.files(), ["mon export.json"]);
}

#[tokio::test]
async fn quitting_stops_the_running_export_and_leaves_no_file() {
    let env = Env::new().await;
    // Nothing runs yet.
    env.exporter.abort_running();
    for format in [ExportFormat::Json, ExportFormat::Csv] {
        env.will_pick(Some(&env.out));
        let outcome = env
            .export_with(format, false, |_| env.exporter.abort_running())
            .await;
        assert_eq!(outcome, Err(AppError::Storage), "{format:?}");
        assert!(env.files().is_empty(), "{format:?}");
    }
    // A complete export stays.
    env.will_pick(Some(&env.out));
    env.export(ExportFormat::Json, false).await.unwrap();
    env.exporter.abort_running();
    assert_eq!(env.files(), ["mon export.json"]);
}

#[tokio::test]
async fn reveal_shows_the_last_export_until_it_is_moved() {
    let env = Env::new().await;
    env.will_pick(Some(&env.out));
    env.export(ExportFormat::Json, false).await.unwrap();
    // A failed export does not replace it.
    env.will_pick(Some(&env.out.join("absent")));
    assert!(env.export(ExportFormat::Csv, false).await.is_err());

    let file = env.out.join("mon export.json");
    assert_eq!(env.exporter.reveal().await, Ok(()));
    assert_eq!(*env.script.0.revealed.lock().unwrap(), [file.as_path()]);
    std::fs::remove_file(file).unwrap();
    assert_eq!(env.exporter.reveal().await, Err(AppError::NotFound));
    assert_eq!(env.script.0.revealed.lock().unwrap().len(), 1);
}

#[test]
fn progress_is_sent_at_once_then_every_100_ms() {
    let mut throttle = Throttle::default();
    let start = Instant::now();
    let admitted: Vec<u64> = [0, 1, 99, 100, 150, 199, 200, 1000]
        .into_iter()
        .filter(|ms| throttle.admits(start + Duration::from_millis(*ms)))
        .collect();
    assert_eq!(admitted, [0, 100, 200, 1000]);
}

#[test]
fn outcomes_serialize_the_contract() {
    for (outcome, expected) in [
        (ExportOutcome::Cancelled, json!({ "status": "cancelled" })),
        (
            ICLOUD,
            json!({ "status": "needs_confirmation", "reason": "icloud" }),
        ),
        (
            ExportOutcome::NeedsConfirmation {
                reason: SyncReason::SyncedFolder,
            },
            json!({ "status": "needs_confirmation", "reason": "synced_folder" }),
        ),
        (
            ExportOutcome::Done { tables: 2, rows: 3 },
            json!({ "status": "done", "tables": 2, "rows": 3 }),
        ),
    ] {
        assert_eq!(serde_json::to_value(outcome).unwrap(), expected);
    }
}

#[test]
fn the_platform_exporter_is_built_from_an_app() {
    let app = tauri::test::mock_app();
    let exporter = Exporter::platform(app.handle());
    assert_eq!(format!("{exporter:?}"), "Exporter { .. }");
}
