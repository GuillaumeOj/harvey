//! Fixture migration sets (`tests/fixtures/migrations/<set>/`) and hooks that record what the runner calls.

use std::path::Path;
use std::sync::Mutex;

use harvey_db::migrate::{HookFuture, MigrationHooks};
use harvey_db::{Db, DbError, Migration};

#[path = "../../src/migration_files.rs"]
mod migration_files;

/// A fixture set read at runtime, named by the same rules as `migrations/`.
pub struct Fixture(Vec<(u32, String, String)>);

impl Fixture {
    pub fn load(set: &str) -> Self {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/migrations")
            .join(set);
        let names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        let list = migration_files::plan(names.iter().map(String::as_str)).unwrap();
        Self(
            list.into_iter()
                .map(|m| {
                    let sql = std::fs::read_to_string(dir.join(&m.file)).unwrap();
                    (m.version, m.name, sql)
                })
                .collect(),
        )
    }

    pub fn migrations(&self) -> Vec<Migration<'_>> {
        self.0
            .iter()
            .map(|(version, name, sql)| Migration {
                version: *version,
                name,
                sql,
            })
            .collect()
    }

    pub fn latest(&self) -> u32 {
        self.0.last().map_or(0, |m| m.0)
    }
}

/// Which hook fails, if any.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Fail {
    #[default]
    None,
    Acquire,
    Snapshot,
    Release,
}

/// Records every hook call; `snapshot_action` runs inside the snapshot hook (to race the runner, for example).
#[derive(Default)]
pub struct Recorder {
    pub calls: Mutex<Vec<String>>,
    pub fail: Fail,
    pub snapshot_action: Option<fn(&Db) -> HookFuture<'_>>,
}

impl Recorder {
    pub fn failing(fail: Fail) -> Self {
        Self {
            fail,
            ..Self::default()
        }
    }

    pub fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }

    fn record(&self, call: String, fails: bool) -> HookFuture<'_> {
        self.calls.lock().unwrap().push(call);
        Box::pin(async move {
            if fails {
                Err(DbError::Other("test.hook_failed"))
            } else {
                Ok(())
            }
        })
    }
}

impl MigrationHooks for Recorder {
    fn acquire_maintenance(&self) -> HookFuture<'_> {
        self.record("acquire".into(), self.fail == Fail::Acquire)
    }

    fn pre_migration_snapshot<'a>(&'a self, db: &'a Db, from: u32, to: u32) -> HookFuture<'a> {
        self.calls
            .lock()
            .unwrap()
            .push(format!("snapshot {from}->{to}"));
        let fails = self.fail == Fail::Snapshot;
        Box::pin(async move {
            if let Some(action) = self.snapshot_action {
                action(db).await?;
            }
            if fails {
                Err(DbError::Other("test.hook_failed"))
            } else {
                Ok(())
            }
        })
    }

    fn release_maintenance(&self) -> HookFuture<'_> {
        self.record("release".into(), self.fail == Fail::Release)
    }
}
