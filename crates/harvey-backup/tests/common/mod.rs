#![allow(dead_code)]

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::sync::Arc;

use harvey_backup::{
    BackupError, BackupKey, Destination, DestinationError, EncryptedBackup, FakePlatform,
    KeySource, Snapshot, VerifiedSnapshot,
};
use harvey_db::paths::{Channel, Env, Os, resolve_local_with};
use harvey_db::time::FakeClock;
use harvey_db::{DataDir, Db, MIGRATIONS};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, Executor, SqliteConnection};
use tempfile::TempDir;

pub const NO_MATCHING_KEY: BackupError =
    BackupError::DecryptFailed(harvey_backup::DecryptFailure::NoMatchingKey);
pub const DAMAGED: BackupError = BackupError::DecryptFailed(harvey_backup::DecryptFailure::Damaged);
pub const VERSION: &str = "0.1.0";
pub const NOW: &str = "2026-12-01T09:30:45.123Z";
/// A value stored in the test rows: it must never show up in clear anywhere.
pub const CLIENT: &str = "Jeanne Dupont";

/// A data directory with a migrated Harvey database, held open as the app holds it.
pub struct Fixture {
    pub root: TempDir,
    pub dir: DataDir,
    pub db: Db,
}

impl Fixture {
    pub async fn new() -> Self {
        Self::at_version(harvey_db::LATEST_SCHEMA_VERSION).await
    }

    pub async fn at_version(version: u32) -> Self {
        let root = tempfile::tempdir().unwrap();
        // Characters that a SQLite URI must escape.
        let dir = DataDir::from_path(root.path().join("a b%20?c=d#e")).unwrap();
        let db = harvey_db::migrate::testing::migrated_to(dir.clone(), version, MIGRATIONS)
            .await
            .unwrap();
        Self { root, dir, db }
    }

    pub async fn exec(&self, sql: &str) {
        let mut conn = connect(&self.dir.database()).await;
        conn.execute(AssertSqlSafe(sql.to_owned())).await.unwrap();
        conn.close().await.unwrap();
    }

    /// `rows` rows of about 1 KiB, a full-text index and a change log.
    pub async fn seed(&self, rows: u32) {
        self.exec(&format!(
            "CREATE TABLE sample (id INTEGER PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL);
             CREATE VIRTUAL TABLE sample_fts USING fts5 (name);
             INSERT INTO sample (name, body)
             WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {rows})
             SELECT '{CLIENT}', hex(randomblob(500)) FROM n;
             INSERT INTO sample_fts (name) SELECT name FROM sample LIMIT 10;
             INSERT INTO change_log (entity, entity_id, action, source, user_id, at)
             SELECT 'sample', id, 'create', 'app', '0190a5c0-0000-7000-8000-000000000001',
                    '2026-12-01T09:00:00.000Z' FROM sample LIMIT 5;"
        ))
        .await;
    }

    /// Writes everything to the main file and closes it, so that a test can damage it.
    pub async fn close(&self) {
        self.exec("PRAGMA wal_checkpoint(TRUNCATE)").await;
        self.db.close().await;
    }

    pub async fn snapshot(&self) -> Result<Snapshot, BackupError> {
        harvey_backup::snapshot(&self.dir, &clock()).await
    }

    pub async fn backup(&self, key: &BackupKey) -> EncryptedBackup {
        self.snapshot()
            .await
            .unwrap()
            .encrypt(key, VERSION)
            .unwrap()
    }

    pub fn open(&self, bytes: &[u8], keys: KeySource<'_>) -> Result<VerifiedSnapshot, BackupError> {
        harvey_backup::open_backup(&self.dir, bytes, keys)
    }

    pub fn temp_files(&self) -> Vec<String> {
        let dir = self.dir.tmp_dir();
        if dir.exists() {
            listing(&dir)
        } else {
            Vec::new()
        }
    }
}

pub fn destination(fx: &Fixture, folder: &Path) -> Result<Destination, DestinationError> {
    let env = Env {
        data_dir: None,
        local_dir: Some(fx.root.path().join("local").into()),
    };
    let local = resolve_local_with(&env, Path::new("/"), Channel::Dev, Os::Other).unwrap();
    Destination::choose(folder, &fx.dir, &local, Arc::new(FakePlatform::new()))
}

pub fn clock() -> FakeClock {
    FakeClock::new(NOW.parse().unwrap())
}

pub async fn connect(path: &Path) -> SqliteConnection {
    SqliteConnectOptions::new()
        .filename(path)
        .connect()
        .await
        .unwrap()
}

pub fn listing(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

pub fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

pub fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}
