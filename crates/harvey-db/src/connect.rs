//! The connection factory: the one way Harvey.app, `harvey-mcp` and the widget open the live database.

use std::fs::{DirBuilder, OpenOptions};
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::AtomicU32;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{ConnectOptions, Row, SqlitePool};

use crate::error::DbError;
use crate::paths::DataDir;
use crate::tx::RetryPolicy;

/// Who is opening the database, and therefore what it may do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenRole {
    /// Harvey.app: may create the directory (0700) and the file (0600), and migrate (feature `migrate`).
    App { latest_version: u32 },
    /// `harvey-mcp`, the widget: never creates, never migrates.
    Client { expected_version: u32 },
}

#[derive(Debug, Clone)]
pub struct DbConfig {
    pub data_dir: DataDir,
    pub role: OpenRole,
    pub busy_timeout: Duration,
    pub reader_connections: u32,
    pub retry: RetryPolicy,
}

impl DbConfig {
    /// Defaults: 5 s busy timeout, 4 reader connections, the default retry policy.
    #[must_use]
    pub fn new(data_dir: DataDir, role: OpenRole) -> Self {
        Self {
            data_dir,
            role,
            busy_timeout: Duration::from_secs(5),
            reader_connections: 4,
            retry: RetryPolicy::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenStatus {
    Ready,
    /// App role only: the schema is older than `latest_version` (the migration runner acts on it).
    NeedsMigration {
        from: u32,
    },
}

/// One writer connection and a small pool of read-only connections on the same file.
#[derive(Debug)]
pub struct Db {
    data_dir: DataDir,
    pub(crate) writer: SqlitePool,
    pub(crate) reader: SqlitePool,
    pub(crate) retry: RetryPolicy,
    /// Test seam: number of upcoming write commits to fail with `SQLITE_BUSY`.
    pub(crate) commit_faults: AtomicU32,
    /// Interior: the migration runner turns `NeedsMigration` into `Ready`.
    status: Mutex<OpenStatus>,
    role: OpenRole,
}

impl Db {
    pub async fn open(config: DbConfig) -> Result<Self, DbError> {
        let path = config.data_dir.database();
        match config.role {
            OpenRole::App { .. } => create_app_files(config.data_dir.dir(), &path)?,
            OpenRole::Client { .. } => match std::fs::metadata(&path) {
                // An empty file is "not initialised" too: a client opening it would make SQLite write a header and
                // switch it to WAL, which a client must never do.
                Ok(m) if m.len() == 0 => return Err(DbError::NotInitialised),
                Ok(_) => {}
                Err(e) if e.kind() == ErrorKind::NotFound => return Err(DbError::NotInitialised),
                Err(e) => return Err(e.into()),
            },
        }

        let writer = SqlitePoolOptions::new()
            .max_connections(1)
            .acquire_timeout(config.busy_timeout)
            .connect_with(connect_options(&path, config.busy_timeout))
            .await?;
        let reader = SqlitePoolOptions::new()
            .max_connections(config.reader_connections.max(1))
            .acquire_timeout(config.busy_timeout)
            .connect_with(read_only_options(&path, config.busy_timeout))
            .await;
        let reader = match reader {
            Ok(r) => r,
            Err(e) => {
                writer.close().await;
                return Err(e.into());
            }
        };

        match check(&writer, config.role).await {
            Ok(status) => Ok(Self {
                data_dir: config.data_dir,
                writer,
                reader,
                retry: config.retry,
                commit_faults: AtomicU32::new(0),
                status: Mutex::new(status),
                role: config.role,
            }),
            Err(e) => {
                writer.close().await;
                reader.close().await;
                Err(e)
            }
        }
    }

    #[must_use]
    pub fn status(&self) -> OpenStatus {
        *self
            .status
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    #[cfg(feature = "migrate")]
    pub(crate) fn set_status(&self, status: OpenStatus) {
        *self
            .status
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = status;
    }

    /// Where the database is: a backup snapshot opens its own connection there.
    #[must_use]
    pub fn data_dir(&self) -> &DataDir {
        &self.data_dir
    }

    #[must_use]
    pub fn role(&self) -> OpenRole {
        self.role
    }

    /// True once [`close`](Self::close) ran (on this `Db` or a clone of its pools).
    #[must_use]
    pub fn is_closed(&self) -> bool {
        self.writer.is_closed() || self.reader.is_closed()
    }

    /// Closes both pools. Later calls fail with `DbError::Other("db.pool_closed")`.
    pub async fn close(&self) {
        self.writer.close().await;
        self.reader.close().await;
    }

    /// Test seam: the next `n` write commits fail with `SQLITE_BUSY` (the closure must then be re-run).
    #[doc(hidden)]
    pub fn inject_commit_busy(&self, n: u32) {
        self.commit_faults
            .store(n, std::sync::atomic::Ordering::SeqCst);
    }
}

/// A dedicated read-only pool of one connection on the database of `data_dir`, with the same options as the [`Db`]
/// pools (pragmas, busy timeout) plus `query_only`. It is separate from every `Db`'s reader pool, so a long-lived
/// consumer (the change feed of Harvey.app) never takes a reader away from the services. It never creates the file.
pub async fn read_only_pool(
    data_dir: &DataDir,
    busy_timeout: Duration,
) -> Result<SqlitePool, DbError> {
    Ok(SqlitePoolOptions::new()
        .max_connections(1)
        .acquire_timeout(busy_timeout)
        .connect_with(read_only_options(&data_dir.database(), busy_timeout))
        .await?)
}

/// The single place that builds connection options: every constructor in this module starts from here. A future
/// SQLCipher `PRAGMA key` (§1.4) goes here, as the first pragma, so that every connection gets it: both pools and the
/// backup snapshot. The restore copy's two `rusqlite` connections cannot start from here: [`open_for_copy`], just below,
/// needs the same pragma.
fn base_options(path: &Path, busy_timeout: Duration) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(false)
        .busy_timeout(busy_timeout)
}

/// The options that write the marks of the restore copy into the prepared file (`restore::copy_into_live`): a private
/// file nothing else has open. `journal_mode = DELETE` leaves one self-contained file, whatever the migration runner
/// left behind.
#[cfg(feature = "restore")]
pub(crate) fn prepared_options(path: &Path, busy_timeout: Duration) -> SqliteConnectOptions {
    base_options(path, busy_timeout)
        .journal_mode(SqliteJournalMode::Delete)
        .foreign_keys(true)
        .disable_statement_logging()
}

/// The two connections of the restore copy (`restore::copy_into_live`), the only ones outside sqlx, which has no backup
/// API: `(prepared, read-only; live, read-write)`. Neither creates a file.
///
/// `synchronous = FULL` on the live one: the copy is on disk when it returns, not at the next checkpoint. With
/// `fullfsync`, because a plain `fsync` on macOS leaves the data in the drive's cache, where a power cut loses it
/// (no effect elsewhere). Its journal mode is not set: the file says WAL, and the copy keeps it.
#[cfg(feature = "restore")]
pub(crate) fn open_for_copy(
    prepared: &Path,
    live: &Path,
    busy_timeout: Duration,
) -> Result<(rusqlite::Connection, rusqlite::Connection), DbError> {
    use rusqlite::{Connection, OpenFlags};

    let open = |path, access| {
        let conn = Connection::open_with_flags(path, access | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
        conn.busy_timeout(busy_timeout)?;
        Ok::<_, DbError>(conn)
    };
    let source = open(prepared, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let target = open(live, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    target.pragma_update(None, "synchronous", "FULL")?;
    target.pragma_update(None, "fullfsync", "ON")?;
    Ok((source, target))
}

/// The pool options: [`base_options`] in WAL mode.
fn connect_options(path: &Path, busy_timeout: Duration) -> SqliteConnectOptions {
    base_options(path, busy_timeout)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .synchronous(SqliteSynchronous::Normal)
}

/// The options of a backup snapshot's own connection (`harvey-backup`): read-only, so it never takes the writer, and
/// without the switch to WAL. SQLite keeps its temporary data in memory, so no plaintext reaches `$TMPDIR`. No
/// statement logging: sqlx warns about slow statements, and a long `VACUUM` is not news.
///
/// `immutable` is only for a file that nothing else opens or changes (the copy): no lock, no `-wal`, no `-shm`.
#[must_use]
pub fn snapshot_options(
    path: &Path,
    busy_timeout: Duration,
    immutable: bool,
) -> SqliteConnectOptions {
    base_options(path, busy_timeout)
        .read_only(true)
        .immutable(immutable)
        .pragma("temp_store", "MEMORY")
        .disable_statement_logging()
}

/// The reader options: [`connect_options`] with `query_only`, so a write through them fails.
fn read_only_options(path: &Path, busy_timeout: Duration) -> SqliteConnectOptions {
    connect_options(path, busy_timeout).pragma("query_only", "ON")
}

/// App role: directory 0700 and an empty file 0600 so the WAL and SHM files inherit owner-only access.
fn create_app_files(dir: &Path, db: &Path) -> Result<(), DbError> {
    DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    match OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(db)
    {
        Ok(_) => Ok(()),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e.into()),
    }
}

/// Startup probes on the writer, then the schema version rules.
async fn check(writer: &SqlitePool, role: OpenRole) -> Result<OpenStatus, DbError> {
    let mode: String = sqlx::query("PRAGMA journal_mode")
        .fetch_one(writer)
        .await?
        .try_get(0)?;
    if !mode.eq_ignore_ascii_case("wal") {
        return Err(DbError::Other("db.wal_unavailable"));
    }
    let mut conn = writer.acquire().await?;
    let fts = sqlx::query("CREATE VIRTUAL TABLE temp.fts_probe USING fts5(x)")
        .execute(&mut *conn)
        .await;
    if let Err(e) = fts {
        // A busy or I/O failure is not proof that FTS5 is missing: keep its real cause.
        let e = DbError::from(e);
        return Err(if e.is_busy() {
            e
        } else {
            DbError::Other("db.fts5_unavailable")
        });
    }
    sqlx::query("DROP TABLE temp.fts_probe")
        .execute(&mut *conn)
        .await?;
    let json: i64 = sqlx::query("SELECT json_valid('{}')")
        .fetch_one(&mut *conn)
        .await
        .map_err(|_| DbError::Other("db.json1_unavailable"))?
        .try_get(0)?;
    if json != 1 {
        return Err(DbError::Other("db.json1_unavailable"));
    }
    let found = user_version(&mut conn).await?;
    version_status(role, found)
}

/// `PRAGMA user_version`: the schema version. A negative one is an error (`db.user_version_range`).
pub async fn user_version(conn: &mut sqlx::SqliteConnection) -> Result<u32, DbError> {
    let raw: i64 = sqlx::query("PRAGMA user_version")
        .fetch_one(conn)
        .await?
        .try_get(0)?;
    u32::try_from(raw).map_err(|_| DbError::Other("db.user_version_range"))
}

pub(crate) fn version_status(role: OpenRole, found: u32) -> Result<OpenStatus, DbError> {
    match role {
        OpenRole::Client { expected_version } => match found {
            0 => Err(DbError::NotInitialised),
            v if v != expected_version => Err(DbError::SchemaMismatch {
                found: v,
                expected: expected_version,
            }),
            _ => Ok(OpenStatus::Ready),
        },
        OpenRole::App { latest_version } => match found {
            v if v > latest_version => Err(DbError::SchemaMismatch {
                found: v,
                expected: latest_version,
            }),
            v if v < latest_version => Ok(OpenStatus::NeedsMigration { from: v }),
            _ => Ok(OpenStatus::Ready),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(feature = "restore")]
    #[test]
    fn the_restore_copy_syncs_the_live_file_to_the_drive() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = ["prepared.sqlite", "live.sqlite"].map(|name| tmp.path().join(name));
        for path in &paths {
            std::fs::File::create(path).unwrap();
        }
        let (_, live) = open_for_copy(&paths[0], &paths[1], Duration::from_millis(50)).unwrap();
        let pragma = |name| {
            live.pragma_query_value(None, name, |row| row.get::<_, i64>(0))
                .unwrap()
        };
        assert_eq!((pragma("synchronous"), pragma("fullfsync")), (2, 1));
    }

    #[test]
    fn version_matrix() {
        let client = OpenRole::Client {
            expected_version: 3,
        };
        assert_eq!(version_status(client, 0), Err(DbError::NotInitialised));
        assert_eq!(
            version_status(client, 2),
            Err(DbError::SchemaMismatch {
                found: 2,
                expected: 3
            })
        );
        assert_eq!(
            version_status(client, 4),
            Err(DbError::SchemaMismatch {
                found: 4,
                expected: 3
            })
        );
        assert_eq!(version_status(client, 3), Ok(OpenStatus::Ready));
        let app = OpenRole::App { latest_version: 3 };
        assert_eq!(
            version_status(app, 0),
            Ok(OpenStatus::NeedsMigration { from: 0 })
        );
        assert_eq!(
            version_status(app, 2),
            Ok(OpenStatus::NeedsMigration { from: 2 })
        );
        assert_eq!(version_status(app, 3), Ok(OpenStatus::Ready));
        assert_eq!(
            version_status(app, 4),
            Err(DbError::SchemaMismatch {
                found: 4,
                expected: 3
            })
        );
    }
}
