//! Snapshot → encrypted file → verified snapshot, on real databases.

mod common;

use std::fs;
use std::os::unix::fs::FileExt;
use std::time::{Duration, Instant};

use common::{CLIENT, DAMAGED, Fixture, NO_MATCHING_KEY, clock, connect, find, listing, mode};
use harvey_backup::{
    BackupError, BackupKey, FakeKeyStore, KeySource, KeyStore, KeyStoreError, LiveDb,
    WrittenBackup, clean_temp_files,
};
use harvey_db::DbError;
use harvey_db::time::fixtures::paris;
use sha2::{Digest, Sha256};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};

fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Every row of `sample` and `change_log`, hashed.
async fn content(path: &std::path::Path) -> String {
    let mut conn = connect(path).await;
    let mut text = String::new();
    for sql in [
        "SELECT group_concat(id || name || body, ';' ORDER BY id) FROM sample",
        "SELECT group_concat(id || entity || entity_id || at, ';' ORDER BY id) FROM change_log",
    ] {
        text += &sqlx::query_scalar::<_, String>(sql)
            .fetch_one(&mut conn)
            .await
            .unwrap();
    }
    conn.close().await.unwrap();
    sha256(text.as_bytes())
}

#[tokio::test]
async fn round_trip() {
    let fx = Fixture::new().await;
    fx.seed(400).await;
    let key = BackupKey::generate();
    let backup = fx.backup(&key).await;

    let bytes = fs::read(backup.path()).unwrap();
    assert_eq!(backup.size(), bytes.len() as u64);
    assert_eq!(backup.sha256(), sha256(&bytes));
    assert_eq!(backup.key_id(), &key.id());
    assert_eq!(backup.live_db(), LiveDb::Ok);
    let stanza = format!("\n-> harvey-v1 {} 1\n", key.id());
    assert!(bytes.starts_with(b"age-encryption.org/v1\n-> X25519 "));
    assert!(find(&bytes, stanza.as_bytes()).is_some());
    assert!(find(&bytes, CLIENT.as_bytes()).is_none());
    // The plaintext snapshot is gone already, and everything is private.
    assert_eq!(fx.temp_files().len(), 1);
    assert_eq!(mode(backup.path()), 0o600);
    assert_eq!(mode(&fx.dir.tmp_dir()), 0o700);

    let opened = fx.open(&bytes, KeySource::Key(&key)).unwrap();
    assert_eq!(mode(opened.path()), 0o600);
    assert_eq!(opened.key_id(), &key.id());
    assert_eq!(opened.manifest(), backup.manifest());
    let manifest = opened.manifest();
    assert_eq!(manifest.format_version, 1);
    assert_eq!(manifest.app_version, common::VERSION);
    assert_eq!(manifest.schema_version, harvey_db::LATEST_SCHEMA_VERSION);
    assert_eq!(manifest.created_at, "2026-12-01T09:30:45Z");
    assert_eq!(manifest.last_change_log_id, Some(5));
    assert_eq!(
        manifest.db_sha256,
        sha256(&fs::read(opened.path()).unwrap())
    );
    assert_eq!(manifest.record_counts["sample"], 400);
    assert_eq!(manifest.record_counts["change_log"], 5);
    assert_eq!(manifest.record_counts["user"], 1);
    assert!(
        !manifest
            .record_counts
            .keys()
            .any(|t| t.starts_with("sample_fts") || t.starts_with("sqlite_")),
        "{:?}",
        manifest.record_counts.keys()
    );
    assert_eq!(
        content(opened.path()).await,
        content(&fx.dir.database()).await
    );

    drop((backup, opened));
    assert!(fx.temp_files().is_empty());
}

#[tokio::test]
async fn works_at_any_older_schema_version() {
    let key = BackupKey::generate();
    let fx = Fixture::at_version(1).await;
    let backup = fx.backup(&key).await;
    assert_eq!(backup.manifest().schema_version, 1);
    // No row in the change log yet, then a schema without one.
    assert_eq!(backup.manifest().last_change_log_id, None);
    fx.exec("DROP TABLE change_log; PRAGMA user_version = 0")
        .await;
    let backup = fx.backup(&key).await;
    assert_eq!(backup.manifest().schema_version, 0);
    assert_eq!(backup.manifest().last_change_log_id, None);
    assert!(!backup.manifest().record_counts.contains_key("change_log"));
}

#[tokio::test]
async fn a_damaged_live_database_with_a_sound_copy_is_backed_up_and_flagged() {
    let fx = Fixture::new().await;
    fx.seed(50).await;
    fx.close().await;
    // The header's freelist count: `integrity_check` sees it, a copy does not carry it over.
    let file = fs::OpenOptions::new()
        .write(true)
        .open(fx.dir.database())
        .unwrap();
    file.write_all_at(&7u32.to_be_bytes(), 36).unwrap();
    drop(file);
    let key = BackupKey::generate();
    let backup = fx.backup(&key).await;
    assert_eq!(backup.live_db(), LiveDb::Failed);
    assert_eq!(backup.manifest().record_counts["sample"], 50);
    let bytes = fs::read(backup.path()).unwrap();
    assert!(fx.open(&bytes, KeySource::Key(&key)).is_ok());
}

#[tokio::test]
async fn corruption_met_while_copying_makes_no_backup() {
    let fx = Fixture::new().await;
    fx.seed(200).await;
    fx.close().await;
    let mut bytes = fs::read(fx.dir.database()).unwrap();
    // A table leaf (type 0x0d) that holds rows, found by its content: the copy rebuilds the indexes without reading
    // them, and each migration moves the pages.
    let leaves: Vec<usize> = (0..bytes.len())
        .step_by(4096)
        .filter(|&at| bytes[at] == 0x0d && find(&bytes[at..at + 4096], CLIENT.as_bytes()).is_some())
        .collect();
    let at = leaves[leaves.len() / 2];
    bytes[at..at + 64].fill(0xff);
    fs::write(fx.dir.database(), &bytes).unwrap();
    assert_eq!(
        fx.snapshot().await.unwrap_err(),
        BackupError::IntegrityFailed
    );
    assert!(fx.temp_files().is_empty());

    fs::write(fx.dir.database(), [0x42; 8192]).unwrap();
    assert_eq!(
        fx.snapshot().await.unwrap_err(),
        BackupError::IntegrityFailed
    );
    assert!(fx.temp_files().is_empty());
}

#[tokio::test]
async fn a_missing_database_is_an_error_and_is_not_created() {
    let fx = Fixture::new().await;
    fx.close().await;
    fs::remove_file(fx.dir.database()).unwrap();
    let error = fx.snapshot().await.unwrap_err();
    assert!(
        matches!(
            error,
            BackupError::Database(DbError::Sqlite { code: 14, .. })
        ),
        "{error:?}"
    );
    assert!(!fx.dir.database().exists());
    assert!(fx.temp_files().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_writer_is_not_blocked() {
    let fx = Fixture::new().await;
    fx.seed(20_000).await;
    // A writer that gives up at once instead of waiting for a lock.
    let mut writer = SqliteConnectOptions::new()
        .filename(fx.dir.database())
        .busy_timeout(Duration::ZERO)
        .connect()
        .await
        .unwrap();

    let dir = fx.dir.clone();
    let task = tokio::spawn(async move { harvey_backup::snapshot(&dir, &clock()).await });
    let mut writes = 0u64;
    while !task.is_finished() {
        sqlx::query("INSERT INTO sample (name, body) VALUES ('new', '')")
            .execute(&mut writer)
            .await
            .expect("a write during the snapshot");
        writes += 1;
        // Leave the disk to the snapshot: without a pause this test takes much longer and proves no more.
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    let _snapshot = task.await.unwrap().unwrap();
    assert!(writes > 1, "{writes} writes during the snapshot");
    // One consistent state: at least the rows from before, never more than were written.
    let mut copy = connect(&fx.dir.tmp_dir().join(&fx.temp_files()[0])).await;
    let copied: u64 = sqlx::query_scalar("SELECT count(*) FROM sample")
        .fetch_one(&mut copy)
        .await
        .unwrap();
    assert!((20_000..=20_000 + writes).contains(&copied), "{copied}");
}

#[tokio::test(flavor = "multi_thread")]
async fn cancelling_leaves_no_file() {
    let fx = Fixture::new().await;
    fx.seed(20_000).await;
    // Before the task starts, during the live check, during the copy.
    for delay in [0, 5, 20, 40] {
        let cancelled = tokio::time::timeout(Duration::from_millis(delay), fx.snapshot()).await;
        drop(cancelled);
        let deadline = Instant::now() + Duration::from_secs(20);
        while !fx.temp_files().is_empty() {
            assert!(Instant::now() < deadline, "left {:?}", fx.temp_files());
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }
}

#[tokio::test]
async fn a_crash_is_cleaned_at_the_next_start() {
    let fx = Fixture::new().await;
    fx.seed(10).await;
    // The process dies: no guard runs.
    std::mem::forget(fx.snapshot().await.unwrap());
    std::mem::forget(fx.backup(&BackupKey::generate()).await);
    assert_eq!(fx.temp_files().len(), 2);
    clean_temp_files(&fx.dir).unwrap();
    assert!(fx.temp_files().is_empty());
    assert!(fx.dir.database().exists());
}

#[tokio::test]
async fn a_snapshot_that_cannot_be_read_back_fails_and_leaves_nothing() {
    let fx = Fixture::new().await;
    let snapshot = fx.snapshot().await.unwrap();
    for name in fx.temp_files() {
        fs::remove_file(fx.dir.tmp_dir().join(name)).unwrap();
    }
    assert_eq!(
        snapshot
            .encrypt(&BackupKey::generate(), common::VERSION)
            .unwrap_err(),
        BackupError::Io(std::io::ErrorKind::NotFound)
    );
    assert!(fx.temp_files().is_empty());
}

#[tokio::test]
async fn an_unreadable_input_is_an_io_error() {
    struct Broken;
    impl std::io::Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
            Err(std::io::ErrorKind::TimedOut.into())
        }
    }
    let fx = Fixture::new().await;
    let error = harvey_backup::open_backup(&fx.dir, Broken, KeySource::Key(&BackupKey::generate()))
        .unwrap_err();
    assert_eq!(error, BackupError::Io(std::io::ErrorKind::TimedOut));
}

/// A backup zeroed by a failing disk, or any large file without a line break, must not be read into memory.
#[tokio::test]
async fn a_large_file_that_is_no_backup_is_refused_early() {
    struct Counting<R>(R, u64);
    impl<R: std::io::Read> std::io::Read for Counting<R> {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let n = self.0.read(buf)?;
            self.1 += n as u64;
            Ok(n)
        }
    }
    let fx = Fixture::new().await;
    let key = BackupKey::generate();
    for start in [&b""[..], b"age-encryption.org/v1\n-> X25519 "] {
        let zeros = std::io::Read::take(std::io::repeat(0), 32 * 1024 * 1024);
        let mut input = Counting(std::io::Read::chain(start, zeros), 0);
        let error =
            harvey_backup::open_backup(&fx.dir, &mut input, KeySource::Key(&key)).unwrap_err();
        assert_eq!(error, DAMAGED);
        assert!(input.1 <= 1024 * 1024, "{} bytes read", input.1);
    }
}

#[tokio::test]
async fn which_stored_key_opens_a_file() {
    let fx = Fixture::new().await;
    let key = BackupKey::generate();
    let bytes = fs::read(fx.backup(&key).await.path()).unwrap();
    let store = FakeKeyStore::new();
    let open = |bytes: &[u8]| {
        let opened = fx.open(bytes, KeySource::Store(&store));
        opened.map(|o| o.key_id().clone())
    };

    // Nothing stored, then only another Mac's key.
    assert_eq!(open(&bytes), Err(BackupError::KeyMissing));
    store.store(&BackupKey::generate()).unwrap();
    assert_eq!(open(&bytes), Err(BackupError::KeyMissing));
    // The named key, among others.
    store.store(&key).unwrap();
    assert_eq!(open(&bytes), Ok(key.id()));
    // A denied prompt is never a missing key.
    for failure in [
        KeyStoreError::AccessDenied,
        KeyStoreError::Locked,
        KeyStoreError::Other { code: -1 },
    ] {
        store.set_failure(Some(failure));
        assert_eq!(open(&bytes), Err(BackupError::KeyAccessDenied));
    }
    store.set_failure(None);
    // The X25519 stanza is damaged: the right key does not open it.
    let mut damaged = bytes.clone();
    let at = find(&damaged, b"-> X25519 ").unwrap() + 12;
    damaged[at] = if damaged[at] == b'A' { b'B' } else { b'A' };
    assert_eq!(open(&damaged), Err(NO_MATCHING_KEY));
    assert!(fx.temp_files().is_empty());
}

/// A plain age file of the same archive, as `age -r` would write it: no `harvey-v1` stanza.
fn reencrypt(plain: &[u8], key: &BackupKey) -> Vec<u8> {
    let recipient: age::x25519::Recipient = key.recipient().parse().unwrap();
    age::encrypt(&recipient, plain).unwrap()
}

#[tokio::test]
async fn a_file_that_names_no_key_tries_every_stored_key() {
    let fx = Fixture::new().await;
    let key = BackupKey::generate();
    let bytes = fs::read(fx.backup(&key).await.path()).unwrap();
    let identity: age::x25519::Identity = key.to_identity().expose().parse().unwrap();
    let plain = age::decrypt(&identity, &bytes).unwrap();
    let bytes = reencrypt(&plain, &key);

    let store = FakeKeyStore::new();
    let open = || {
        let opened = fx.open(&bytes, KeySource::Store(&store));
        opened.map(|o| o.key_id().clone())
    };
    assert_eq!(open(), Err(BackupError::KeyMissing));
    for _ in 0..3 {
        store.store(&BackupKey::generate()).unwrap();
    }
    assert_eq!(open(), Err(NO_MATCHING_KEY));
    store.store(&key).unwrap();
    assert_eq!(open(), Ok(key.id()));
    assert!(fx.open(&bytes, KeySource::Key(&key)).is_ok());
}

/// Fails to load every key but still lists them, as a Keychain whose prompts are denied one by one.
#[derive(Debug)]
struct Denying(FakeKeyStore, KeyStoreError);

impl KeyStore for Denying {
    fn load(&self, _: &harvey_backup::KeyId) -> Result<BackupKey, KeyStoreError> {
        Err(self.1)
    }
    fn store(&self, key: &BackupKey) -> Result<(), KeyStoreError> {
        self.0.store(key)
    }
    fn list(&self) -> Result<Vec<harvey_backup::KeyId>, KeyStoreError> {
        self.0.list()
    }
    fn delete(&self, id: &harvey_backup::KeyId) -> Result<(), KeyStoreError> {
        self.0.delete(id)
    }
}

#[tokio::test]
async fn a_denied_fallback_key_is_reported() {
    let fx = Fixture::new().await;
    let bytes = reencrypt(b"whatever", &BackupKey::generate());
    for (failure, expected) in [
        (KeyStoreError::AccessDenied, BackupError::KeyAccessDenied),
        (KeyStoreError::Invalid, BackupError::KeyMissing),
    ] {
        let store = Denying(FakeKeyStore::new(), failure);
        store.store(&BackupKey::generate()).unwrap();
        assert_eq!(
            fx.open(&bytes, KeySource::Store(&store)).unwrap_err(),
            expected
        );
    }
}

#[test]
fn the_fake_store_keeps_the_contract() {
    let store = FakeKeyStore::new();
    let (a, b) = (BackupKey::generate(), BackupKey::generate());
    assert_eq!(store.load(&a.id()).unwrap_err(), KeyStoreError::Missing);
    assert_eq!(store.delete(&a.id()), Err(KeyStoreError::Missing));
    for key in [&a, &b, &a] {
        store.store(key).unwrap();
    }
    let mut ids = vec![a.id(), b.id()];
    ids.sort();
    assert_eq!(store.list().unwrap(), ids);
    let loaded = store.load(&a.id()).unwrap();
    assert_eq!(loaded.to_identity().expose(), a.to_identity().expose());
    store.delete(&a.id()).unwrap();
    assert_eq!(store.list().unwrap(), [b.id()]);
    store.set_failure(Some(KeyStoreError::Locked));
    assert_eq!(store.store(&a), Err(KeyStoreError::Locked));
    assert_eq!(store.list(), Err(KeyStoreError::Locked));
    assert_eq!(store.delete(&b.id()), Err(KeyStoreError::Locked));
}

#[tokio::test]
async fn nothing_is_written_outside_tmp() {
    let fx = Fixture::new().await;
    let before = listing(fx.dir.dir());
    let key = BackupKey::generate();
    let backup = fx.backup(&key).await;
    let bytes = fs::read(backup.path()).unwrap();
    let opened = fx.open(&bytes, KeySource::Key(&key)).unwrap();
    drop((backup, opened));
    let after: Vec<String> = listing(fx.dir.dir())
        .into_iter()
        .filter(|name| name != "tmp")
        .collect();
    assert_eq!(after, before);
}

#[tokio::test]
async fn a_backup_written_to_a_folder_opens_again() {
    let fx = Fixture::new().await;
    fx.seed(20).await;
    let key = BackupKey::generate();
    let backup = fx.backup(&key).await;
    let folder = fx.root.path().join("backups");
    fs::create_dir(&folder).unwrap();
    let destination = common::destination(&fx, &folder).unwrap();

    let written = destination.write(&backup, &paris()).unwrap();
    assert_eq!(
        written,
        WrittenBackup {
            name: "Harvey-20261201-103045.harvey-backup".parse().unwrap(),
            created_at: common::NOW.parse().unwrap(),
            key_id: key.id(),
            size: backup.size(),
            sha256: backup.sha256().to_owned(),
            verified: true,
        }
    );
    let again = destination.write(&backup, &paris()).unwrap();
    assert_eq!(
        again.name.file_name(),
        "Harvey-20261201-103045-2.harvey-backup"
    );

    let listed = destination.list().unwrap();
    assert_eq!(listed.len(), 2);
    for file in listed {
        assert_eq!(file.size, backup.size());
        let path = folder.join(file.name.file_name());
        assert_eq!(mode(&path), 0o600);
        let opened = fx
            .open(&fs::read(path).unwrap(), KeySource::Key(&key))
            .unwrap();
        assert_eq!(opened.manifest(), backup.manifest());
    }
}
