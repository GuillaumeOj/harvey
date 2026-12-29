//! A [`BackupService`] on a temp directory, a fake key store and in-memory device settings.

#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use harvey_core::backup::{
    BackupOutcome, BackupRunner, BackupService, DestinationPlatform, FakeKeyStore, KeyStore,
    KeyStoreError,
};
use harvey_core::migrate::testing::migrated_to;
use harvey_core::settings::{DeviceStore, REGISTRY, SettingsService};
use harvey_core::{Actor, CoreError, Db, FakeClock, UtcInstant};
use harvey_db::paths::{Channel, Env, Os, resolve_local_with};
use harvey_db::{DataDir, MIGRATIONS};
use serde_json::{Map, Value, json};
use tempfile::TempDir;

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

pub struct Fixture {
    pub root: TempDir,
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
        let root = tempfile::tempdir().unwrap();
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
        let env = Env {
            data_dir: None,
            local_dir: Some(self.root.path().join("local").into()),
        };
        let local = resolve_local_with(&env, Path::new("/"), Channel::Dev, Os::Other).unwrap();
        BackupRunner::new(self.svc.clone(), platform, local, on_finished)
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
}

pub fn active(id: &str) -> Map<String, Value> {
    Map::from_iter([(KEY_REF.to_owned(), json!(id))])
}
