//! The migration runner (feature `migrate`: Harvey.app only, never `harvey-mcp`, the widget or `harvey-ffi`).
//!
//! `run` brings the database from its `PRAGMA user_version` to [`LATEST_SCHEMA_VERSION`](crate::LATEST_SCHEMA_VERSION)
//! in one `BEGIN EXCLUSIVE` transaction on the writer connection, between the maintenance hooks and after a
//! pre-migration snapshot. A newer database is refused before anything runs. See `docs/database.md` § Migrations.

use std::future::Future;
use std::pin::Pin;

use sqlx::{AssertSqlSafe, Connection, SqliteConnection};

use crate::connect::{Db, OpenRole, OpenStatus, user_version, version_status};
use crate::error::DbError;
use crate::log;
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

/// The snapshot half of [`MigrationHooks`], for [`MaintenanceHooks`](crate::MaintenanceHooks), which has the lock half.
/// On its own it cannot run a migration, so none runs without the lock by mistake.
pub trait PreMigrationSnapshot: Send + Sync {
    /// See [`MigrationHooks::pre_migration_snapshot`].
    fn snapshot<'a>(&'a self, db: &'a Db, from: u32, to: u32) -> HookFuture<'a>;
}

/// Hooks that do nothing: for the tests, the development database, and a private copy that nobody else knows.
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

impl PreMigrationSnapshot for NoopHooks {
    fn snapshot<'a>(&'a self, _: &'a Db, _: u32, _: u32) -> HookFuture<'a> {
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
    // Newer than `latest`: `SchemaMismatch` (no downgrade), the same rule as `Db::open`.
    let app = OpenRole::App {
        latest_version: latest,
    };
    if version_status(app, from)? == OpenStatus::Ready {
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
    // The writer pool has one connection: holding it also stops in-process writes for the duration. It never goes
    // back to the pool, on success, error or cancellation: it may be left with `foreign_keys` off, inside a failed
    // transaction, or with state a migration set (a pragma such as `locking_mode`, a temp table or trigger). The pool
    // opens a fresh one, with the standard options (`foreign_keys` on), for the next write.
    let mut conn = db.writer.acquire().await?;
    conn.close_on_drop();
    sqlx::query("PRAGMA foreign_keys = OFF")
        .execute(&mut *conn)
        .await?;
    apply(&mut conn, migrations, from, latest).await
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
            // A failed rollback does not matter: the connection is closed, not reused.
            let _ = tx.rollback().await;
            Err(e)
        }
    }
}
