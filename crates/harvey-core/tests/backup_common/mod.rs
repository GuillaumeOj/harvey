//! A [`BackupService`] on a temp directory, a fake key store and in-memory device settings.

#![allow(dead_code)]

use std::fmt;
use std::io::Write;
use std::os::unix::fs::FileExt;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use harvey_backup::{
    CoordinatedWrite, CoordinationError, DownloadState, FakePlatform, FolderKind, ResolvedBookmark,
};
use harvey_core::backup::{
    BackupEvent, BackupOutcome, BackupRunner, BackupService, DestinationPlatform, FakeKeyStore,
    KeyStore, KeyStoreError,
};
use harvey_core::migrate::testing::migrated_to;
use harvey_core::settings::{
    BACKUP_RETENTION_ALL_HOURS, BACKUP_RETENTION_DAILY_DAYS, BACKUP_RETENTION_MONTHLY_MONTHS,
    DeviceStore, REGISTRY, SettingsService,
};
use harvey_core::{Actor, CoreError, Ctx, Db, FakeClock, UtcInstant};
use harvey_db::{DataDir, LocalDir, MIGRATIONS};
use serde_json::{Map, Value, json};
use tempfile::TempDir;
use tracing_subscriber::fmt::MakeWriter;

pub const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);
pub const T1: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_001_000);
pub const APP: Actor = Actor::app();
pub const KEY_REF: &str = "backup.key_ref";
pub const SAVED_AT: &str = "backup.recovery_key_saved_at";

/// Every way a key store refuses, as opposed to having no key.
pub const REFUSALS: [KeyStoreError; 3] = [
    KeyStoreError::AccessDenied,
    KeyStoreError::Locked,
    KeyStoreError::Other { code: -25_300 },
];

/// `local.json` in memory, with the history of its saves.
#[derive(Default)]
pub struct Device {
    pub values: Mutex<Map<String, Value>>,
    pub saves: Mutex<Vec<Map<String, Value>>>,
    /// The save that sets this key to a value (not `null`) fails.
    pub refuse: Mutex<Option<&'static str>>,
}

impl DeviceStore for Device {
    fn load(&self, _: UtcInstant) -> Result<Map<String, Value>, CoreError> {
        Ok(self.values.lock().unwrap().clone())
    }

    fn save(&self, values: &Map<String, Value>) -> Result<(), CoreError> {
        let mut stored = self.values.lock().unwrap();
        if let Some(key) = *self.refuse.lock().unwrap()
            && values.get(key).is_some_and(|v| !v.is_null())
            && values.get(key) != stored.get(key)
        {
            return Err(CoreError::Storage);
        }
        stored.clone_from(values);
        self.saves.lock().unwrap().push(values.clone());
        Ok(())
    }
}

/// A directory of this test, deleted at the end, or the one of the process that started this one.
pub enum Root {
    Own(TempDir),
    Given(PathBuf),
}

impl Root {
    pub fn path(&self) -> &Path {
        match self {
            Self::Own(dir) => dir.path(),
            Self::Given(path) => path,
        }
    }
}

pub struct Fixture {
    pub root: Root,
    pub dir: DataDir,
    pub keys: Arc<FakeKeyStore>,
    pub device: Arc<Device>,
    pub clock: FakeClock,
    pub settings: Arc<SettingsService>,
    pub svc: BackupService,
}

impl Fixture {
    pub fn new() -> Self {
        Self::with_settings(Map::new())
    }

    pub fn with_settings(values: Map<String, Value>) -> Self {
        let keys = Arc::new(FakeKeyStore::new());
        Self::build(values, Arc::clone(&keys), keys)
    }

    /// The service uses `store`, which is `keys` or something around it.
    pub fn build(
        values: Map<String, Value>,
        keys: Arc<FakeKeyStore>,
        store: Arc<dyn KeyStore>,
    ) -> Self {
        let root = Root::Own(tempfile::tempdir().unwrap());
        Self::build_in(root, values, keys, store)
    }

    /// Over the directory of another process.
    pub fn at(root: &Path) -> Self {
        let keys = Arc::new(FakeKeyStore::new());
        let root = Root::Given(root.to_owned());
        Self::build_in(root, Map::new(), Arc::clone(&keys), keys)
    }

    fn build_in(
        root: Root,
        values: Map<String, Value>,
        keys: Arc<FakeKeyStore>,
        store: Arc<dyn KeyStore>,
    ) -> Self {
        let dir = DataDir::from_path(root.path().join("Harvey")).unwrap();
        let device = Arc::new(Device {
            values: Mutex::new(values),
            ..Device::default()
        });
        let clock = FakeClock::new(T0);
        let settings = Arc::new(SettingsService::new(&REGISTRY, Arc::clone(&device) as _));
        let svc = BackupService::new(
            dir.clone(),
            store,
            Arc::clone(&settings),
            Arc::new(clock.clone()),
            "0.1.0",
        );
        Self {
            root,
            dir,
            keys,
            device,
            clock,
            settings,
            svc,
        }
    }

    pub async fn migrated(&self, version: u32) -> Db {
        migrated_to(self.dir.clone(), version, MIGRATIONS)
            .await
            .unwrap()
    }

    /// The runner that the app would start now.
    pub fn runner(
        &self,
        platform: Arc<dyn DestinationPlatform>,
        on_finished: impl Fn(BackupOutcome) + Send + Sync + 'static,
    ) -> BackupRunner {
        let local = LocalDir::from_path(self.root.path().join("local")).unwrap();
        BackupRunner::new(self.svc.clone(), platform, local, move |event| {
            if let BackupEvent::Finished(outcome) = event {
                on_finished(outcome);
            }
        })
    }

    /// The shortest retention: one hour, one day, one month.
    pub async fn keep_the_least(&self, ctx: &Ctx) {
        for setting in [
            BACKUP_RETENTION_ALL_HOURS,
            BACKUP_RETENTION_DAILY_DAYS,
            BACKUP_RETENTION_MONTHLY_MONTHS,
        ] {
            let set = self.settings.update_internal(ctx, setting, 1);
            set.await.unwrap();
        }
    }

    /// A new folder of the user's, next to the data directory.
    pub fn folder(&self, name: &str) -> PathBuf {
        let folder = self.root.path().join(name);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    pub fn stored(&self, key: &str) -> Value {
        let values = self.device.values.lock().unwrap();
        values.get(key).cloned().unwrap_or(Value::Null)
    }

    pub fn temp_files(&self) -> usize {
        std::fs::read_dir(self.dir.tmp_dir()).map_or(0, Iterator::count)
    }

    /// Damages the live database, checkpointed, so that `integrity_check` sees it and a copy does not carry it over: the
    /// freelist count of its header. Returns what repairs it.
    pub fn damage(&self) -> impl FnOnce() + use<> {
        let database = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(self.dir.database())
            .unwrap();
        let mut sound = [0; 4];
        database.read_exact_at(&mut sound, 36).unwrap();
        database.write_all_at(&7u32.to_be_bytes(), 36).unwrap();
        move || database.write_all_at(&sound, 36).unwrap()
    }

    /// Waits until `snapshots/` has a file. The caller sets the limit.
    pub async fn first_safety_copy(&self) {
        while self.safety_copies().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// The files of `snapshots/`, sorted by name.
    pub fn safety_copies(&self) -> Vec<PathBuf> {
        let mut files: Vec<PathBuf> = std::fs::read_dir(self.dir.snapshots_dir())
            .map(|dir| dir.map(|e| e.unwrap().path()).collect())
            .unwrap_or_default();
        files.sort();
        files
    }
}

pub type Step = Box<dyn FnOnce() + Send>;

/// [`FakePlatform`], with bookmarks that the test holds back, writes that panic, and steps around the next coordinated
/// write. An attempt has one for the new backup, then one for the deletions.
#[derive(Default)]
pub struct Platform {
    pub fake: FakePlatform,
    /// The next bookmark waits for it.
    pub stuck: Mutex<Option<Receiver<()>>>,
    pub panics: Mutex<bool>,
    pub before_next: Mutex<Option<Step>>,
    pub after_next: Mutex<Option<Step>>,
}

impl fmt::Debug for Platform {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Platform").finish_non_exhaustive()
    }
}

/// Not held while it runs: a step may set the next one.
fn run(step: &Mutex<Option<Step>>) {
    let step = step.lock().unwrap().take();
    if let Some(step) = step {
        step();
    }
}

impl DestinationPlatform for Platform {
    fn coordinate_writing(
        &self,
        folder: &Path,
        limit: Duration,
        write: CoordinatedWrite<'_>,
    ) -> Result<(), CoordinationError> {
        assert!(!*self.panics.lock().unwrap(), "expected by the test");
        run(&self.before_next);
        let written = self.fake.coordinate_writing(folder, limit, write);
        run(&self.after_next);
        written
    }
    fn create_bookmark(&self, folder: &Path) -> Option<Vec<u8>> {
        self.fake.create_bookmark(folder)
    }
    fn resolve_bookmark(&self, bookmark: &[u8]) -> Option<ResolvedBookmark> {
        let stuck = self.stuck.lock().unwrap().take();
        if let Some(stuck) = stuck {
            let _ = stuck.recv();
        }
        self.fake.resolve_bookmark(bookmark)
    }
    fn available_space(&self, folder: &Path) -> Option<u64> {
        self.fake.available_space(folder)
    }
    fn folder_kind(&self, folder: &Path) -> FolderKind {
        self.fake.folder_kind(folder)
    }
    fn icloud_drive(&self) -> Option<PathBuf> {
        self.fake.icloud_drive()
    }
    fn download_state(&self, file: &Path) -> DownloadState {
        self.fake.download_state(file)
    }
}

pub fn active(id: &str) -> Map<String, Value> {
    Map::from_iter([(KEY_REF.to_owned(), json!(id))])
}

/// What every thread logs, at every level.
#[derive(Clone, Default)]
pub struct Logs(Arc<Mutex<Vec<u8>>>);

impl Write for Logs {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for Logs {
    type Writer = Self;
    fn make_writer(&'a self) -> Self {
        self.clone()
    }
}

impl Logs {
    /// Once per process.
    pub fn capture() -> Self {
        let logs = Logs::default();
        tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_ansi(false)
            .with_writer(logs.clone())
            .init();
        logs
    }

    pub fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }
}

pub fn assert_none_printed(printed: &[String], forbidden: &[&str]) {
    for text in printed {
        for (i, f) in forbidden.iter().enumerate() {
            // Not printed on failure: it would leak it.
            assert!(!text.contains(f), "forbidden text {i} was printed");
        }
    }
}

/// Waits for what a held step sends when it starts.
pub async fn heard(is_entered: Receiver<()>) {
    tokio::task::spawn_blocking(move || is_entered.recv().unwrap())
        .await
        .unwrap();
}
