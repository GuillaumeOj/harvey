//! The logs of an export carry no path, no file name and no value (NFR-02). Its own test binary: the subscriber is
//! global, so the lines of the blocking threads are captured too.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use harvey_app::AppError;
use harvey_app::export::{
    CloudProbe, DestinationPicker, ExportOutcome, Exporter, PanelRequest, PickFuture, Revealer,
    Session,
};
use harvey_core::backup::export::ExportFormat;
use harvey_core::migrate::{self, NoopHooks};
use harvey_core::{Actor, Ctx, Db, SystemClock};
use harvey_db::{DataDir, DbConfig, LATEST_SCHEMA_VERSION, ManagedDb, OpenRole};

#[derive(Clone, Default)]
struct Logs(Arc<Mutex<Vec<u8>>>);

impl Write for Logs {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Always picks `Dupont` in this folder.
struct Picks(PathBuf);

impl DestinationPicker for Picks {
    fn pick(&self, request: PanelRequest) -> PickFuture<'_> {
        let picked = match request.format {
            ExportFormat::Json => self.0.join("Dupont.json"),
            ExportFormat::Csv => self.0.clone(),
        };
        Box::pin(async move { Ok(Some(picked)) })
    }
}

impl CloudProbe for Picks {
    fn home(&self) -> Option<PathBuf> {
        None
    }

    fn is_ubiquitous(&self, _: &Path) -> Option<bool> {
        Some(false)
    }
}

impl Revealer for Picks {
    fn reveal(&self, _: &Path) -> Result<(), AppError> {
        Ok(())
    }
}

#[tokio::test]
async fn logs_and_errors_name_no_path_and_no_value() {
    let logs = Logs::default();
    let sink = logs.clone();
    tracing::subscriber::set_global_default(
        tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_ansi(false)
            .with_writer(move || sink.clone())
            .finish(),
    )
    .unwrap();

    let tmp = tempfile::tempdir().unwrap();
    let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
    let config = DbConfig::new(
        dir,
        OpenRole::App {
            latest_version: LATEST_SCHEMA_VERSION,
        },
    );
    let db = Db::open(config.clone()).await.unwrap();
    migrate::run(&db, &NoopHooks).await.unwrap();
    let managed = ManagedDb::open(config).await.unwrap();
    let ctx = Ctx::new(Arc::new(db), Arc::new(SystemClock), Actor::app());
    // Only the export itself is under test.
    logs.0.lock().unwrap().clear();

    let folder = tmp.path().join("Maitre-Secret");
    std::fs::create_dir(&folder).unwrap();
    let exporter = Exporter::new(Picks(folder.clone()));
    let export = async |format| {
        let session = Session {
            ctx: ctx.clone(),
            db: &managed,
            app_version: "0.1.0",
        };
        exporter.export(session, format, false, |_| {}).await
    };
    for format in [ExportFormat::Json, ExportFormat::Csv] {
        let outcome = export(format).await.unwrap();
        assert!(matches!(outcome, ExportOutcome::Done { .. }));
    }
    exporter.reveal().await.unwrap();

    // The rename fails on a folder that has the picked name.
    std::fs::remove_file(folder.join("Dupont.json")).unwrap();
    std::fs::create_dir(folder.join("Dupont.json")).unwrap();
    let mut errors = vec![export(ExportFormat::Json).await.unwrap_err()];
    std::fs::remove_dir_all(&folder).unwrap();
    errors.push(export(ExportFormat::Json).await.unwrap_err());
    errors.push(exporter.reveal().await.unwrap_err());

    let text = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    assert!(text.contains("export done"), "{text}");
    assert!(text.contains("export failed"), "{text}");
    let errors = format!("{errors:?} {}", serde_json::to_string(&errors).unwrap());
    let root = tmp.path().file_name().unwrap().to_str().unwrap();
    for secret in ["Dupont", "Secret", "Harvey-export", ".partial", root] {
        assert!(!text.contains(secret), "{secret} in {text}");
        assert!(!errors.contains(secret), "{secret} in {errors}");
    }
}
