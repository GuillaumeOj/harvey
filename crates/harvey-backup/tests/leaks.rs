//! NFR-02: no key, row content or path in any `Debug`, `Display`, error or log. One test, alone in its process: it
//! captures the logs of every thread.

mod common;

use std::fs;
use std::io::Write;
use std::sync::{Arc, Mutex};

use common::{CLIENT, Fixture};
use harvey_backup::{
    BackupError, BackupKey, FakeKeyStore, KeySource, KeyStore, KeyStoreError, clean_temp_files,
};
use tracing_subscriber::fmt::MakeWriter;

#[derive(Clone, Default)]
struct Logs(Arc<Mutex<Vec<u8>>>);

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

#[tokio::test]
async fn nothing_secret_is_printed() {
    let fx = Fixture::new().await;
    fx.seed(20).await;
    let logs = Logs::default();
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .with_writer(logs.clone())
        .init();
    tracing::trace!("capture works");

    let key = BackupKey::generate();
    let store = FakeKeyStore::new();
    store.store(&key).unwrap();
    let mut printed = Vec::new();
    let mut errors: Vec<BackupError> = Vec::new();

    let snapshot = fx.snapshot().await.unwrap();
    printed.push(format!("{snapshot:?}"));
    let backup = snapshot.encrypt(&key, common::VERSION).unwrap();
    let bytes = fs::read(backup.path()).unwrap();
    let opened = fx.open(&bytes, KeySource::Store(&store)).unwrap();
    printed.push(format!("{backup:?} {opened:?}"));
    printed.push(format!("{key:?} {store:?}"));
    printed.push(format!(
        "{:?} {:?}",
        KeySource::Key(&key),
        KeySource::Store(&store)
    ));
    printed.push(format!(
        "{:?} {:?} {:?}",
        key.to_identity(),
        key.recovery_key_display(),
        key.recovery_key_file(common::NOW.parse().unwrap())
    ));

    // Every kind of error, from real failures where that is possible.
    errors.push(fx.open(&bytes[..900], KeySource::Key(&key)).unwrap_err());
    let other = BackupKey::generate();
    errors.push(fx.open(&bytes, KeySource::Key(&other)).unwrap_err());
    let mut typo = key.to_identity().expose().to_owned();
    typo.pop();
    errors.push(BackupKey::parse_recovery_key(&typo).unwrap_err());
    errors.push(BackupKey::from_identity(&typo).unwrap_err());
    for failure in [
        KeyStoreError::Missing,
        KeyStoreError::AccessDenied,
        KeyStoreError::Locked,
        KeyStoreError::Invalid,
        KeyStoreError::Other { code: -25_300 },
    ] {
        printed.push(format!("{failure} {failure:?}"));
        errors.push(failure.into());
    }
    errors.extend([
        BackupError::TooLarge,
        BackupError::ChecksumMismatch,
        BackupError::UnsupportedFormat,
    ]);
    drop((backup, opened));
    clean_temp_files(&fx.dir).unwrap();
    fx.close().await;
    fs::write(fx.dir.database(), CLIENT.repeat(1000)).unwrap();
    errors.push(fx.snapshot().await.unwrap_err());
    fs::remove_file(fx.dir.database()).unwrap();
    errors.push(fx.snapshot().await.unwrap_err());
    fs::remove_dir_all(fx.dir.dir()).unwrap();
    errors.push(fx.snapshot().await.unwrap_err());
    printed.extend(errors.iter().map(|e| format!("{e} {e:?}")));

    let logs = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    assert!(logs.contains("capture works"));
    printed.push(logs);

    let identity = key.to_identity();
    let secret = &identity.expose()["AGE-SECRET-KEY-1".len()..];
    let display = key.recovery_key_display();
    let root = fx.root.path().file_name().unwrap().to_str().unwrap();
    let forbidden = [
        "AGE-SECRET",
        &secret[..12],
        &secret[40..],
        display.expose().lines().nth(1).unwrap(),
        CLIENT,
        root,
        "a b%20",
        ".tmp",
        "harvey.sqlite",
    ];
    for text in &printed {
        for f in forbidden {
            // Not printed on failure: it would leak it.
            assert!(!text.contains(f), "a forbidden text was printed");
        }
    }
}
