//! Prepare: from a backup file to a checked, migrated private copy.

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use harvey_backup::{
    BackupError, BackupFile, Manifest, PreparedCopy, StopFlag, check_foreign_keys, check_integrity,
    record_counts, stop_with,
};
use harvey_db::connect::{snapshot_options, user_version};
use harvey_db::maintenance::ensure_idle;
use harvey_db::migrate::{self, NoopHooks};
use harvey_db::restore::open_prepared;
use harvey_db::{Db, DbConfig, DbError, LATEST_SCHEMA_VERSION, OpenRole, read_only_pool};
use sqlx::{ConnectOptions, Connection, SqliteConnection};

use super::source::NOT_FOUND;
use super::{
    Inner, RecordCount, RestoreImpactProvider, RestorePhase, RestorePreview, RestoreProgress,
    RestoreSource, RestoreWarning,
};
use crate::backup::service::{blocking, task_failed};
use crate::{Actor, CoreError, Id, UtcInstant};

pub(super) type Report = Arc<dyn Fn(RestoreProgress) + Send + Sync>;

const DAMAGED: CoreError = CoreError::Validation {
    field: "backup",
    key: "backup.damaged",
};

/// What the checks learnt about the copy.
pub(super) struct Checked {
    created_at: UtcInstant,
    app_version: String,
    schema_version: u32,
    pub(super) will_migrate: bool,
    record_counts: BTreeMap<String, u64>,
    warnings: Vec<RestoreWarning>,
}

impl Checked {
    pub(super) fn preview(self, prepared_id: Id, expires_at: UtcInstant) -> RestorePreview {
        RestorePreview {
            prepared_id,
            expires_at,
            created_at: self.created_at,
            app_version: self.app_version,
            schema_version: self.schema_version,
            will_migrate: self.will_migrate,
            record_counts: self
                .record_counts
                .into_iter()
                .map(|(table, count)| RecordCount {
                    table,
                    count: u32::try_from(count).unwrap_or(u32::MAX),
                })
                .collect(),
            warnings: self.warnings,
        }
    }
}

/// Every step that has the plaintext in hand runs on a thread or a task that owns it. So when this future is dropped (a
/// cancel), the file is deleted only once SQLite has let go of it: before that, SQLite could create it again.
pub(super) async fn run(
    inner: &Inner,
    actor: Actor,
    source: RestoreSource,
    stop: &StopFlag,
    report: Report,
) -> Result<(PreparedCopy, Checked), CoreError> {
    let parts = &inner.parts;
    let DbConfig {
        data_dir,
        busy_timeout,
        ..
    } = parts.config.clone();

    // Its own connection: a long prepare takes no reader from the services.
    let live = read_only_pool(&data_dir, busy_timeout)
        .await
        .map_err(database)?;
    let mut live = live.acquire().await?.detach();
    ensure_idle(&mut live).await?;
    let live_page_size = page_size(&mut live).await?;

    let path = locate(inner, source).await?;
    let download = |pct| {
        report(RestoreProgress {
            phase: RestorePhase::Download,
            pct,
        });
    };
    parts.cloud.ensure_local(&path, &download).await?;

    report(RestoreProgress {
        phase: RestorePhase::Decrypt,
        pct: None,
    });
    let file = blocking(move || {
        BackupFile::open(&path).map_err(|e| match e {
            BackupError::Io(ErrorKind::NotFound) => NOT_FOUND,
            e => e.into(),
        })
    })
    .await?;
    let reader = file.into_reader(stop.clone(), {
        let report = Arc::clone(&report);
        move |pct| {
            report(RestoreProgress {
                phase: RestorePhase::Decrypt,
                pct: Some(pct),
            });
        }
    });
    let verified = parts.backup.open_backup(actor, reader, None).await?;

    let check = Check {
        busy_timeout,
        live,
        live_page_size,
        stop: stop.clone(),
        report,
        impacts: parts.registry.impacts.clone(),
    };
    let task = tokio::spawn(async move {
        let copy = blocking(move || Ok(verified.into_prepared(&data_dir)?)).await?;
        let checked = check.run(&copy).await?;
        Ok((copy, checked))
    });
    task.await.unwrap_or_else(|_| Err(task_failed()))
}

async fn locate(inner: &Inner, source: RestoreSource) -> Result<PathBuf, CoreError> {
    match source {
        RestoreSource::Listed { id } => inner.parts.locator.locate(&id).await,
        RestoreSource::Picked { token } => match &inner.state().picked {
            Some((id, path)) if id.to_string() == token => Ok(path.clone()),
            _ => Err(NOT_FOUND),
        },
    }
}

struct Check {
    busy_timeout: Duration,
    live: SqliteConnection,
    live_page_size: i64,
    stop: StopFlag,
    report: Report,
    impacts: Vec<Arc<dyn RestoreImpactProvider>>,
}

impl Check {
    async fn run(mut self, copy: &PreparedCopy) -> Result<Checked, CoreError> {
        self.phase(RestorePhase::Check);
        let schema_version = self.check_file(copy).await?;
        let will_migrate = schema_version < LATEST_SCHEMA_VERSION;
        if will_migrate {
            self.phase(RestorePhase::Migrate);
            self.migrate(copy).await?;
        }
        // Also leaves one file alone, without the side files of the migration.
        let mut conn = open_prepared(&copy.database(), self.busy_timeout)
            .await
            .map_err(database)?;
        stop_with(&mut conn, &self.stop).await.map_err(damaged)?;
        check_foreign_keys(&mut conn).await.map_err(damaged)?;
        let record_counts = record_counts(&mut conn).await.map_err(damaged)?;
        let warnings = self.warnings(&mut conn).await?;
        conn.close().await?;
        let Manifest {
            app_version,
            created_at,
            ..
        } = copy.manifest();
        Ok(Checked {
            created_at: instant(created_at)?,
            app_version: app_version.clone(),
            schema_version,
            will_migrate,
            record_counts,
            warnings,
        })
    }

    fn phase(&self, phase: RestorePhase) {
        (self.report)(RestoreProgress { phase, pct: None });
    }

    /// Before anything changes in the copy. Returns its schema version.
    async fn check_file(&self, copy: &PreparedCopy) -> Result<u32, CoreError> {
        let mut conn = snapshot_options(&copy.database(), self.busy_timeout, true)
            .connect()
            .await
            .map_err(|e| damaged(e.into()))?;
        stop_with(&mut conn, &self.stop).await.map_err(damaged)?;
        check_integrity(&mut conn).await.map_err(damaged)?;
        // A negative version, or none: no Harvey wrote it.
        let version = match user_version(&mut conn).await {
            Ok(0) | Err(DbError::Other(_)) => return Err(DAMAGED),
            version => version.map_err(|e| damaged(e.into()))?,
        };
        if version > LATEST_SCHEMA_VERSION {
            return Err(CoreError::SchemaMismatch);
        }
        // SQLite cannot copy between two page sizes. No Harvey build sets one, so no Harvey wrote this file; a `VACUUM`
        // to convert it could renumber the rowids that a full-text table relies on.
        if page_size(&mut conn).await? != self.live_page_size {
            tracing::warn!("backup refused: page size");
            return Err(DAMAGED);
        }
        conn.close().await?;
        Ok(version)
    }

    /// To its end, cancelled or not: it is short, and the copy is thrown away afterwards.
    async fn migrate(&self, copy: &PreparedCopy) -> Result<(), CoreError> {
        let config = DbConfig::new(
            copy.data_dir().clone(),
            OpenRole::App {
                latest_version: LATEST_SCHEMA_VERSION,
            },
        );
        let db = Db::open(config).await.map_err(database)?;
        // No lock and no snapshot: nobody else knows this file.
        let result = migrate::run(&db, &NoopHooks).await;
        db.close().await;
        let error = match result {
            Ok(_) => return Ok(()),
            Err(error) => error,
        };
        if matches!(error, DbError::MigrationFailed { .. }) {
            // Rolled back. Was the backup already inconsistent, or is the migration wrong?
            let mut conn = open_prepared(&copy.database(), self.busy_timeout)
                .await
                .map_err(database)?;
            check_foreign_keys(&mut conn).await.map_err(damaged)?;
        }
        Err(database(error))
    }

    async fn warnings(
        &mut self,
        prepared: &mut SqliteConnection,
    ) -> Result<Vec<RestoreWarning>, CoreError> {
        let mut warnings = Vec::new();
        if self.impacts.is_empty() {
            return Ok(warnings);
        }
        sqlx::query("PRAGMA query_only = ON")
            .execute(&mut *prepared)
            .await?;
        // One snapshot for all of them.
        let mut live = self.live.begin().await?;
        for provider in &self.impacts {
            warnings.extend(provider.warnings(&mut live, prepared).await?);
        }
        Ok(warnings)
    }
}

async fn page_size(conn: &mut SqliteConnection) -> Result<i64, CoreError> {
    Ok(sqlx::query_scalar("PRAGMA page_size")
        .fetch_one(conn)
        .await?)
}

/// The manifest's `2026-12-01T09:30:45Z`.
fn instant(text: &str) -> Result<UtcInstant, CoreError> {
    text.strip_suffix('Z')
        .and_then(|seconds| format!("{seconds}.000Z").parse().ok())
        .ok_or(DAMAGED)
}

/// The error of a check: corruption is a damaged backup here, not a database that cannot be backed up.
fn damaged(e: BackupError) -> CoreError {
    match e {
        BackupError::IntegrityFailed => DAMAGED,
        e => e.into(),
    }
}

/// A full or failing disk is `Storage`: nothing here is retried. See `BackupError`'s mapping.
pub(super) fn database(e: DbError) -> CoreError {
    BackupError::Database(e).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_corruption_makes_a_backup_damaged() {
        assert_eq!(damaged(BackupError::IntegrityFailed), DAMAGED);
        let full = BackupError::Io(ErrorKind::StorageFull);
        assert_eq!(damaged(full), CoreError::Storage);
    }

    #[test]
    fn the_date_of_a_manifest() {
        assert_eq!(
            instant("2026-12-01T09:30:45Z").unwrap().to_string(),
            "2026-12-01T09:30:45.000Z"
        );
        for bad in ["", "Z", "2026-12-01", "2026-12-01T09:30:45.123Z", "Jeanne"] {
            assert_eq!(instant(bad), Err(DAMAGED), "{bad}");
        }
    }
}
