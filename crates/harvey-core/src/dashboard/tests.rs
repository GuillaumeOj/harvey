//! `DashboardService` over fake repositories, `run_section`, and the SQL repository on a migrated database.

use std::sync::Arc;

use harvey_db::time::fixtures::MIDNIGHT_CROSSINGS;
use harvey_db::{DataDir, LATEST_SCHEMA_VERSION, MIGRATIONS};
use serde_json::json;
use sqlx::SqliteConnection;
use tempfile::TempDir;

use super::service::run_section;
use super::*;
use crate::contacts::{ClientArchiveOptions, ContactService};
use crate::matters::{MatterService, QuickMatter};
use crate::migrate::testing::migrated_to;
use crate::reference::{RefColor, RefList, RefPatch, RefSemantic, RefTag, ReferenceService};
use crate::{Actor, CoreError, Ctx, FakeClock, Id, LocalDate, UtcInstant};

const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);

/// A repository whose sections return canned results and ignore the connection.
struct Fake {
    welcome: Result<Option<Welcome>, CoreError>,
    prospects: Result<ProspectsByStatus, CoreError>,
    recent: Result<RecentMatters, CoreError>,
}

/// `welcome` as given, no prospect and no matter.
fn fake_welcome(welcome: Result<Option<Welcome>, CoreError>) -> Fake {
    Fake {
        welcome,
        prospects: Ok(ProspectsByStatus::default()),
        recent: Ok(RecentMatters::default()),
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
    ) -> impl Future<Output = Result<ProspectsByStatus, CoreError>> + Send + 'c {
        std::future::ready(self.prospects.clone())
    }

    fn recent_matters<'c>(
        &'c self,
        _conn: &'c mut SqliteConnection,
        _query: DashboardQuery,
    ) -> impl Future<Output = Result<RecentMatters, CoreError>> + Send + 'c {
        std::future::ready(self.recent.clone())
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
                recent_matters: Some(RecentMatters::default()),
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
        assert_eq!(
            svc.get(day("2026-06-01"), Ok(None)).await.unwrap_err(),
            error
        );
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

fn a_matter() -> RecentMatters {
    RecentMatters {
        matters: vec![QuickMatter {
            matter_id: "0190a5c0-0000-7000-8000-000000000009".parse().unwrap(),
            reference: "2026-0001".into(),
            title: Some("Divorce".into()),
            client_name: Some("Jeanne Dupont".into()),
            pinned: true,
            last_used_at: None,
        }],
    }
}

#[test]
fn recent_matters_serialise_without_a_value_in_debug() {
    let section = a_matter();
    assert_eq!(
        serde_json::to_value(&section).unwrap(),
        json!({ "matters": [{
            "matter_id": "0190a5c0-0000-7000-8000-000000000009",
            "reference": "2026-0001",
            "title": "Divorce",
            "client_name": "Jeanne Dupont",
            "pinned": true,
            "last_used_at": null,
        }] })
    );
    let text = format!("{section:?}");
    for value in ["2026-0001", "Divorce", "Dupont"] {
        assert!(!text.contains(value), "{text}");
    }
}

#[tokio::test]
async fn a_failing_section_leaves_the_other_ones() {
    let env = env().await;
    let get = async |repo: Fake| {
        let svc = DashboardService::with_repo(env.ctx.clone(), repo);
        svc.get(day("2026-06-01"), Ok(None)).await
    };
    let dashboard = get(Fake {
        welcome: Ok(Some(Welcome {})),
        prospects: Err(CoreError::Internal),
        recent: Ok(a_matter()),
    })
    .await
    .unwrap();
    assert_eq!(dashboard.cards.welcome, Some(Welcome {}));
    assert_eq!(dashboard.cards.prospects_by_status, None);
    assert_eq!(dashboard.cards.recent_matters, Some(a_matter()));
    assert_eq!(dashboard.failed, [DashboardSection::ProspectsByStatus]);

    let count = a_count();
    let dashboard = get(Fake {
        welcome: Err(CoreError::Internal),
        prospects: Ok(count.clone()),
        recent: Err(CoreError::Internal),
    })
    .await
    .unwrap();
    assert_eq!(dashboard.cards.prospects_by_status, Some(count));
    assert_eq!(dashboard.cards.recent_matters, None);
    assert_eq!(
        dashboard.failed,
        [DashboardSection::Welcome, DashboardSection::RecentMatters]
    );

    for error in [
        CoreError::Storage,
        CoreError::Maintenance,
        CoreError::SchemaMismatch,
    ] {
        let repo = Fake {
            welcome: Ok(None),
            prospects: Err(error),
            recent: Ok(RecentMatters::default()),
        };
        assert_eq!(get(repo).await, Err(error));
        let repo = Fake {
            recent: Err(error),
            ..fake_welcome(Ok(None))
        };
        assert_eq!(get(repo).await, Err(error));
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
        DashboardSection::RecentMatters,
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
    contacts
        .client_archive(archived.id, ClientArchiveOptions::default())
        .await
        .unwrap();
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
async fn the_sql_repository_shows_eight_matters_pins_first() {
    let env = env().await;
    let refs = ReferenceService::new(env.ctx.clone());
    refs.seed_defaults_if_empty().await.unwrap();
    let svc = DashboardService::new(env.ctx.clone());
    let shown = async || {
        let dashboard = svc.get(day("2026-06-01"), Ok(None)).await.unwrap();
        assert!(dashboard.failed.is_empty());
        dashboard.cards.recent_matters.unwrap().matters
    };
    assert_eq!(shown().await, [], "a section all the same");

    let client = json!({
        "new_person": { "first_name": "Jeanne", "last_name": "Dupont" }, "stage": "client",
    });
    let client = ContactService::new(env.ctx.clone())
        .client_create(serde_json::from_value(client).unwrap())
        .await
        .unwrap();
    let matters = MatterService::new(env.ctx.clone());
    let mut ids = Vec::new();
    for hour in 0..9 {
        let input = json!({ "client_id": client.id, "title": "Divorce" });
        let input = serde_json::from_value(input).unwrap();
        let id = matters.create(input).await.unwrap().id;
        let at = T0.as_millisecond() + hour * 3_600_000;
        let at = UtcInstant::from_millisecond_unchecked(at);
        matters.touch_recent(id, at).await.unwrap();
        ids.push(id);
    }
    matters.pin(ids[0]).await.unwrap();

    let lines = shown().await;
    let order: Vec<Id> = lines.iter().map(|line| line.matter_id).collect();
    let recent = ids[2..].iter().rev().copied();
    assert_eq!(
        order,
        [ids[0]].into_iter().chain(recent).collect::<Vec<_>>()
    );
    // The setting for the widget and the menu bar, on by default, does not reach the card.
    for line in &lines {
        assert_eq!(line.title.as_deref(), Some("Divorce"));
        assert_eq!(line.client_name.as_deref(), Some("Jeanne Dupont"));
    }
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
    assert_eq!(CoreError::Conflict { key: "secret" }.kind(), "conflict");
    assert_eq!(CoreError::Storage.kind(), "storage");
    assert_eq!(CoreError::NotFound { entity: "x" }.kind(), "not_found");
}

#[test]
fn payload_serialises_as_documented() {
    let dashboard = Dashboard {
        today: day("2026-06-01"),
        cards: DashboardCards {
            welcome: Some(Welcome {}),
            backup: None,
            prospects_by_status: None,
            recent_matters: None,
        },
        failed: vec![DashboardSection::Welcome],
    };
    assert_eq!(
        serde_json::to_value(&dashboard).unwrap(),
        serde_json::json!({
            "today": "2026-06-01",
            "cards": {"welcome": {}, "backup": null, "prospects_by_status": null, "recent_matters": null},
            "failed": ["welcome"]
        })
    );
    let empty: DashboardCards = serde_json::from_str("{}").unwrap();
    assert_eq!(empty, DashboardCards::default());
}
