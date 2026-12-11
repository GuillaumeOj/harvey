//! Development tool, never shipped (`required-features = ["migrate"]`, no release artefact lists it).
//!
//! `harvey-db-dev create <dir>` creates `<dir>/harvey.sqlite` at the latest schema, the way Harvey.app would, and prints
//! the resulting `user_version`. `scripts/sqlx-prepare.sh` points `cargo sqlx prepare` at that file.

use std::path::PathBuf;
use std::process::ExitCode;

use harvey_db::migrate::{MigrationOutcome, NoopHooks, run};
use harvey_db::{DataDir, Db, DbConfig, LATEST_SCHEMA_VERSION, OpenRole};

const USAGE: &str = "usage: harvey-db-dev create <dir>";

async fn create(dir: PathBuf) -> Result<u32, String> {
    let dir = std::path::absolute(dir).map_err(|e| e.to_string())?;
    let data_dir = DataDir::from_path(dir).map_err(|e| e.to_string())?;
    let role = OpenRole::App {
        latest_version: LATEST_SCHEMA_VERSION,
    };
    let db = Db::open(DbConfig::new(data_dir, role))
        .await
        .map_err(|e| e.to_string())?;
    let outcome = run(&db, &NoopHooks).await.map_err(|e| e.to_string());
    // Close the pools so SQLite checkpoints the WAL before `cargo sqlx prepare` opens the file.
    db.close().await;
    match outcome? {
        MigrationOutcome::UpToDate { version } => Ok(version),
        MigrationOutcome::Migrated { to, .. } => Ok(to),
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [command, dir] = args.as_slice() else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    if command != "create" {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    }
    match create(PathBuf::from(dir)).await {
        Ok(version) => {
            println!("{version}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("harvey-db-dev: {e}");
            ExitCode::FAILURE
        }
    }
}
