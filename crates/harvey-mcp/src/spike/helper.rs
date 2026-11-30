//! SPIKE(#27): app-side helper, run "as the app would" (never on the MCP path).
//!
//! `seed [--rows N]`, `hold [--seconds S]`, `bump-version <n>`, `where [--full]`. The helper may
//! create the directory and the DB; the server never does (§6.9.3). The helper is the only spike
//! code that prints to stdout.

use std::time::Duration;

use sqlx::{Connection, SqliteConnection};

use crate::spike::db;
use crate::spike::log::{Value, log};
use crate::spike::paths::{self, DbPath};

/// Usage text, on stderr for a wrong command.
pub const USAGE: &str = "usage: harvey-mcp-spike [seed [--rows N] | hold [--seconds S] | bump-version <n> | where [--full]]
       (no argument: serve MCP on stdio)";

/// Helper failure.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HelperError {
    /// Unknown command or bad argument.
    Usage,
    /// A step failed; the static word names it, for the log.
    Failed(&'static str),
}

/// Runs one helper command.
pub async fn run(cmd: &str, args: &[String]) -> Result<(), HelperError> {
    match cmd {
        "seed" => seed(flag(args, "--rows", 5)?).await,
        "hold" => hold(flag(args, "--seconds", 600)?).await,
        "bump-version" => {
            let version = args
                .first()
                .and_then(|v| v.parse().ok())
                .ok_or(HelperError::Usage)?;
            bump_version(version).await
        }
        "where" => where_(args.iter().any(|a| a == "--full")),
        _ => Err(HelperError::Usage),
    }
}

fn flag<T: std::str::FromStr>(args: &[String], name: &str, default: T) -> Result<T, HelperError> {
    match args.iter().position(|a| a == name) {
        None => Ok(default),
        Some(i) => args
            .get(i + 1)
            .and_then(|v| v.parse().ok())
            .ok_or(HelperError::Usage),
    }
}

fn resolve() -> Result<DbPath, HelperError> {
    paths::resolve().map_err(|e| HelperError::Failed(e.word()))
}

fn sqlite(step: &'static str) -> impl FnOnce(sqlx::Error) -> HelperError {
    move |_| HelperError::Failed(step)
}

/// Opens the existing DB like the app (`hold` and `bump-version` never create it).
async fn open_existing() -> Result<(DbPath, SqliteConnection), HelperError> {
    let path = resolve()?;
    if !path.db.is_file() {
        return Err(HelperError::Failed("db-missing"));
    }
    let conn = db::open_app(&path.db, false)
        .await
        .map_err(sqlite("open"))?;
    Ok((path, conn))
}

async fn seed(rows: u32) -> Result<(), HelperError> {
    let path = resolve()?;
    std::fs::create_dir_all(path.dir()).map_err(|_| HelperError::Failed("create-dir"))?;
    let mut conn = db::open_app(&path.db, true).await.map_err(sqlite("open"))?;
    db::seed(&mut conn, rows).await.map_err(sqlite("seed"))?;
    let version = db::sqlite_version(&mut conn)
        .await
        .map_err(sqlite("sqlite_version"))?;
    // Closing the last connection checkpoints the WAL and removes `-wal` / `-shm`.
    conn.close().await.map_err(sqlite("close"))?;
    println!(
        "seeded {rows} rows, user_version {}, sqlite {version}, at {}",
        crate::spike::SPIKE_SCHEMA_VERSION,
        path.redacted()
    );
    Ok(())
}

async fn hold(seconds: i64) -> Result<(), HelperError> {
    let (path, mut conn) = open_existing().await?;
    println!(
        "holding {} in WAL mode for {seconds} s (one row per second)",
        path.redacted()
    );
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    for n in 1..=seconds {
        tick.tick().await;
        db::insert_item(&mut conn, n)
            .await
            .map_err(sqlite("insert"))?;
        if n % 10 == 0 {
            log("hold_rows_written", Value::Count(n));
        }
    }
    conn.close().await.map_err(sqlite("close"))?;
    println!("done, wrote {} rows", seconds.max(0));
    Ok(())
}

async fn bump_version(version: i64) -> Result<(), HelperError> {
    let (_, mut conn) = open_existing().await?;
    db::set_version(&mut conn, version)
        .await
        .map_err(sqlite("user_version"))?;
    conn.close().await.map_err(sqlite("close"))?;
    println!("user_version set to {version}");
    Ok(())
}

fn where_(full: bool) -> Result<(), HelperError> {
    let path = resolve()?;
    if full {
        println!("{}", path.db.display());
    } else {
        println!("{}", path.redacted());
    }
    println!(
        "source: {}, exists: {}",
        path.source.word(),
        path.db.is_file()
    );
    if let Some(result) = path.container_check() {
        println!("container_api: {result}");
    }
    Ok(())
}
