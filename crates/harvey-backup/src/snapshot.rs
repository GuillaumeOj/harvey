//! A verified copy of the live database, made without ever holding the writer.

use std::collections::BTreeMap;
use std::fmt;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use harvey_db::time::{Clock, UtcInstant};
use harvey_db::{DataDir, DbError};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, SqliteConnection};

use crate::archive::MAX_ENTRY_SIZE;
use crate::error::BackupError;
use crate::temp::TempFile;

const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
/// SQLite virtual machine steps between two looks at the cancellation flag.
const CANCEL_CHECK_STEPS: i32 = 10_000;

/// The live database's own `integrity_check`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LiveDb {
    Ok,
    /// The live database is damaged, but this copy of it is sound: maybe the best one left.
    Failed,
}

/// A checked plaintext copy of the live database, in a private temp file deleted on drop.
pub struct Snapshot {
    pub(crate) file: TempFile,
    pub(crate) data_dir: DataDir,
    pub(crate) created_at: UtcInstant,
    pub(crate) live_db: LiveDb,
    pub(crate) facts: Facts,
}

/// No path.
impl fmt::Debug for Snapshot {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Snapshot")
            .field("created_at", &self.created_at)
            .field("live_db", &self.live_db)
            .field("facts", &self.facts)
            .finish_non_exhaustive()
    }
}

/// What the manifest says about the copy, read from the copy itself.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Facts {
    pub(crate) schema_version: u32,
    pub(crate) record_counts: BTreeMap<String, u64>,
    /// `None` when the schema has no `change_log` yet, or it is empty.
    pub(crate) last_change_log_id: Option<i64>,
}

impl Snapshot {
    #[must_use]
    pub fn live_db(&self) -> LiveDb {
        self.live_db
    }
}

/// Copies the database of `data_dir`, whatever its schema version, and checks the copy.
///
/// It works on its own read-only connection, so writers go on during the copy. When the live database is damaged but the
/// copy is sound, the snapshot is made and says so ([`Snapshot::live_db`]).
///
/// Dropping the future interrupts SQLite; the temp file goes as soon as SQLite has let go of it. Needs a Tokio runtime.
///
/// # Errors
///
/// [`BackupError::IntegrityFailed`] (corrupt copy, or corruption met while copying), [`BackupError::TooLarge`],
/// [`BackupError::Io`], [`BackupError::Database`].
pub async fn snapshot(data_dir: &DataDir, clock: &dyn Clock) -> Result<Snapshot, BackupError> {
    let file = TempFile::create(data_dir)?;
    let created_at = clock.now();
    let data_dir = data_dir.clone();
    let cancel = CancelOnDrop::default();
    let cancelled = Arc::clone(&cancel.0);
    // Its own task, because it must outlive a dropped caller: SQLite would create the file again if it were deleted
    // just before `VACUUM INTO` opens it.
    let task = tokio::spawn(async move {
        let live_db = copy(&data_dir.database(), file.path(), &cancelled).await?;
        check_size(file.file().metadata()?.len())?;
        let facts = inspect(file.path(), &cancelled).await?;
        Ok(Snapshot {
            file,
            data_dir,
            created_at,
            live_db,
            facts,
        })
    });
    task.await
        .unwrap_or(Err(BackupError::Database(DbError::Other(
            "backup.snapshot_task",
        ))))
}

#[derive(Default)]
struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

fn check_size(len: u64) -> Result<(), BackupError> {
    if len > MAX_ENTRY_SIZE {
        return Err(BackupError::TooLarge);
    }
    Ok(())
}

/// Checks `live`, then `VACUUM INTO` the empty file `out`.
async fn copy(live: &Path, out: &Path, cancelled: &Arc<AtomicBool>) -> Result<LiveDb, BackupError> {
    let out = out
        .to_str()
        .ok_or(BackupError::Io(ErrorKind::InvalidFilename))?;
    let mut conn = open(live, false, cancelled).await?;
    let live_db = match check_integrity(&mut conn).await {
        Ok(()) => LiveDb::Ok,
        Err(BackupError::IntegrityFailed) => LiveDb::Failed,
        Err(e) => return Err(e),
    };
    sqlx::query("VACUUM INTO ?")
        .bind(out)
        .persistent(false)
        .execute(&mut conn)
        .await?;
    conn.close().await?;
    Ok(live_db)
}

/// Checks the copy and reads what the manifest needs.
async fn inspect(copy: &Path, cancelled: &Arc<AtomicBool>) -> Result<Facts, BackupError> {
    let mut conn = open(copy, true, cancelled).await?;
    check_integrity(&mut conn).await?;
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut conn)
        .await?;
    let schema_version = u32::try_from(version)
        .map_err(|_| BackupError::Database(DbError::Other("db.user_version_range")))?;
    // `table` leaves out views, virtual tables (FTS) and their shadow tables.
    let tables: Vec<String> = sqlx::query_scalar(
        r"SELECT name FROM pragma_table_list
          WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite\_%' ESCAPE '\'",
    )
    .fetch_all(&mut conn)
    .await?;
    let mut record_counts = BTreeMap::new();
    for table in tables {
        let quoted = table.replace('"', "\"\"");
        let count: i64 =
            sqlx::query_scalar(AssertSqlSafe(format!("SELECT count(*) FROM \"{quoted}\"")))
                .fetch_one(&mut conn)
                .await?;
        record_counts.insert(table, count.unsigned_abs());
    }
    let last_change_log_id = if record_counts.contains_key("change_log") {
        sqlx::query_scalar("SELECT max(id) FROM change_log")
            .fetch_one(&mut conn)
            .await?
    } else {
        None
    };
    conn.close().await?;
    Ok(Facts {
        schema_version,
        record_counts,
        last_change_log_id,
    })
}

/// A read-only connection. SQLite keeps its own temporary data in memory, so no plaintext reaches `$TMPDIR`. `immutable`
/// is for the copy, which nobody else opens: no lock, no `-wal`, no `-shm`.
async fn open(
    path: &Path,
    immutable: bool,
    cancelled: &Arc<AtomicBool>,
) -> Result<SqliteConnection, BackupError> {
    let mut conn = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(false)
        .read_only(true)
        .immutable(immutable)
        .busy_timeout(BUSY_TIMEOUT)
        .pragma("temp_store", "MEMORY")
        // sqlx logs slow statements as warnings, and a long VACUUM is not news.
        .disable_statement_logging()
        .connect()
        .await?;
    let cancelled = Arc::clone(cancelled);
    conn.lock_handle()
        .await?
        .set_progress_handler(CANCEL_CHECK_STEPS, move || {
            !cancelled.load(Ordering::Relaxed)
        });
    Ok(conn)
}

/// `IntegrityFailed` unless SQLite answers `ok`. Its report names tables and rows: it is dropped here.
async fn check_integrity(conn: &mut SqliteConnection) -> Result<(), BackupError> {
    let report: String = sqlx::query_scalar("PRAGMA integrity_check(1)")
        .fetch_one(conn)
        .await?;
    if report == "ok" {
        Ok(())
    } else {
        Err(BackupError::IntegrityFailed)
    }
}

#[cfg(test)]
mod tests {
    use sqlx::Executor;

    use super::*;

    /// The file of a small database, closed.
    async fn database(dir: &Path) -> std::path::PathBuf {
        let path = dir.join("copy.sqlite");
        let mut conn = SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true)
            .connect()
            .await
            .unwrap();
        conn.execute(
            r#"CREATE TABLE "odd ""name" (v TEXT);
               INSERT INTO "odd ""name" WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
               SELECT hex(randomblob(40)) FROM n;
               CREATE VIEW seen AS SELECT 1;
               CREATE TABLE sqlitefan (v INTEGER);
               PRAGMA user_version = 4;"#,
        )
        .await
        .unwrap();
        conn.close().await.unwrap();
        path
    }

    #[tokio::test]
    async fn facts_come_from_the_copy() {
        let dir = tempfile::tempdir().unwrap();
        let path = database(dir.path()).await;
        let facts = inspect(&path, &Arc::default()).await.unwrap();
        assert_eq!(
            facts,
            Facts {
                schema_version: 4,
                record_counts: BTreeMap::from([
                    ("odd \"name".to_owned(), 500),
                    ("sqlitefan".to_owned(), 0)
                ]),
                last_change_log_id: None,
            }
        );
    }

    #[tokio::test]
    async fn a_corrupt_copy_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = database(dir.path()).await;
        let mut bytes = std::fs::read(&path).unwrap();
        let at = bytes.len() / 2 / 4096 * 4096;
        bytes[at..at + 64].fill(0xff);
        std::fs::write(&path, &bytes).unwrap();
        let error = inspect(&path, &Arc::default()).await.unwrap_err();
        assert_eq!(error, BackupError::IntegrityFailed);
        // Not even a database any more.
        std::fs::write(&path, [0x42; 8192]).unwrap();
        let error = inspect(&path, &Arc::default()).await.unwrap_err();
        assert_eq!(error, BackupError::IntegrityFailed);
    }

    #[tokio::test]
    async fn a_negative_user_version_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = database(dir.path()).await;
        let mut bytes = std::fs::read(&path).unwrap();
        bytes[60..64].copy_from_slice(&(-1i32).to_be_bytes());
        std::fs::write(&path, &bytes).unwrap();
        let error = inspect(&path, &Arc::default()).await.unwrap_err();
        assert_eq!(
            error,
            BackupError::Database(DbError::Other("db.user_version_range"))
        );
    }

    #[test]
    fn the_ustar_limit() {
        assert_eq!(check_size(MAX_ENTRY_SIZE), Ok(()));
        assert_eq!(check_size(MAX_ENTRY_SIZE + 1), Err(BackupError::TooLarge));
        assert_eq!(MAX_ENTRY_SIZE, 8 * 1024 * 1024 * 1024 - 1);
    }
}
