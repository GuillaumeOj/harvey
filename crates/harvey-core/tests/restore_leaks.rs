//! NFR-02: no path, key, file name or value in any `Debug`, error or log of a restore. One test, alone in its process: it
//! captures the logs of every thread.

mod backup_common;
mod restore_common;

use std::io::Write;
use std::sync::{Arc, Mutex};

use backup_common::APP;
use harvey_core::backup::BackupKey;
use harvey_core::backup::restore::{
    RestoreRegistry, RestoreWarning, RestoreWarningItem, RestoreWarningKind,
};
use restore_common::*;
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
async fn nothing_private_is_printed() {
    let logs = Logs::default();
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .with_writer(logs.clone())
        .init();
    let mut printed = Vec::new();

    let env = Env::new().await;
    let key = BackupKey::generate();
    let path = env.backup_with(LATEST, &people("Dupont", 3), &key).await;
    let private = env.root().join("Jeanne.harvey-backup");
    std::fs::rename(&path, &private).unwrap();
    let source = env.pick(&private);
    printed.push(format!("{source:?} {:?}", env.svc.begin_pick(APP).unwrap()));

    // The key is not there, then it is.
    printed.push(format!("{:?}", env.prepare(&private).await.unwrap_err()));
    let import = env.fx.svc.import_recovery_key(APP, key.to_identity()).await;
    printed.push(format!("{import:?}"));
    let preview = env.prepare(&private).await.unwrap();
    printed.push(format!("{preview:?} {:?}", env.svc));
    let id = preview.prepared_id.to_string();

    // Every kind of failure of a commit, then a success.
    for step in [Step::BeforeCopy, Step::LiveCounters, Step::RaiseCounters] {
        *env.hook.fail.lock().unwrap() = Some((step, How::Error));
        printed.push(format!("{:?}", env.commit(&id).await));
    }
    *env.hook.fail.lock().unwrap() = Some((Step::AfterRestore, How::Error));
    *env.hook.key.lock().unwrap() = Some("Marie Durand");
    printed.push(format!("{:?}", env.commit(&id).await));
    *env.hook.key.lock().unwrap() = None;
    let snapshots = env.fx.dir.snapshots_dir();
    std::fs::rename(&snapshots, env.root().join("kept")).unwrap();
    std::fs::write(&snapshots, "x").unwrap();
    printed.push(format!("{:?}", env.commit(&id).await));
    std::fs::remove_file(&snapshots).unwrap();
    env.commit(&id).await.unwrap();
    while !env.hook.has_run(Step::AfterRestore) {
        tokio::task::yield_now().await;
    }
    for bytes in [&b"damaged"[..], b""] {
        std::fs::write(&private, bytes).unwrap();
        printed.push(format!("{:?}", env.prepare(&private).await.unwrap_err()));
    }
    let warning = RestoreWarning {
        kind: RestoreWarningKind::CalendarItemsAfterBackup,
        count: 1,
        items: vec![RestoreWarningItem {
            reference: "Jeanne".to_owned(),
            date: Some("Jeanne".to_owned()),
            label: Some("Jeanne".to_owned()),
        }],
    };
    printed.push(format!("{warning:?} {:?}", RestoreRegistry::default()));

    let logs = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    for line in ["restore prepared", "restore done", "restore hook failed"] {
        assert!(logs.contains(line), "{line}");
    }
    printed.push(logs);
    let identity = key.to_identity();
    let root = env.root().file_name().unwrap().to_str().unwrap();
    let forbidden = [
        "Jeanne",
        "Dupont",
        "Durand",
        "AGE-SECRET",
        &identity.expose()["AGE-SECRET-KEY-1".len()..][..12],
        root,
        "harvey.sqlite",
        "pre-restore",
        "snapshots",
    ];
    for text in &printed {
        for (i, f) in forbidden.iter().enumerate() {
            // Not printed on failure: it would leak it.
            assert!(!text.contains(f), "forbidden text {i} was printed");
        }
    }
}
