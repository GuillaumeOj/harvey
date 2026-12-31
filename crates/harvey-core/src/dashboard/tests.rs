//! `DashboardService` over fake repositories, `run_section`, and the SQL repository on a migrated database.

use std::sync::Arc;

use harvey_db::time::fixtures::MIDNIGHT_CROSSINGS;
use harvey_db::{DataDir, LATEST_SCHEMA_VERSION, MIGRATIONS};
use sqlx::SqliteConnection;
use tempfile::TempDir;

use super::service::{kind, run_section};
use super::*;
use crate::migrate::testing::migrated_to;
use crate::{Actor, CoreError, Ctx, FakeClock, LocalDate, UtcInstant};

const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);

/// A repository whose `welcome` returns a canned result and ignores the connection.
struct Fake(Result<Option<Welcome>, CoreError>);

impl DashboardRepo for Fake {
    fn welcome<'c>(
        &'c self,
        _conn: &'c mut SqliteConnection,
        _query: DashboardQuery,
    ) -> impl Future<Output = Result<Option<Welcome>, CoreError>> + Send + 'c {
        std::future::ready(self.0.clone())
    }
}

struct Env {
    _tmp: TempDir,
    ctx: Ctx,
    clock: Arc<FakeClock>,
}

async fn env() -> Env {
    let tmp = tempfile::tempdir().unwrap();
    let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
    let db = Arc::new(
        migrated_to(dir, LATEST_SCHEMA_VERSION, MIGRATIONS)
            .await
            .unwrap(),
    );
    let clock = Arc::new(FakeClock::new(T0));
    Env {
        _tmp: tmp,
        ctx: Ctx::new(db, clock.clone(), Actor::app()),
        clock,
    }
}

fn day(text: &str) -> LocalDate {
    text.parse().unwrap()
}

#[tokio::test]
async fn the_backup_section_is_the_callers_and_fails_alone() {
    let env = env().await;
    let today = day("2026-06-01");
    let svc = DashboardService::with_repo(env.ctx.clone(), Fake(Ok(None)));
    let section = BackupSection {
        alert: Some(DashboardBackupAlert::FolderNotSet),
        last_success_at: None,
        last_attempt_failed: false,
        recovery_key_saved: false,
        encrypted: true,
    };
    let shown = svc.get(today, Ok(Some(section.clone()))).await.unwrap();
    assert_eq!(
        serde_json::to_value(shown.cards.backup).unwrap(),
        serde_json::json!({
            "alert": "folder_not_set",
            "last_success_at": null,
            "last_attempt_failed": false,
            "recovery_key_saved": false,
            "encrypted": true,
        })
    );
    let failed = svc.get(today, Err(CoreError::Internal)).await.unwrap();
    assert_eq!(failed.cards.backup, None);
    assert_eq!(failed.failed, [DashboardSection::Backup]);
    let fatal = svc.get(today, Err(CoreError::Storage)).await;
    assert_eq!(fatal, Err(CoreError::Storage));
}

#[tokio::test]
async fn welcome_on_and_off() {
    let env = env().await;
    let today = day("2026-06-01");
    let on = DashboardService::with_repo(env.ctx.clone(), Fake(Ok(Some(Welcome {}))));
    assert_eq!(
        on.get(today, Ok(None)).await.unwrap(),
        Dashboard {
            today,
            cards: DashboardCards {
                welcome: Some(Welcome {}),
                backup: None
            },
            failed: vec![],
        }
    );
    let off = DashboardService::with_repo(env.ctx.clone(), Fake(Ok(None)));
    let dashboard = off.get(today, Ok(None)).await.unwrap();
    assert_eq!(dashboard.cards.welcome, None);
    assert!(dashboard.failed.is_empty());
}

#[tokio::test]
async fn a_failing_section_is_listed_and_empty() {
    let env = env().await;
    let svc = DashboardService::with_repo(env.ctx.clone(), Fake(Err(CoreError::Internal)));
    let dashboard = svc.get(day("2026-06-01"), Ok(None)).await.unwrap();
    assert_eq!(dashboard.cards.welcome, None);
    assert_eq!(dashboard.failed, vec![DashboardSection::Welcome]);
}

#[tokio::test]
async fn a_fatal_error_fails_the_call() {
    let env = env().await;
    for error in [CoreError::Maintenance, CoreError::SchemaMismatch] {
        let svc = DashboardService::with_repo(env.ctx.clone(), Fake(Err(error)));
        assert_eq!(
            svc.get(day("2026-06-01"), Ok(None)).await.unwrap_err(),
            error
        );
    }
}

#[tokio::test]
async fn a_storage_error_fails_the_call() {
    let env = env().await;
    let svc = DashboardService::with_repo(env.ctx.clone(), Fake(Err(CoreError::Storage)));
    assert_eq!(
        svc.get(day("2026-06-01"), Ok(None)).await.unwrap_err(),
        CoreError::Storage
    );
}

#[tokio::test]
async fn the_sql_repository_shows_welcome_until_clients_exist() {
    let env = env().await;
    let svc = DashboardService::new(env.ctx.clone());
    let welcome = async || {
        let dashboard = svc.get(day("2026-06-01"), Ok(None)).await.unwrap();
        assert!(dashboard.failed.is_empty());
        dashboard.cards.welcome
    };
    assert_eq!(welcome().await, Some(Welcome {}));

    exec(
        &env.ctx,
        "INSERT INTO ref_value VALUES ('v', 'client_status', 'Actif', NULL, 'pin', 0, 'active', 1, 1, \
         't', 't', '0190a5c0-0000-7000-8000-000000000001', '0190a5c0-0000-7000-8000-000000000001'); \
         INSERT INTO company (id, name, search_name, created_at, updated_at, created_by, updated_by) VALUES \
         ('co', 'Acme', 'acme', 't', 't', '0190a5c0-0000-7000-8000-000000000001', \
         '0190a5c0-0000-7000-8000-000000000001'); \
         INSERT INTO client (id, company_id, stage, client_status_id, is_professional, mcp_excluded, created_at, \
         updated_at, created_by, updated_by) VALUES ('cl', 'co', 'client', 'v', 1, 0, 't', 't', \
         '0190a5c0-0000-7000-8000-000000000001', '0190a5c0-0000-7000-8000-000000000001');",
    )
    .await;
    assert_eq!(welcome().await, None);

    exec(&env.ctx, "UPDATE client SET archived_at = 't';").await;
    assert_eq!(welcome().await, None);
}

async fn exec(ctx: &Ctx, sql: &'static str) {
    harvey_db::write(ctx.db(), |c| {
        Box::pin(async move {
            sqlx::raw_sql(sql).execute(c).await?;
            Ok::<_, CoreError>(())
        })
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn today_follows_the_clock_across_midnights() {
    let env = env().await;
    let svc = DashboardService::new(env.ctx.clone());
    for crossing in MIDNIGHT_CROSSINGS {
        env.clock.set(UtcInstant::from_millisecond_unchecked(
            crossing.midnight.as_millisecond() - 1,
        ));
        assert_eq!(svc.today(), crossing.date_before, "{}", crossing.name);
        env.clock.set(crossing.midnight);
        assert_eq!(svc.today(), crossing.date_after, "{}", crossing.name);
    }
}

#[test]
fn run_section_passes_values_through() {
    let mut failed = vec![];
    assert_eq!(
        run_section(DashboardSection::Welcome, Ok(Some(Welcome {})), &mut failed),
        Ok(Some(Welcome {}))
    );
    assert_eq!(
        run_section::<Welcome>(DashboardSection::Welcome, Ok(None), &mut failed),
        Ok(None)
    );
    assert!(failed.is_empty());
}

#[test]
fn run_section_isolates_non_fatal_errors() {
    for error in [
        CoreError::Internal,
        CoreError::NotFound { entity: "x" },
        CoreError::Validation {
            field: "f",
            key: "k",
        },
        CoreError::Conflict { key: "k" },
        CoreError::PermissionDenied { resource: "r" },
        CoreError::CalendarUnavailable,
    ] {
        let mut failed = vec![];
        let result = run_section::<Welcome>(DashboardSection::Welcome, Err(error), &mut failed);
        assert_eq!(result, Ok(None));
        assert_eq!(failed, vec![DashboardSection::Welcome]);
    }
}

#[test]
fn run_section_fails_on_the_fatal_kinds() {
    for error in [
        CoreError::Storage,
        CoreError::Maintenance,
        CoreError::SchemaMismatch,
    ] {
        let mut failed = vec![];
        let result = run_section::<Welcome>(DashboardSection::Welcome, Err(error), &mut failed);
        assert_eq!(result, Err(error));
        assert!(failed.is_empty());
    }
}

#[test]
fn kinds_are_variant_names() {
    assert_eq!(kind(&CoreError::Conflict { key: "secret" }), "conflict");
    assert_eq!(kind(&CoreError::Storage), "storage");
    assert_eq!(kind(&CoreError::NotFound { entity: "x" }), "not_found");
}

#[test]
fn payload_serialises_as_documented() {
    let dashboard = Dashboard {
        today: day("2026-06-01"),
        cards: DashboardCards {
            welcome: Some(Welcome {}),
            backup: None,
        },
        failed: vec![DashboardSection::Welcome],
    };
    assert_eq!(
        serde_json::to_value(&dashboard).unwrap(),
        serde_json::json!({
            "today": "2026-06-01",
            "cards": {"welcome": {}, "backup": null},
            "failed": ["welcome"]
        })
    );
    let empty: DashboardCards = serde_json::from_str("{}").unwrap();
    assert_eq!(empty, DashboardCards::default());
}
