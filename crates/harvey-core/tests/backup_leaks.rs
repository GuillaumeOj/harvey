//! NFR-02: no key and no path in any `Debug`, error or log of `BackupService`. One test, alone in its process: it
//! captures the logs of every thread.

mod backup_common;

use std::io::{Cursor, Write};
use std::sync::{Arc, Mutex};

use backup_common::{APP, Fixture};
use harvey_core::backup::{BackupKey, KeyStoreError};
use harvey_core::migrate::testing::migrated_to;
use harvey_core::{Actor, CoreError, Ctx};
use harvey_db::{LATEST_SCHEMA_VERSION, MIGRATIONS};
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
    let logs = Logs::default();
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .with_writer(logs.clone())
        .init();

    let fx = Fixture::new();
    let svc = &fx.svc;
    let db = migrated_to(fx.dir.clone(), LATEST_SCHEMA_VERSION, MIGRATIONS)
        .await
        .unwrap();
    let mut printed = vec![format!("{svc:?} {db:?}")];
    let mut errors: Vec<CoreError> = Vec::new();

    // Every call, working.
    let shown = svc.recovery_key_text(APP).await.unwrap();
    let file = svc.recovery_key_file(APP).await.unwrap();
    let key = svc.ensure_key(APP).await.unwrap();
    let backup = svc.snapshot_encrypted(APP, &db).await.unwrap();
    let bytes = std::fs::read(backup.path()).unwrap();
    let open = |bytes: &[u8], key| svc.open_backup(APP, Cursor::new(bytes.to_vec()), key);
    let opened = open(&bytes, None).await.unwrap();
    let identity = key.to_identity();
    let parsed = svc.parse_recovery_key(APP, identity.expose()).unwrap();
    let imported = svc.import_recovery_key(APP, identity.expose()).await;
    printed.push(format!(
        "{shown:?} {file:?} {key:?} {backup:?} {opened:?} {parsed:?} {imported:?}"
    ));

    // Every kind of failure that a caller can cause.
    let typo = &identity.expose()[..73];
    errors.push(svc.recovery_key_text(APP).await.unwrap_err());
    errors.push(svc.parse_recovery_key(APP, typo).unwrap_err());
    errors.push(svc.import_recovery_key(APP, typo).await.unwrap_err());
    errors.push(svc.ensure_key(Actor::mcp()).await.unwrap_err());
    errors.push(open(&bytes[..900], None).await.unwrap_err());
    let other = BackupKey::generate();
    errors.push(open(&bytes, Some(other)).await.unwrap_err());
    for failure in [
        KeyStoreError::AccessDenied,
        KeyStoreError::Locked,
        KeyStoreError::Other { code: -25_300 },
    ] {
        fx.keys.set_failure(Some(failure));
        errors.push(svc.ensure_key(APP).await.unwrap_err());
        errors.push(svc.snapshot_encrypted(APP, &db).await.unwrap_err());
        errors.push(open(&bytes, None).await.unwrap_err());
    }
    fx.keys.set_failure(None);
    fx.keys.set_invalid(&key.id());
    errors.push(svc.ensure_key(APP).await.unwrap_err());
    svc.import_recovery_key(APP, identity.expose())
        .await
        .unwrap();
    drop((backup, opened));
    let ctx = Ctx::new(Arc::new(db), Arc::new(fx.clock.clone()), APP);
    printed.push(format!("{ctx:?}"));
    ctx.db().close().await;
    // No temp file can be made any more, then no database either.
    std::fs::remove_dir_all(fx.dir.tmp_dir()).unwrap();
    std::fs::write(fx.dir.tmp_dir(), "").unwrap();
    errors.push(svc.clean_temp_files(APP).await.unwrap_err());
    errors.push(svc.snapshot_encrypted(APP, ctx.db()).await.unwrap_err());
    std::fs::remove_file(fx.dir.tmp_dir()).unwrap();
    std::fs::remove_file(fx.dir.database()).unwrap();
    errors.push(svc.snapshot_encrypted(APP, ctx.db()).await.unwrap_err());
    printed.extend(errors.iter().map(|e| format!("{e} {e:?}")));

    let logs = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    assert!(logs.contains("backup key unavailable"));
    assert!(logs.contains("backup i/o error"));
    printed.push(logs);

    let secret = &identity.expose()["AGE-SECRET-KEY-1".len()..];
    let root = fx.root.path().file_name().unwrap().to_str().unwrap();
    let forbidden = [
        "AGE-SECRET",
        &secret[..12],
        &secret[40..],
        shown.expose().lines().nth(1).unwrap(),
        root,
        ".tmp",
        "harvey.sqlite",
    ];
    for text in &printed {
        for (i, f) in forbidden.iter().enumerate() {
            // Not printed on failure: it would leak it.
            assert!(!text.contains(f), "forbidden text {i} was printed");
        }
    }
}
