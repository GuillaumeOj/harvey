//! A migrated, optionally seeded database for the reference-list tests, with a test-only table `ref_holder` whose
//! `area_id` follows the referencing-column template of docs/schema.md (list `practice_area`).

#![allow(dead_code)]

pub mod contacts;

use std::sync::Arc;

use harvey_core::migrate::testing::migrated_to;
use harvey_core::reference::{RefList, RefUsage, RefValue, ReferenceService};
use harvey_core::{Actor, CoreError, Ctx, FakeClock, Id, UtcInstant};
use harvey_db::{DataDir, Db, DbConfig, MIGRATIONS, Migration, OpenRole};

pub const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);

pub fn instant(text: &str) -> UtcInstant {
    text.parse().unwrap()
}

/// The referencing-column template, applied to `ref_holder.area_id` → `practice_area`.
pub const HOLDER_SQL: &str = "
CREATE TABLE ref_holder (
    id TEXT NOT NULL PRIMARY KEY,
    area_id TEXT NULL REFERENCES ref_value (id) ON DELETE RESTRICT
) STRICT;

CREATE TRIGGER trg_ref_holder_area_id_list_insert BEFORE INSERT ON ref_holder
WHEN NEW.area_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.area_id) IS NOT 'practice_area'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_ref_holder_area_id_list_update BEFORE UPDATE OF area_id ON ref_holder
WHEN NEW.area_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.area_id) IS NOT 'practice_area'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;
";

/// The test registry: `ref_holder.area_id` references `practice_area`.
pub static USAGES: &[RefUsage] = &[RefUsage {
    table: "ref_holder",
    column: "area_id",
    list: RefList::PracticeArea,
}];

/// A database at the latest schema plus the migration `name`, its clock at [`T0`] and a context acting as the app.
pub async fn migrated_with(name: &str, sql: &str) -> (tempfile::TempDir, FakeClock, Ctx) {
    ctx_with(MIGRATIONS.len(), name, sql).await
}

/// A database with the first `released` migrations, then `sql` as one more named `name`; the clock at [`T0`], and the
/// app as the actor. The folder is deleted when the `TempDir` is dropped.
pub async fn ctx_with(
    released: usize,
    name: &str,
    sql: &str,
) -> (tempfile::TempDir, FakeClock, Ctx) {
    let tmp = tempfile::tempdir().unwrap();
    let mut migrations: Vec<Migration<'_>> = MIGRATIONS[..released].to_vec();
    let version = migrations.last().map_or(0, |m| m.version) + 1;
    migrations.push(Migration { version, name, sql });
    let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
    let db = Arc::new(migrated_to(dir, version, &migrations).await.unwrap());
    let clock = FakeClock::new(T0);
    let ctx = Ctx::new(db, Arc::new(clock.clone()), Actor::app());
    (tmp, clock, ctx)
}

/// Another process on the database of [`migrated_with`], as `harvey-mcp` opens it.
pub async fn second_process(ctx: &Ctx, clock: &FakeClock) -> Ctx {
    let config = DbConfig::new(
        ctx.db().data_dir().clone(),
        OpenRole::Client {
            expected_version: u32::try_from(MIGRATIONS.len()).unwrap() + 1,
        },
    );
    let db = Arc::new(Db::open(config).await.unwrap());
    Ctx::new(db, Arc::new(clock.clone()), Actor::mcp())
}

/// The value of `list` labelled `label`.
pub async fn ref_value(svc: &ReferenceService, list: RefList, label: &str) -> RefValue {
    svc.list(list)
        .await
        .unwrap()
        .into_iter()
        .find(|v| v.label == label)
        .unwrap_or_else(|| panic!("{list} has no {label}"))
}

pub struct Fixture {
    _tmp: tempfile::TempDir,
    pub clock: FakeClock,
    pub ctx: Ctx,
    pub svc: ReferenceService,
}

impl Fixture {
    /// Migrated, with `ref_holder`, not seeded.
    pub async fn empty() -> Self {
        let (tmp, clock, ctx) = migrated_with("ref_holder_triggers", HOLDER_SQL).await;
        let svc = ReferenceService::with_usages(ctx.clone(), USAGES);
        Self {
            _tmp: tmp,
            clock,
            ctx,
            svc,
        }
    }

    /// Migrated and seeded.
    pub async fn seeded() -> Self {
        let f = Self::empty().await;
        assert_eq!(f.svc.seed_defaults_if_empty().await.unwrap(), RefList::ALL);
        f
    }

    /// The value of `list` labelled `label`.
    pub async fn value(&self, list: RefList, label: &str) -> RefValue {
        ref_value(&self.svc, list, label).await
    }

    pub async fn id(&self, list: RefList, label: &str) -> Id {
        self.value(list, label).await.id
    }

    /// `change_log` rows, all entities.
    pub async fn log_count(&self) -> i64 {
        self.scalar("SELECT count(*) FROM change_log").await
    }

    pub async fn scalar(&self, sql: &'static str) -> i64 {
        self.ctx
            .read(|c| Box::pin(async move { Ok(sqlx::query_scalar(sql).fetch_one(c).await?) }))
            .await
            .unwrap()
    }

    /// Inserts a `ref_holder` row (no `change_log`: test plumbing).
    pub async fn hold(&self, area: Option<Id>) -> Result<Id, CoreError> {
        let id = Id::new();
        harvey_db::write(self.ctx.db(), |c| {
            Box::pin(async move {
                sqlx::query("INSERT INTO ref_holder (id, area_id) VALUES (?, ?)")
                    .bind(id)
                    .bind(area)
                    .execute(c)
                    .await?;
                Ok::<_, CoreError>(())
            })
        })
        .await?;
        Ok(id)
    }

    /// Points `holder` at `area`.
    pub async fn rehold(&self, holder: Id, area: Option<Id>) -> Result<(), CoreError> {
        harvey_db::write(self.ctx.db(), |c| {
            Box::pin(async move {
                sqlx::query("UPDATE ref_holder SET area_id = ? WHERE id = ?")
                    .bind(area)
                    .bind(holder)
                    .execute(c)
                    .await?;
                Ok::<_, CoreError>(())
            })
        })
        .await
    }

    /// Deletes a `ref_value` row behind the service's back.
    pub async fn raw_delete(&self, id: Id) -> Result<(), CoreError> {
        harvey_db::write(self.ctx.db(), |c| {
            Box::pin(async move {
                sqlx::query("DELETE FROM ref_value WHERE id = ?")
                    .bind(id)
                    .execute(c)
                    .await?;
                Ok::<_, CoreError>(())
            })
        })
        .await
    }
}

/// The invariant: every seeded list has exactly one default, which is active, and every semantic of a status list
/// keeps at least one active value.
pub async fn check_invariant(svc: &ReferenceService) {
    for list in RefList::ALL {
        let values = svc.list(*list).await.unwrap();
        let defaults: Vec<&RefValue> = values.iter().filter(|v| v.is_default).collect();
        assert_eq!(defaults.len(), 1, "{list}: {} defaults", defaults.len());
        assert!(defaults[0].active, "{list}: inactive default");
        for s in list.semantics() {
            assert!(
                values.iter().any(|v| v.active && v.semantic == Some(*s)),
                "{list}: no active {s}"
            );
        }
    }
}
