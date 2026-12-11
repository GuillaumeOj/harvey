//! The migration runner (feature `migrate`: Harvey.app only, never `harvey-mcp`, the widget or `harvey-ffi`).
//!
//! `run` brings the database from its `PRAGMA user_version` to [`LATEST_SCHEMA_VERSION`](crate::LATEST_SCHEMA_VERSION)
//! in one `BEGIN EXCLUSIVE` transaction on the writer connection, between the maintenance hooks and after a
//! pre-migration snapshot. A newer database is refused before anything runs. See `docs/database.md` § Migrations.

use std::future::Future;
use std::ops::{Deref, DerefMut};
use std::pin::Pin;

use sqlx::pool::PoolConnection;
use sqlx::{AssertSqlSafe, Connection, Row, Sqlite, SqliteConnection};

use crate::connect::{Db, OpenRole, OpenStatus};
use crate::error::DbError;
use crate::migration::{MIGRATIONS, Migration};

pub mod testing;
mod validate;

pub use validate::validate;

/// The future a hook returns: boxed, so `&dyn MigrationHooks` works with async hooks.
pub type HookFuture<'a> = Pin<Box<dyn Future<Output = Result<(), DbError>> + Send + 'a>>;

/// What the runner asks of the rest of the app around a migration.
pub trait MigrationHooks: Send + Sync {
    /// Takes the maintenance lock (#35). An error stops the run before anything else.
    fn acquire_maintenance(&self) -> HookFuture<'_>;
    /// Copies the database before it changes (#64), named after `from` and `to`. Not called from version 0.
    /// Any error becomes `DbError::SnapshotFailed` and the schema is not touched.
    fn pre_migration_snapshot<'a>(&'a self, db: &'a Db, from: u32, to: u32) -> HookFuture<'a>;
    /// Releases the maintenance lock. Called once `acquire_maintenance` succeeded, on success and on every error; not
    /// called when the run future is dropped (cancelled) half-way, so the lock must not outlive its holder.
    fn release_maintenance(&self) -> HookFuture<'_>;
}

/// Hooks that do nothing: until #35 and #64 land, and for the development database.
#[derive(Debug, Clone, Copy, Default)]
pub struct NoopHooks;

impl MigrationHooks for NoopHooks {
    fn acquire_maintenance(&self) -> HookFuture<'_> {
        Box::pin(async { Ok(()) })
    }
    fn pre_migration_snapshot<'a>(&'a self, _: &'a Db, _: u32, _: u32) -> HookFuture<'a> {
        Box::pin(async { Ok(()) })
    }
    fn release_maintenance(&self) -> HookFuture<'_> {
        Box::pin(async { Ok(()) })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MigrationOutcome {
    /// Nothing to do; no hook was called.
    UpToDate { version: u32 },
    /// `applied` lists the versions run, in order (`from + 1 ..= to`).
    Migrated {
        from: u32,
        to: u32,
        applied: Vec<u32>,
    },
}

/// Migrates `db` to the embedded [`MIGRATIONS`]. See [`run_with`].
pub async fn run(db: &Db, hooks: &dyn MigrationHooks) -> Result<MigrationOutcome, DbError> {
    run_with(db, hooks, MIGRATIONS).await
}

/// Migrates `db` to the last version of `migrations` (tests pass fixture sets; the app calls [`run`]).
///
/// Errors, in the order they are checked: `Other("db.migrate_client_role")`, `Other("db.migration_invalid")`,
/// `SchemaMismatch` (the database is newer: no hook, nothing written), the acquire error, `SnapshotFailed`,
/// `Busy` (`BEGIN EXCLUSIVE` after the busy timeout), `Other("db.migration_raced")`, `MigrationFailed { version }`,
/// then a release error (only when the migration itself succeeded: the database is then migrated).
#[doc(hidden)]
pub async fn run_with(
    db: &Db,
    hooks: &dyn MigrationHooks,
    migrations: &[Migration<'_>],
) -> Result<MigrationOutcome, DbError> {
    if matches!(db.role(), OpenRole::Client { .. }) {
        return Err(DbError::Other("db.migrate_client_role"));
    }
    validate(migrations)?;
    let latest = migrations.last().map_or(0, |m| m.version);
    let from = {
        let mut conn = db.writer.acquire().await?;
        user_version(&mut conn).await?
    };
    if from > latest {
        return Err(DbError::SchemaMismatch {
            found: from,
            expected: latest,
        });
    }
    if from == latest {
        db.set_status(OpenStatus::Ready);
        return Ok(MigrationOutcome::UpToDate { version: from });
    }

    hooks.acquire_maintenance().await?;
    log(&format!("migrating from {from} to {latest}"));
    let migrated = snapshot_and_migrate(db, hooks, migrations, from, latest).await;
    let released = hooks.release_maintenance().await;
    match migrated {
        Err(e) => {
            log(&format!("migration from {from} failed: {e}"));
            if let Err(release) = released {
                log(&format!(
                    "release after a failed migration failed: {release}"
                ));
            }
            Err(e)
        }
        Ok(applied) => {
            db.set_status(OpenStatus::Ready);
            log(&format!(
                "migrated from {from} to {latest}, applied {applied:?}"
            ));
            released?;
            Ok(MigrationOutcome::Migrated {
                from,
                to: latest,
                applied,
            })
        }
    }
}

/// Versions and error keys only: `DbError`'s `Display` holds no SQL, path or value.
fn log(message: &str) {
    eprintln!("harvey-db: {message}");
}

async fn snapshot_and_migrate(
    db: &Db,
    hooks: &dyn MigrationHooks,
    migrations: &[Migration<'_>],
    from: u32,
    latest: u32,
) -> Result<Vec<u32>, DbError> {
    if from > 0 {
        hooks
            .pre_migration_snapshot(db, from, latest)
            .await
            .map_err(|_| DbError::SnapshotFailed)?;
    }
    // The writer pool has one connection: holding it also stops in-process writes for the duration.
    let mut conn = FkGuard::new(db.writer.acquire().await?);
    let result = match sqlx::query("PRAGMA foreign_keys = OFF")
        .execute(&mut **conn)
        .await
    {
        Ok(_) => apply(&mut conn, migrations, from, latest).await,
        Err(e) => Err(e.into()),
    };
    conn.restore().await;
    // Whatever the outcome, the connection does not go back to the pool: a migration may leave connection-scoped
    // state on it (a pragma such as `locking_mode`, `synchronous` or `recursive_triggers`, a temp table or trigger).
    // The pool opens a fresh one, with the standard options, for the next write.
    conn.close_on_drop();
    result
}

/// `BEGIN EXCLUSIVE`, every pending migration with its foreign-key check, `user_version`, `COMMIT`. Any error rolls
/// back (sqlx also rolls back when the transaction is dropped).
async fn apply(
    conn: &mut SqliteConnection,
    migrations: &[Migration<'_>],
    from: u32,
    latest: u32,
) -> Result<Vec<u32>, DbError> {
    let mut tx = conn.begin_with("BEGIN EXCLUSIVE").await.map_err(|e| {
        let e = DbError::from(e);
        if e.is_busy() { DbError::Busy } else { e }
    })?;
    let result = async {
        if user_version(&mut tx).await? != from {
            return Err(DbError::Other("db.migration_raced"));
        }
        let mut applied = Vec::new();
        for m in migrations.iter().filter(|m| m.version > from) {
            let failed = DbError::MigrationFailed { version: m.version };
            sqlx::raw_sql(AssertSqlSafe(m.sql))
                .execute(&mut *tx)
                .await
                .map_err(|_| failed.clone())?;
            let violation = sqlx::query("PRAGMA foreign_key_check")
                .fetch_optional(&mut *tx)
                .await
                .map_err(|_| failed.clone())?;
            if violation.is_some() {
                return Err(failed);
            }
            applied.push(m.version);
        }
        sqlx::query(AssertSqlSafe(format!("PRAGMA user_version = {latest}")))
            .execute(&mut *tx)
            .await?;
        Ok(applied)
    }
    .await;
    match result {
        Ok(applied) => {
            tx.commit().await?;
            Ok(applied)
        }
        Err(e) => {
            // A failed rollback is handled by `FkGuard`: the connection is then closed, not reused.
            let _ = tx.rollback().await;
            Err(e)
        }
    }
}

async fn user_version(conn: &mut SqliteConnection) -> Result<u32, DbError> {
    let raw: i64 = sqlx::query("PRAGMA user_version")
        .fetch_one(conn)
        .await?
        .try_get(0)?;
    u32::try_from(raw).map_err(|_| DbError::Other("db.user_version_range"))
}

/// The writer connection while `foreign_keys` may be off. Unless [`FkGuard::restore`] turned them back on (and saw
/// it), dropping the guard closes the connection instead of returning it to the pool, so a cancelled or failed run
/// never leaves the pool with FKs off or inside a transaction. (A finished run closes it in any case.)
struct FkGuard {
    conn: PoolConnection<Sqlite>,
    restored: bool,
}

impl FkGuard {
    fn new(conn: PoolConnection<Sqlite>) -> Self {
        Self {
            conn,
            restored: false,
        }
    }

    /// `PRAGMA foreign_keys = ON` then reads it back: the pragma is a silent no-op inside a transaction.
    async fn restore(&mut self) {
        let on = async {
            if self.conn.is_in_transaction() {
                return false;
            }
            sqlx::query("PRAGMA foreign_keys = ON")
                .execute(&mut *self.conn)
                .await
                .is_ok()
                && foreign_keys_on(&mut self.conn).await
        }
        .await;
        self.restored = on;
    }
}

async fn foreign_keys_on(conn: &mut SqliteConnection) -> bool {
    match sqlx::query("PRAGMA foreign_keys").fetch_one(conn).await {
        Ok(row) => row.try_get::<i64, _>(0).is_ok_and(|v| v == 1),
        Err(_) => false,
    }
}

impl Deref for FkGuard {
    type Target = PoolConnection<Sqlite>;
    fn deref(&self) -> &Self::Target {
        &self.conn
    }
}

impl DerefMut for FkGuard {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.conn
    }
}

impl Drop for FkGuard {
    fn drop(&mut self) {
        if !self.restored {
            log("writer connection closed: foreign_keys could not be restored");
            self.conn.close_on_drop();
        }
    }
}
