//! SPIKE(#27): SQLite access for the server and for the app-side helper.
//!
//! Server connection: read-write **without create** plus `PRAGMA query_only=ON`, because production
//! `harvey-mcp` writes (FR-165), so its WAL / `-shm` behaviour is the one of a read-write
//! connection. `HARVEY_SPIKE_READ_ONLY=1` switches to a `SQLITE_OPEN_READONLY` connection to
//! record how that mode behaves (ADR-004 evidence). Pragmas follow §6.9.1 where they apply
//! (`busy_timeout=5000`, `foreign_keys=ON`); the journal mode is only checked (must be `wal`,
//! otherwise the call is refused), never set.

use std::path::Path;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqliteSynchronous};
use sqlx::{AssertSqlSafe, Connection, SqliteConnection};

use crate::spike::log::{Value, log};
use crate::spike::{MSG_MISSING, MSG_UNAVAILABLE, MSG_UPDATE, SPIKE_SCHEMA_VERSION};

/// Set to `1` to open the server connection with `read_only(true)` (experiment only).
pub const READ_ONLY_ENV: &str = "HARVEY_SPIKE_READ_ONLY";
const BUSY_TIMEOUT: Duration = Duration::from_millis(5000);

/// Why a tool call cannot answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DbError {
    /// The file does not exist.
    Missing,
    /// `user_version` differs from [`SPIKE_SCHEMA_VERSION`].
    Outdated,
    /// Open or query failed, or the DB is not in WAL mode (the code goes to the log).
    Unavailable,
}

impl DbError {
    /// The French text the user sees in Claude Desktop.
    pub fn message(self) -> &'static str {
        match self {
            Self::Missing => MSG_MISSING,
            Self::Outdated => MSG_UPDATE,
            Self::Unavailable => MSG_UNAVAILABLE,
        }
    }
}

fn sqlite_code(err: &sqlx::Error) -> Option<i64> {
    err.as_database_error()
        .and_then(sqlx::error::DatabaseError::code)
        .and_then(|c| c.parse().ok())
}

fn unavailable(stage: &'static str, err: &sqlx::Error) -> DbError {
    let code = sqlite_code(err);
    log("db_error_stage", Value::Word(stage));
    log("db_error_code", Value::Count(code.unwrap_or(-1)));
    DbError::Unavailable
}

/// Answer of `spike_ping`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ping {
    /// `PRAGMA user_version`.
    pub schema_version: i64,
    /// `count(*)` of `spike_item`.
    pub row_count: i64,
}

fn read_only_requested() -> bool {
    std::env::var(READ_ONLY_ENV).is_ok_and(|v| v == "1")
}

/// Opens the server connection. Never creates the file.
pub async fn open_server(db: &Path) -> Result<SqliteConnection, DbError> {
    if !db.is_file() {
        return Err(DbError::Missing);
    }
    let read_only = read_only_requested();
    log(
        "db_open_mode",
        Value::Word(if read_only {
            "read-only"
        } else {
            "rw-query-only"
        }),
    );
    let base = base_options(db).create_if_missing(false);
    let options = if read_only {
        base.read_only(true)
    } else {
        base.pragma("query_only", "ON")
    };
    let mut conn = SqliteConnection::connect_with(&options)
        .await
        .map_err(|e| unavailable("open", &e))?;
    let mode: String = sqlx::query_scalar("PRAGMA journal_mode")
        .fetch_one(&mut conn)
        .await
        .map_err(|e| unavailable("journal_mode", &e))?;
    let wal = mode.eq_ignore_ascii_case("wal");
    log("db_journal_wal", Value::Flag(wal));
    if !wal {
        // The app always runs in WAL (§6.9.1); any other mode means the file is not one it wrote.
        log("db_error_stage", Value::Word("not-wal"));
        let _ = conn.close().await;
        return Err(DbError::Unavailable);
    }
    Ok(conn)
}

/// The FR-170 handshake, then the row count. Runs on every tool call.
pub async fn ping(db: &Path) -> Result<Ping, DbError> {
    let mut conn = open_server(db).await?;
    let result = ping_on(&mut conn).await;
    let _ = conn.close().await;
    result
}

async fn ping_on(conn: &mut SqliteConnection) -> Result<Ping, DbError> {
    let schema_version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| unavailable("user_version", &e))?;
    if schema_version != SPIKE_SCHEMA_VERSION {
        log("handshake", Value::Word("mismatch"));
        return Err(DbError::Outdated);
    }
    let row_count: i64 = sqlx::query_scalar("SELECT count(*) FROM spike_item")
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| unavailable("count", &e))?;
    Ok(Ping {
        schema_version,
        row_count,
    })
}

/// Options shared by the server and the app (§6.9.1).
fn base_options(db: &Path) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(db)
        .busy_timeout(BUSY_TIMEOUT)
        .foreign_keys(true)
}

/// Opens a connection the way the app does (#31 pragmas). `create` lets `seed` make the file.
pub async fn open_app(db: &Path, create: bool) -> Result<SqliteConnection, sqlx::Error> {
    let options = base_options(db)
        .create_if_missing(create)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal);
    SqliteConnection::connect_with(&options).await
}

/// Creates or resets `spike_item` with `rows` fake rows and sets `user_version`.
pub async fn seed(conn: &mut SqliteConnection, rows: u32) -> Result<(), sqlx::Error> {
    let mut tx = conn.begin().await?;
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS spike_item (
            id INTEGER PRIMARY KEY,
            label TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )",
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM spike_item")
        .execute(&mut *tx)
        .await?;
    for i in 1..=rows {
        insert_item(&mut tx, i64::from(i)).await?;
    }
    sqlx::query(user_version_sql(SPIKE_SCHEMA_VERSION))
        .execute(&mut *tx)
        .await?;
    tx.commit().await
}

/// Inserts one fake row `item-<n>`.
pub async fn insert_item(conn: &mut SqliteConnection, n: i64) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO spike_item (label) VALUES (?)")
        .bind(format!("item-{n}"))
        .execute(conn)
        .await
        .map(drop)
}

/// Sets `user_version` (simulates an app update).
pub async fn set_version(conn: &mut SqliteConnection, version: i64) -> Result<(), sqlx::Error> {
    sqlx::query(user_version_sql(version))
        .execute(conn)
        .await
        .map(drop)
}

/// `PRAGMA user_version = <n>`: a PRAGMA cannot take a bind parameter, and `n` is an integer.
fn user_version_sql(version: i64) -> AssertSqlSafe<String> {
    AssertSqlSafe(format!("PRAGMA user_version = {version}"))
}

/// SQLite library version (`sqlite_version()`), for the ADR evidence.
pub async fn sqlite_version(conn: &mut SqliteConnection) -> Result<String, sqlx::Error> {
    sqlx::query_scalar("SELECT sqlite_version()")
        .fetch_one(conn)
        .await
}
