//! Helpers for schema tests: "from each released schema" (§11). Every schema issue reuses them.

use super::{NoopHooks, run_with};
use crate::connect::{Db, DbConfig, OpenRole};
use crate::error::DbError;
use crate::migration::Migration;
use crate::paths::DataDir;

/// Opens (creating it if needed) the database of `dir` as the app and applies `migrations` `1..=version` with
/// [`NoopHooks`]. Insert rows written against that schema, then run the runner to the latest version and check
/// that they survive.
pub async fn migrated_to(
    dir: DataDir,
    version: u32,
    migrations: &[Migration<'_>],
) -> Result<Db, DbError> {
    let upto: Vec<Migration<'_>> = migrations
        .iter()
        .copied()
        .filter(|m| m.version <= version)
        .collect();
    if upto.last().map_or(0, |m| m.version) != version {
        return Err(DbError::Other("db.migration_unknown_version"));
    }
    let db = Db::open(DbConfig::new(
        dir,
        OpenRole::App {
            latest_version: version,
        },
    ))
    .await?;
    if let Err(e) = run_with(&db, &NoopHooks, &upto).await {
        db.close().await;
        return Err(e);
    }
    Ok(db)
}
