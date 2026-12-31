//! `DashboardService` over fake repositories, `run_section`, and the SQL repository on a migrated database.

use std::sync::Arc;

use harvey_db::time::fixtures::MIDNIGHT_CROSSINGS;
use harvey_db::{DataDir, LATEST_SCHEMA_VERSION, MIGRATIONS};
use serde_json::json;
use sqlx::SqliteConnection;
use tempfile::TempDir;

use super::service::{kind, run_section};
use super::*;
use crate::contacts::ContactService;
use crate::migrate::testing::migrated_to;
use crate::reference::{RefColor, RefList, RefPatch, RefSemantic, RefTag, ReferenceService};
use crate::{Actor, CoreError, Ctx, FakeClock, Id, LocalDate, UtcInstant};

const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);

/// A repository whose sections return canned results and ignore the connection.
struct Fake {
    welcome: Result<Option<Welcome>, CoreError>,
    prospects: Result<Option<ProspectsByStatus>, CoreError>,
}

/// `welcome` as given, no prospect.
fn fake_welcome(welcome: Result<Option<Welcome>, CoreError>) -> Fake {
    Fake {
        welcome,
        prospects: Ok(Some(ProspectsByStatus::default())),
    }
}

/// `prospects` as given, no welcome.
fn fake_prospects(prospects: Result<Option<ProspectsByStatus>, CoreError>) -> Fake {
    Fake {
        welcome: Ok(None),
        prospects,
    }
}

impl DashboardRepo for Fake {
    fn welcome<'c>(
        &'c self,
        _conn: &'c mut SqliteConnection,
        _query: DashboardQuery,
    ) -> impl Future<Output = Result<Option<Welcome>, CoreError>> + Send + 'c {
        std::future::ready(self.welcome.clone())
    }

    fn prospects_by_status<'c>(
        &'c self,
        _conn: &'c mut SqliteConnection,
        _query: DashboardQuery,
    ) -> impl Future<Output = Result<Option<ProspectsByStatus>, CoreError>> + Send + 'c {
        std::future::ready(self.prospects.clone())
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
    let svc = DashboardService::with_repo(env.ctx.clone(), fake_welcome(Ok(None)));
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
    let on = DashboardService::with_repo(env.ctx.clone(), fake_welcome(Ok(Some(Welcome {}))));
    assert_eq!(
        on.get(today, Ok(None)).await.unwrap(),
        Dashboard {
            today,
            cards: DashboardCards {
                welcome: Some(Welcome {}),
                backup: None,
                prospects_by_status: Some(ProspectsByStatus::default()),
            },
            failed: vec![],
        }
    );
    let off = DashboardService::with_repo(env.ctx.clone(), fake_welcome(Ok(None)));
    let dashboard = off.get(today, Ok(None)).await.unwrap();
    assert_eq!(dashboard.cards.welcome, None);
    assert!(dashboard.failed.is_empty());
}

#[tokio::test]
async fn a_failing_section_is_listed_and_empty() {
    let env = env().await;
    let svc = DashboardService::with_repo(env.ctx.clone(), fake_welcome(Err(CoreError::Internal)));
    let dashboard = svc.get(day("2026-06-01"), Ok(None)).await.unwrap();
    assert_eq!(dashboard.cards.welcome, None);
    assert_eq!(dashboard.failed, vec![DashboardSection::Welcome]);
}

#[tokio::test]
async fn a_fatal_error_fails_the_call() {
    let env = env().await;
    for error in [CoreError::Maintenance, CoreError::SchemaMismatch] {
        let svc = DashboardService::with_repo(env.ctx.clone(), fake_welcome(Err(error)));
        assert_eq!(svc.get(day("2026-06-01"), Ok(None)).await.unwrap_err(), error);
    }
}

#[tokio::test]
async fn a_storage_error_fails_the_call() {
    let env = env().await;
    let svc = DashboardService::with_repo(env.ctx.clone(), fake_welcome(Err(CoreError::Storage)));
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

fn a_count() -> ProspectsByStatus {
    ProspectsByStatus {
        statuses: vec![ProspectStatusCount {
            status: RefTag {
                id: Id::new(),
                label: "Nouveau".into(),
                color: RefColor::Pin,
                semantic: Some(RefSemantic::Open),
                active: true,
            },
            count: 3,
        }],
    }
}

#[tokio::test]
async fn prospects_by_status_is_passed_on_even_when_empty() {
    let env = env().await;
    for section in [a_count(), ProspectsByStatus::default()] {
        let repo = fake_prospects(Ok(Some(section.clone())));
        let svc = DashboardService::with_repo(env.ctx.clone(), repo);
        let dashboard = svc.get(day("2026-06-01"), Ok(None)).await.unwrap();
        assert_eq!(dashboard.cards.prospects_by_status, Some(section));
        assert!(dashboard.failed.is_empty());
    }
}

#[tokio::test]
async fn a_failing_section_leaves_the_other_one() {
    let env = env().await;
    let get = async |repo: Fake| {
        let svc = DashboardService::with_repo(env.ctx.clone(), repo);
        svc.get(day("2026-06-01"), Ok(None)).await
    };
    let dashboard = get(Fake {
        welcome: Ok(Some(Welcome {})),
        prospects: Err(CoreError::Internal),
    })
    .await
    .unwrap();
    assert_eq!(dashboard.cards.welcome, Some(Welcome {}));
    assert_eq!(dashboard.cards.prospects_by_status, None);
    assert_eq!(dashboard.failed, [DashboardSection::ProspectsByStatus]);

    let count = a_count();
    let dashboard = get(Fake {
        welcome: Err(CoreError::Internal),
        prospects: Ok(Some(count.clone())),
    })
    .await
    .unwrap();
    assert_eq!(dashboard.cards.prospects_by_status, Some(count));
    assert_eq!(dashboard.failed, [DashboardSection::Welcome]);

    for error in [
        CoreError::Storage,
        CoreError::Maintenance,
        CoreError::SchemaMismatch,
    ] {
        assert_eq!(get(fake_prospects(Err(error))).await, Err(error));
    }
}

#[test]
fn prospects_by_status_serialises_without_a_name_in_debug() {
    let count = a_count();
    let id = count.statuses[0].status.id;
    assert_eq!(
        serde_json::to_value(&count).unwrap(),
        json!({ "statuses": [{
            "status": { "id": id, "label": "Nouveau", "color": "pin", "semantic": "open", "active": true },
            "count": 3,
        }] })
    );
    assert!(!format!("{count:?}").contains("Nouveau"));
    for section in [
        DashboardSection::Welcome,
        DashboardSection::ProspectsByStatus,
    ] {
        assert_eq!(serde_json::to_value(section).unwrap(), section.as_str());
    }
}

#[tokio::test]
async fn the_sql_repository_counts_live_open_prospects_only() {
    let env = env().await;
    let refs = ReferenceService::new(env.ctx.clone());
    refs.seed_defaults_if_empty().await.unwrap();
    let contacts = ContactService::new(env.ctx.clone());
    let values = refs.list(RefList::ProspectStatus).await.unwrap();
    let status = |label: &str| values.iter().find(|v| v.label == label).unwrap().id;
    let svc = DashboardService::new(env.ctx.clone());
    let counts = async || {
        let dashboard = svc.get(day("2026-06-01"), Ok(None)).await.unwrap();
        assert!(dashboard.failed.is_empty());
        let statuses = dashboard.cards.prospects_by_status.unwrap().statuses;
        let rows = statuses.into_iter();
        rows.map(|s| (s.status.label, s.status.active, s.count))
            .collect::<Vec<_>>()
    };
    let add = async |label: &str| {
        let input = json!({
            "new_person": { "last_name": "Dupont" }, "stage": "prospect", "prospect_status_id": status(label),
            "lost_reason": "Trop cher",
        });
        let input = serde_json::from_value(input).unwrap();
        contacts.client_create(input).await.unwrap()
    };
    assert_eq!(counts().await, [], "a section all the same");

    // The later status first: the order is the one of the list.
    add("Contacté").await;
    add("Nouveau").await;
    add("Nouveau").await;
    let archived = add("Nouveau").await;
    contacts.client_archive(archived.id).await.unwrap();
    add("Perdu").await;
    let converted = add("Contacté").await;
    contacts
        .prospect_convert(converted.id, None, None)
        .await
        .unwrap();

    let want = |active| {
        [
            ("Nouveau".to_owned(), active, 2),
            ("Contacté".to_owned(), true, 1),
        ]
    };
    assert_eq!(counts().await, want(true));

    let patch = RefPatch {
        is_default: Some(true),
        ..RefPatch::default()
    };
    refs.update(status("Contacté"), &patch).await.unwrap();
    refs.deactivate(status("Nouveau"), false).await.unwrap();
    assert_eq!(counts().await, want(false), "deactivated, still counted");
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
            prospects_by_status: None,
        },
        failed: vec![DashboardSection::Welcome],
    };
    assert_eq!(
        serde_json::to_value(&dashboard).unwrap(),
        serde_json::json!({
            "today": "2026-06-01",
            "cards": {"welcome": {}, "backup": null, "prospects_by_status": null},
            "failed": ["welcome"]
        })
    );
    let empty: DashboardCards = serde_json::from_str("{}").unwrap();
    assert_eq!(empty, DashboardCards::default());
}
