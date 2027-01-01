//! `OnboardingService` and the registry (#46), on a migrated database.

use std::sync::Arc;

use harvey_db::{DataDir, LATEST_SCHEMA_VERSION, MIGRATIONS};
use serde_json::{Value, json};
use sqlx::{Connection, SqliteConnection};
use tempfile::TempDir;

use super::*;
use crate::migrate::testing::migrated_to;
use crate::numbering::{
    NumberingPresetId, NumberingReset, NumberingScope, NumberingService, NumberingSetNext,
    NumberingTarget, NumberingUpdate,
};
use crate::settings::{
    FirmProfilePatch, MemoryDeviceStore, ONBOARDING_STEPS, REGISTRY, SettingsSection,
    SettingsService,
};
use crate::{Actor, CoreError, Ctx, Db, FakeClock, UtcInstant};

const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);
/// A folder is chosen, the key is not confirmed yet.
const FV: DeviceFacts = device(true, false);

const fn device(folder_set: bool, key_saved: bool) -> DeviceFacts {
    DeviceFacts {
        filevault: FileVaultStatus::Active,
        backup: BackupSetup {
            folder_set,
            key_saved,
        },
    }
}

use OnboardingStep::{Backup, Calendar, Done, FirmProfile as Firm, Numbering, Welcome};

/// The production step at `index`, not shipped yet.
const fn unavailable(index: usize) -> StepDef {
    StepDef {
        available: false,
        ..STEPS[index]
    }
}

/// The production table as it was before `backup` and `numbering` shipped.
static BEFORE: &[StepDef] = &[
    STEPS[0],
    STEPS[1],
    unavailable(2),
    STEPS[3],
    unavailable(4),
    STEPS[5],
];

/// The production table as it was before `numbering` shipped.
static BEFORE_NUMBERING: &[StepDef] = &[
    STEPS[0],
    STEPS[1],
    STEPS[2],
    STEPS[3],
    unavailable(4),
    STEPS[5],
];

struct Env {
    _tmp: TempDir,
    dir: DataDir,
    db: Arc<Db>,
    clock: Arc<FakeClock>,
    svc: OnboardingService,
}

async fn env() -> Env {
    env_with(BEFORE).await
}

/// Without the `backup` step unless `steps` has it.
async fn env_with(steps: &'static [StepDef]) -> Env {
    let tmp = tempfile::tempdir().unwrap();
    let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
    let db = Arc::new(
        migrated_to(dir.clone(), LATEST_SCHEMA_VERSION, MIGRATIONS)
            .await
            .unwrap(),
    );
    Env {
        _tmp: tmp,
        dir,
        db,
        clock: Arc::new(FakeClock::new(T0)),
        svc: OnboardingService::new(steps),
    }
}

fn at(offset_ms: i64) -> UtcInstant {
    UtcInstant::from_millisecond_unchecked(T0.as_millisecond() + offset_ms)
}

impl Env {
    fn ctx(&self) -> Ctx {
        Ctx::new(self.db.clone(), self.clock.clone(), Actor::app())
    }

    async fn raw(&self) -> SqliteConnection {
        SqliteConnection::connect(&format!("sqlite://{}", self.dir.database().display()))
            .await
            .unwrap()
    }

    async fn state(&self) -> OnboardingState {
        self.svc.state(&self.ctx(), FV).await.unwrap()
    }

    async fn step(&self, step: OnboardingStep, payload: OnboardingPayload) -> OnboardingState {
        self.svc
            .complete_step(&self.ctx(), step, &payload, FV)
            .await
            .unwrap()
    }

    async fn try_step(
        &self,
        step: OnboardingStep,
        payload: OnboardingPayload,
    ) -> Result<OnboardingState, CoreError> {
        self.svc
            .complete_step(&self.ctx(), step, &payload, FV)
            .await
    }

    async fn change_count(&self) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM change_log")
            .fetch_one(&mut self.raw().await)
            .await
            .unwrap()
    }

    /// The stored `value_json` of a settings row.
    async fn stored(&self, key: &str) -> Option<Value> {
        let text: Option<String> =
            sqlx::query_scalar("SELECT value_json FROM settings WHERE key = ?")
                .bind(key)
                .fetch_optional(&mut self.raw().await)
                .await
                .unwrap();
        text.map(|t| serde_json::from_str(&t).unwrap())
    }

    async fn firm_version(&self) -> UtcInstant {
        self.state().await.firm_profile.unwrap().updated_at
    }
}

fn states(state: &OnboardingState) -> Vec<(OnboardingStep, StepState)> {
    state.steps.iter().map(|s| (s.step, s.state)).collect()
}

fn named(name: &str) -> FirmProfilePatch {
    FirmProfilePatch {
        name: Some(name.into()),
        ..FirmProfilePatch::default()
    }
}

fn firm(patch: FirmProfilePatch, expected_updated_at: UtcInstant) -> OnboardingPayload {
    OnboardingPayload::FirmProfile {
        patch,
        expected_updated_at,
    }
}

// --- registry -------------------------------------------------------------------------------------------------------

#[test]
fn the_registry_lists_every_step_once_in_fr_150_order() {
    let steps: Vec<_> = STEPS.iter().map(|d| d.step).collect();
    assert_eq!(steps, OnboardingStep::ALL);
    let available: Vec<_> = STEPS
        .iter()
        .filter(|d| d.available)
        .map(|d| d.step)
        .collect();
    assert_eq!(available, [Welcome, Firm, Backup, Numbering, Done]);
    let sections: Vec<_> = STEPS.iter().map(|d| d.settings_section).collect();
    assert_eq!(
        sections,
        [
            None,
            Some(SettingsSection::General),
            Some(SettingsSection::Backup),
            Some(SettingsSection::Calendar),
            Some(SettingsSection::Numbering),
            None,
        ]
    );
}

#[test]
fn step_names_round_trip_and_match_serde() {
    for step in OnboardingStep::ALL {
        assert_eq!(OnboardingStep::parse(step.as_str()), Some(step));
        assert_eq!(serde_json::to_value(step).unwrap(), json!(step.as_str()));
        assert_eq!(step.to_string(), step.as_str());
    }
    assert_eq!(OnboardingStep::parse("payment"), None);
}

#[test]
fn the_steps_with_data_have_a_satisfied_check() {
    assert!(
        STEPS
            .iter()
            .all(|d| matches!(d.step, Firm | Backup | Numbering) == d.satisfied.is_some())
    );
    // Keeping the default numbering is a choice that stands.
    assert!(
        STEPS
            .iter()
            .all(|d| matches!(d.step, Firm | Backup) == d.completes_when.is_some())
    );
    // An empty snapshot (no profile, no folder, the seeded scheme) satisfies none.
    for def in [STEPS[1], STEPS[2], STEPS[4]] {
        assert!(!def.satisfied.is_some_and(|f| f(&Snapshot::default())));
    }
}

#[test]
fn payloads_serialize_as_the_contract() {
    assert_eq!(
        serde_json::to_value(OnboardingPayload::Skip).unwrap(),
        json!({ "kind": "skip" })
    );
    let parsed: OnboardingPayload = serde_json::from_value(json!({
        "kind": "firm_profile",
        "patch": { "name": "X" },
        "expected_updated_at": "2026-01-01T00:00:00.000Z",
    }))
    .unwrap();
    assert_eq!(parsed.kind(), "firm_profile");
    assert_eq!(OnboardingPayload::Complete.kind(), "complete");
    // `Debug` prints no profile value.
    assert!(!format!("{parsed:?}").contains("\"X\""));
}

// --- derived state --------------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_fresh_install_starts_the_first_run_at_welcome() {
    let e = env().await;
    let s = e.state().await;
    assert_eq!(s.mode, OnboardingMode::FirstRun);
    assert_eq!(s.current, Welcome);
    assert_eq!(
        states(&s),
        [
            (Welcome, StepState::Pending),
            (Firm, StepState::Pending),
            (Done, StepState::Pending)
        ]
    );
    assert_eq!(s.steps[1].settings_section, Some(SettingsSection::General));
    assert!(s.steps.iter().all(|i| !i.needs_attention));
    assert!(s.reminder.is_empty());
    assert_eq!(s.filevault, FileVaultStatus::Active);
    assert_eq!(s.firm_profile.unwrap().name, None);
    // Unavailable steps are never sent.
    assert!(
        !s.steps
            .iter()
            .any(|i| matches!(i.step, Backup | Calendar | Numbering))
    );
}

#[tokio::test]
async fn the_filevault_status_is_passed_through() {
    let e = env().await;
    let s = e
        .svc
        .state(
            &e.ctx(),
            DeviceFacts {
                filevault: FileVaultStatus::Inactive,
                ..FV
            },
        )
        .await
        .unwrap();
    assert_eq!(s.filevault, FileVaultStatus::Inactive);
}

#[tokio::test]
async fn the_firm_profile_is_absent_when_its_step_is_not_available() {
    static NO_FIRM: &[StepDef] = &[
        STEPS[0],
        StepDef {
            available: false,
            ..STEPS[1]
        },
        BEFORE[2],
        STEPS[3],
        BEFORE[4],
        STEPS[5],
    ];
    let e = env_with(NO_FIRM).await;
    let s = e.state().await;
    assert_eq!(s.firm_profile, None);
    assert_eq!(
        states(&s),
        [(Welcome, StepState::Pending), (Done, StepState::Pending)]
    );
}

#[tokio::test]
async fn any_actor_reads_the_state() {
    let e = env().await;
    let mcp = e.ctx().with_actor(Actor::mcp());
    assert_eq!(
        e.svc.state(&mcp, FV).await.unwrap().mode,
        OnboardingMode::FirstRun
    );
}

// --- transitions ----------------------------------------------------------------------------------------------------

#[tokio::test]
async fn completing_welcome_moves_on_to_the_profile() {
    let e = env().await;
    let s = e.step(Welcome, OnboardingPayload::Complete).await;
    assert_eq!(s.current, Firm);
    assert_eq!(s.steps[0].state, StepState::Completed);
    assert_eq!(s.mode, OnboardingMode::FirstRun);
    assert_eq!(
        e.stored("onboarding.steps").await,
        Some(json!({ "welcome": { "state": "completed", "at": "2026-05-28T20:26:40.000Z" } }))
    );
}

#[tokio::test]
async fn skipping_a_pending_step_records_it_skipped() {
    let e = env().await;
    let s = e.step(Welcome, OnboardingPayload::Skip).await;
    assert_eq!(s.steps[0].state, StepState::Skipped);
    // Welcome has no settings section: it never needs attention.
    assert!(!s.steps[0].needs_attention);
    let s = e.step(Firm, OnboardingPayload::Skip).await;
    assert_eq!(s.steps[1].state, StepState::Skipped);
    assert!(s.steps[1].needs_attention);
    assert_eq!(s.current, Done);
}

#[tokio::test]
async fn a_skipped_step_can_be_completed_later() {
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Skip).await;
    e.clock.set(at(5));
    let s = e.step(Welcome, OnboardingPayload::Complete).await;
    assert_eq!(s.steps[0].state, StepState::Completed);
    let records = e.stored("onboarding.steps").await.unwrap();
    assert_eq!(records["welcome"]["at"], json!("2026-05-28T20:26:40.005Z"));
}

#[tokio::test]
async fn skip_never_downgrades_a_completed_step_and_writes_nothing() {
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Complete).await;
    let before = e.change_count().await;
    let s = e.step(Welcome, OnboardingPayload::Skip).await;
    assert_eq!(s.steps[0].state, StepState::Completed);
    assert_eq!(e.change_count().await, before);
}

#[tokio::test]
async fn completing_again_keeps_the_first_instant() {
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Complete).await;
    let before = e.change_count().await;
    e.clock.set(at(10));
    let s = e.step(Welcome, OnboardingPayload::Complete).await;
    assert_eq!(s.steps[0].state, StepState::Completed);
    assert_eq!(e.change_count().await, before);
    assert_eq!(
        e.stored("onboarding.steps").await.unwrap()["welcome"]["at"],
        json!("2026-05-28T20:26:40.000Z")
    );
}

#[tokio::test]
async fn skipping_a_skipped_step_keeps_its_instant() {
    let e = env().await;
    e.step(Firm, OnboardingPayload::Skip).await;
    let before = e.change_count().await;
    e.clock.set(at(10));
    e.step(Firm, OnboardingPayload::Skip).await;
    assert_eq!(e.change_count().await, before);
}

#[tokio::test]
async fn done_finishes_the_onboarding_and_skips_what_is_pending() {
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Complete).await;
    e.clock.set(at(10));
    let s = e.step(Done, OnboardingPayload::Complete).await;
    assert_eq!(s.mode, OnboardingMode::None);
    assert_eq!(s.current, Done);
    assert_eq!(
        states(&s),
        [
            (Welcome, StepState::Completed),
            (Firm, StepState::Skipped),
            (Done, StepState::Completed)
        ]
    );
    assert_eq!(
        e.stored("onboarding.completed_at").await,
        Some(json!("2026-05-28T20:26:40.010Z"))
    );
    // The firm profile still has no name: it needs attention, and the reminder lists it.
    assert!(s.steps[1].needs_attention);
    assert_eq!(s.reminder, [Firm]);
}

#[tokio::test]
async fn completing_done_again_keeps_the_first_completion() {
    let e = env().await;
    e.step(Done, OnboardingPayload::Complete).await;
    let before = e.change_count().await;
    e.clock.set(at(10));
    let s = e.step(Done, OnboardingPayload::Complete).await;
    assert_eq!(s.mode, OnboardingMode::None);
    assert_eq!(e.change_count().await, before);
    assert_eq!(
        e.stored("onboarding.completed_at").await,
        Some(json!("2026-05-28T20:26:40.000Z"))
    );
}

#[tokio::test]
async fn the_writes_go_to_change_log_as_settings() {
    let e = env().await;
    e.step(Done, OnboardingPayload::Complete).await;
    let rows: Vec<(String, String, String)> =
        sqlx::query_as("SELECT entity, entity_id, action FROM change_log ORDER BY id")
            .fetch_all(&mut e.raw().await)
            .await
            .unwrap();
    assert_eq!(
        rows,
        [
            (
                "settings".into(),
                "onboarding.steps".into(),
                "create".into()
            ),
            (
                "settings".into(),
                "onboarding.completed_at".into(),
                "create".into()
            ),
        ]
    );
}

// --- errors ---------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn an_unavailable_step_is_refused() {
    let e = env().await;
    for step in [Backup, Calendar, Numbering] {
        assert_eq!(
            e.try_step(step, OnboardingPayload::Skip).await,
            Err(CoreError::Validation {
                field: "step",
                key: "onboarding.step_unavailable"
            })
        );
    }
    assert_eq!(e.change_count().await, 0);
}

#[tokio::test]
async fn a_payload_the_step_does_not_take_is_refused() {
    let e = env().await;
    let mismatch = Err(CoreError::Validation {
        field: "payload",
        key: "onboarding.payload_mismatch",
    });
    let version = e.firm_version().await;
    assert_eq!(e.try_step(Done, OnboardingPayload::Skip).await, mismatch);
    assert_eq!(
        e.try_step(Firm, OnboardingPayload::Complete).await,
        mismatch
    );
    assert_eq!(
        e.try_step(Welcome, firm(named("X"), version)).await,
        mismatch
    );
    assert_eq!(e.try_step(Done, firm(named("X"), version)).await, mismatch);
    assert_eq!(e.change_count().await, 0);
}

#[tokio::test]
async fn only_the_app_writes_the_onboarding() {
    let e = env().await;
    let denied = Err(CoreError::PermissionDenied {
        resource: "settings",
    });
    for actor in [Actor::mcp(), Actor::widget()] {
        let ctx = e.ctx().with_actor(actor);
        assert_eq!(
            e.svc
                .complete_step(&ctx, Welcome, &OnboardingPayload::Complete, FV)
                .await,
            denied
        );
        assert_eq!(e.svc.dismiss_reminder(&ctx, FV).await, denied);
    }
    assert_eq!(e.change_count().await, 0);
}

// --- firm profile ---------------------------------------------------------------------------------------------------

#[tokio::test]
async fn the_firm_step_saves_the_profile_and_completes_in_one_go() {
    let e = env().await;
    let version = e.firm_version().await;
    let s = e
        .step(Firm, firm(named("  Cabinet Dupont "), version))
        .await;
    assert_eq!(s.steps[1].state, StepState::Completed);
    let profile = s.firm_profile.unwrap();
    assert_eq!(profile.name.as_deref(), Some("Cabinet Dupont"));
    // The response carries the new version: a retry with it does not conflict with itself.
    assert_eq!(profile.updated_at, T0);
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT entity, entity_id FROM change_log ORDER BY id")
            .fetch_all(&mut e.raw().await)
            .await
            .unwrap();
    assert_eq!(
        rows,
        [
            ("firm_profile".into(), "firm".into()),
            ("settings".into(), "onboarding.steps".into())
        ]
    );
    let again = e
        .step(Firm, firm(named("Cabinet Dupont"), profile.updated_at))
        .await;
    assert_eq!(again.steps[1].state, StepState::Completed);
}

#[tokio::test]
async fn an_empty_patch_records_the_step_skipped_without_touching_the_profile() {
    let e = env().await;
    let version = e.firm_version().await;
    let s = e
        .step(Firm, firm(FirmProfilePatch::default(), version))
        .await;
    // Nothing typed: the name check still fails, so the step was passed over.
    assert_eq!(s.steps[1].state, StepState::Skipped);
    assert!(s.steps[1].needs_attention);
    assert_eq!(s.firm_profile.unwrap().updated_at, version);
    assert_eq!(e.change_count().await, 1);
    // Again, with nothing to change anywhere: nothing written, no error.
    e.step(Firm, firm(FirmProfilePatch::default(), version))
        .await;
    assert_eq!(e.change_count().await, 1);
}

#[tokio::test]
async fn an_empty_patch_puts_the_firm_step_in_the_reminder_after_done() {
    let e = env().await;
    let version = e.firm_version().await;
    e.step(Welcome, OnboardingPayload::Complete).await;
    e.step(Firm, firm(FirmProfilePatch::default(), version))
        .await;
    let s = e.step(Done, OnboardingPayload::Complete).await;
    assert_eq!(s.mode, OnboardingMode::None);
    assert_eq!(s.steps[1].state, StepState::Skipped);
    assert_eq!(s.reminder, [Firm]);
}

#[tokio::test]
async fn a_patch_without_a_name_saves_its_data_but_records_skipped() {
    let e = env().await;
    let version = e.firm_version().await;
    let patch = FirmProfilePatch {
        city: Some("Lyon".into()),
        ..FirmProfilePatch::default()
    };
    let s = e.step(Firm, firm(patch, version)).await;
    assert_eq!(s.steps[1].state, StepState::Skipped);
    assert!(s.steps[1].needs_attention);
    assert_eq!(s.firm_profile.unwrap().city.as_deref(), Some("Lyon"));
}

#[tokio::test]
async fn a_patch_with_a_name_records_completed() {
    let e = env().await;
    let version = e.firm_version().await;
    let s = e.step(Firm, firm(named("Cabinet"), version)).await;
    assert_eq!(s.steps[1].state, StepState::Completed);
    assert!(!s.steps[1].needs_attention);
}

#[tokio::test]
async fn a_completed_step_continued_again_with_an_empty_patch_stays_completed() {
    let e = env().await;
    let version = e.firm_version().await;
    let s = e.step(Firm, firm(named("Cabinet"), version)).await;
    let version = s.firm_profile.unwrap().updated_at;
    let s = e
        .step(Firm, firm(FirmProfilePatch::default(), version))
        .await;
    assert_eq!(s.steps[1].state, StepState::Completed);
}

#[tokio::test]
async fn an_invalid_profile_passes_through_and_writes_nothing() {
    let e = env().await;
    let version = e.firm_version().await;
    let patch = FirmProfilePatch {
        siren: Some("123".into()),
        ..named("X")
    };
    assert_eq!(
        e.try_step(Firm, firm(patch, version)).await,
        Err(CoreError::Validation {
            field: "siren",
            key: "firm.siren_invalid"
        })
    );
    assert_eq!(e.change_count().await, 0);
    let s = e.state().await;
    assert_eq!(s.steps[1].state, StepState::Pending);
    assert_eq!(s.firm_profile.unwrap().name, None);
}

#[tokio::test]
async fn a_stale_profile_conflicts_and_writes_nothing() {
    let e = env().await;
    let stale = at(-1);
    assert_eq!(
        e.try_step(Firm, firm(named("X"), stale)).await,
        Err(CoreError::Conflict {
            key: "conflict.stale"
        })
    );
    assert_eq!(e.change_count().await, 0);
    assert_eq!(e.state().await.steps[1].state, StepState::Pending);
}

#[tokio::test]
async fn an_empty_patch_makes_no_profile_call_so_a_stale_version_is_fine() {
    let e = env().await;
    // Settings edited the profile meanwhile; the onboarding form still holds the old version.
    let old = e.firm_version().await;
    SettingsService::new(&REGISTRY, Arc::new(MemoryDeviceStore::new()))
        .firm_profile_update(&e.ctx(), &named("Cabinet"), old)
        .await
        .unwrap();
    let s = e.step(Firm, firm(FirmProfilePatch::default(), old)).await;
    assert_eq!(s.steps[1].state, StepState::Completed);
    assert_eq!(s.firm_profile.unwrap().name.as_deref(), Some("Cabinet"));
}

#[tokio::test]
async fn a_name_set_in_settings_satisfies_the_skipped_step() {
    let e = env().await;
    e.step(Firm, OnboardingPayload::Skip).await;
    let s = e.step(Done, OnboardingPayload::Complete).await;
    assert_eq!(s.reminder, [Firm]);
    let settings = SettingsService::new(&REGISTRY, Arc::new(MemoryDeviceStore::new()));
    let version = s.firm_profile.unwrap().updated_at;
    settings
        .firm_profile_update(&e.ctx(), &named("Cabinet"), version)
        .await
        .unwrap();
    let s = e.state().await;
    assert_eq!(s.steps[1].state, StepState::Skipped);
    assert!(!s.steps[1].needs_attention);
    assert!(s.reminder.is_empty());
}

// --- reminder -------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn there_is_no_reminder_during_the_first_run() {
    let e = env().await;
    let s = e.step(Firm, OnboardingPayload::Skip).await;
    assert!(s.steps[1].needs_attention);
    assert!(s.reminder.is_empty());
}

#[tokio::test]
async fn dismissing_hides_the_reminder_until_a_later_skip() {
    let e = env_with(BEFORE_NUMBERING).await;
    e.step(Firm, OnboardingPayload::Skip).await;
    e.clock.set(at(10));
    let s = e.step(Done, OnboardingPayload::Complete).await;
    // `backup` was pending: done skipped it, and its key is not confirmed.
    assert_eq!(s.reminder, [Firm, Backup]);
    e.clock.set(at(20));
    let s = e.svc.dismiss_reminder(&e.ctx(), FV).await.unwrap();
    assert!(s.reminder.is_empty());
    assert!(
        s.steps[1].needs_attention,
        "dismissing hides, it does not satisfy"
    );
    assert_eq!(
        e.stored("onboarding.reminder_dismissed_at").await,
        Some(json!("2026-05-28T20:26:40.020Z"))
    );
    // Dismissing again at the same instant changes nothing.
    let count = e.change_count().await;
    e.svc.dismiss_reminder(&e.ctx(), FV).await.unwrap();
    assert_eq!(e.change_count().await, count);
}

#[tokio::test]
async fn a_step_skipped_after_the_dismissal_brings_the_reminder_back() {
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Complete).await;
    let version = e.firm_version().await;
    e.step(Firm, firm(named("Cabinet"), version)).await;
    let s = e.step(Done, OnboardingPayload::Complete).await;
    assert!(s.reminder.is_empty());
    e.clock.set(at(10));
    e.svc.dismiss_reminder(&e.ctx(), FV).await.unwrap();
    // A later build brings `backup`; the user skips it in the « Nouvelles étapes » prompt.
    let later = OnboardingService::new(STEPS);
    e.clock.set(at(20));
    let s = later
        .complete_step(&e.ctx(), Backup, &OnboardingPayload::Skip, FV)
        .await
        .unwrap();
    assert_eq!(s.reminder, [Backup]);
}

#[tokio::test]
async fn re_skipping_after_dismissal_does_not_bring_the_reminder_back() {
    let e = env().await;
    e.step(Firm, OnboardingPayload::Skip).await;
    e.step(Done, OnboardingPayload::Complete).await;
    e.clock.set(at(10));
    e.svc.dismiss_reminder(&e.ctx(), FV).await.unwrap();
    e.clock.set(at(20));
    let s = e.step(Firm, OnboardingPayload::Skip).await;
    assert!(s.reminder.is_empty());
    assert!(s.steps[1].needs_attention);
}

#[tokio::test]
async fn a_skipped_welcome_is_never_in_the_reminder() {
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Skip).await;
    let version = e.firm_version().await;
    e.step(Firm, firm(named("Cabinet"), version)).await;
    let s = e.step(Done, OnboardingPayload::Complete).await;
    assert_eq!(s.steps[0].state, StepState::Skipped);
    assert!(!s.steps[0].needs_attention);
    assert!(s.reminder.is_empty());
}

// --- a step added by a later build ----------------------------------------------------------------------------------

#[tokio::test]
async fn a_step_added_later_shows_in_order_and_takes_skip() {
    let e = env_with(STEPS).await;
    let s = e.state().await;
    let steps: Vec<_> = s.steps.iter().map(|i| i.step).collect();
    assert_eq!(steps, [Welcome, Firm, Backup, Numbering, Done]);
    assert_eq!(s.steps[2].settings_section, Some(SettingsSection::Backup));
    e.step(Welcome, OnboardingPayload::Complete).await;
    let s = e.step(Firm, OnboardingPayload::Skip).await;
    assert_eq!(s.current, Backup);
    let s = e.step(Backup, OnboardingPayload::Skip).await;
    assert_eq!(s.current, Numbering);
    let s = e.step(Numbering, OnboardingPayload::Skip).await;
    assert_eq!(s.current, Done);
    let version = e.firm_version().await;
    assert_eq!(
        e.try_step(Backup, firm(named("X"), version)).await,
        Err(CoreError::Validation {
            field: "payload",
            key: "onboarding.payload_mismatch"
        })
    );
}

#[tokio::test]
async fn a_step_added_after_completion_asks_once_for_the_new_steps() {
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Complete).await;
    e.step(Done, OnboardingPayload::Complete).await;
    assert_eq!(e.state().await.mode, OnboardingMode::None);
    // The next build ships `backup`, over the same database.
    let later = OnboardingService::new(STEPS);
    let s = later.state(&e.ctx(), FV).await.unwrap();
    assert_eq!(s.mode, OnboardingMode::NewSteps);
    assert_eq!(s.current, Backup);
    assert_eq!(s.steps[2].state, StepState::Pending);
    // The prompt ends with `done` again: the new step is skipped, the mode goes back to none for good.
    let s = later
        .complete_step(&e.ctx(), Done, &OnboardingPayload::Complete, FV)
        .await
        .unwrap();
    assert_eq!(s.mode, OnboardingMode::None);
    assert_eq!(s.steps[2].state, StepState::Skipped);
    assert_eq!(
        e.stored("onboarding.completed_at").await,
        Some(json!("2026-05-28T20:26:40.000Z"))
    );
}

// --- the backup step (#66) -------------------------------------------------------------------------------------------

#[tokio::test]
async fn the_backup_step_is_complete_only_with_a_folder_and_a_confirmed_key() {
    for (folder_set, key_saved, want) in [
        (false, false, StepState::Skipped),
        (true, false, StepState::Skipped),
        (false, true, StepState::Skipped),
        (true, true, StepState::Completed),
    ] {
        let e = env_with(STEPS).await;
        let facts = device(folder_set, key_saved);
        let done = e
            .svc
            .complete_step(&e.ctx(), Backup, &OnboardingPayload::Complete, facts)
            .await
            .unwrap();
        assert_eq!(done.steps[2].state, want, "{folder_set} {key_saved}");
        assert_eq!(done.steps[2].needs_attention, want == StepState::Skipped);
    }
}

#[tokio::test]
async fn the_reminder_lists_backup_only_with_a_folder_and_an_unconfirmed_key() {
    let e = env_with(BEFORE_NUMBERING).await;
    let version = e.firm_version().await;
    e.step(Firm, firm(named("Cabinet"), version)).await;
    e.step(Backup, OnboardingPayload::Skip).await;
    e.step(Done, OnboardingPayload::Complete).await;
    let read = async |facts| e.svc.state(&e.ctx(), facts).await.unwrap();
    // No folder: the banner says it, the reminder does not.
    let without = read(device(false, false)).await;
    assert!(without.steps[2].needs_attention);
    assert!(without.reminder.is_empty());
    assert_eq!(read(device(true, false)).await.reminder, [Backup]);
    // Confirmed in Réglages afterwards.
    let saved = read(device(true, true)).await;
    assert!(!saved.steps[2].needs_attention);
    assert!(saved.reminder.is_empty());
}

#[tokio::test]
async fn dismissing_does_not_hide_a_step_the_reminder_did_not_list() {
    let e = env_with(BEFORE_NUMBERING).await;
    e.step(Firm, OnboardingPayload::Skip).await;
    e.step(Backup, OnboardingPayload::Skip).await;
    e.step(Done, OnboardingPayload::Complete).await;
    e.clock.set(at(10));
    let dismiss = async |facts| e.svc.dismiss_reminder(&e.ctx(), facts).await.unwrap();
    // No folder yet: only the profile is on screen.
    assert!(dismiss(device(false, false)).await.reminder.is_empty());
    let chosen = e.svc.state(&e.ctx(), device(true, false)).await.unwrap();
    assert_eq!(chosen.reminder, [Backup]);
    // On screen this time.
    e.clock.set(at(20));
    assert!(dismiss(device(true, false)).await.reminder.is_empty());
}

// --- persistence and restore ----------------------------------------------------------------------------------------

#[tokio::test]
async fn the_state_survives_a_new_service_and_a_new_connection() {
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Complete).await;
    let db = Arc::new(
        Db::open(harvey_db::DbConfig::new(
            e.dir.clone(),
            harvey_db::OpenRole::App {
                latest_version: LATEST_SCHEMA_VERSION,
            },
        ))
        .await
        .unwrap(),
    );
    let ctx = Ctx::new(db, e.clock.clone(), Actor::app());
    let s = OnboardingService::new(BEFORE)
        .state(&ctx, FV)
        .await
        .unwrap();
    assert_eq!(s.current, Firm);
    assert_eq!(s.mode, OnboardingMode::FirstRun);
}

#[tokio::test]
async fn a_restored_completed_database_does_not_show_the_onboarding_again() {
    // The backup: a database whose onboarding is done.
    let done = env().await;
    done.step(Done, OnboardingPayload::Complete).await;
    let rows: Vec<(String, String, UtcInstant, UtcInstant, String, String)> = sqlx::query_as(
        "SELECT key, value_json, created_at, updated_at, created_by, updated_by FROM settings",
    )
    .fetch_all(&mut done.raw().await)
    .await
    .unwrap();
    // A fresh install, mid-flow, restores it: its settings rows are replaced.
    let e = env().await;
    e.step(Welcome, OnboardingPayload::Complete).await;
    let mut conn = e.raw().await;
    sqlx::query("DELETE FROM settings")
        .execute(&mut conn)
        .await
        .unwrap();
    for (key, value, created_at, updated_at, created_by, updated_by) in rows {
        sqlx::query(
            "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(key)
        .bind(value)
        .bind(created_at)
        .bind(updated_at)
        .bind(created_by)
        .bind(updated_by)
        .execute(&mut conn)
        .await
        .unwrap();
    }
    assert_eq!(e.state().await.mode, OnboardingMode::None);
}

#[tokio::test]
async fn an_unknown_stored_step_is_ignored_and_kept() {
    let e = env().await;
    let ctx = e.ctx();
    // A database from a newer build, which has a `payment` step.
    let mut records = StepRecords::new();
    records.insert(
        "payment".into(),
        StepRecord {
            state: RecordedState::Completed,
            at: T0,
        },
    );
    SettingsService::new(&REGISTRY, Arc::new(MemoryDeviceStore::new()))
        .update_internal(&ctx, ONBOARDING_STEPS, records)
        .await
        .unwrap();
    let s = e.step(Welcome, OnboardingPayload::Complete).await;
    assert_eq!(s.steps.len(), 3);
    let stored = e.stored("onboarding.steps").await.unwrap();
    assert_eq!(stored["payment"]["state"], json!("completed"));
    assert_eq!(stored["welcome"]["state"], json!("completed"));
}

#[tokio::test]
async fn an_invalid_stored_value_reads_as_a_fresh_onboarding() {
    let e = env().await;
    sqlx::query(
        "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
         VALUES ('onboarding.steps', '{\"welcome\": {\"state\": \"pending\"}}', ?, ?, ?, ?)",
    )
    .bind(T0)
    .bind(T0)
    .bind(crate::SEEDED_USER_ID)
    .bind(crate::SEEDED_USER_ID)
    .execute(&mut e.raw().await)
    .await
    .unwrap();
    let s = e.state().await;
    assert_eq!(s.current, Welcome);
    assert_eq!(s.steps[0].state, StepState::Pending);
}

#[tokio::test]
async fn a_missing_firm_row_is_not_found() {
    let e = env().await;
    sqlx::query("DELETE FROM firm_profile")
        .execute(&mut e.raw().await)
        .await
        .unwrap();
    assert_eq!(
        e.svc.state(&e.ctx(), FV).await,
        Err(CoreError::NotFound {
            entity: "firm_profile"
        })
    );
}

// --- the numbering step (#72) ---------------------------------------------------------------------------------------

const MATTER: NumberingTarget = NumberingTarget::Matter;

fn choose(preset: Option<NumberingPresetId>) -> OnboardingPayload {
    OnboardingPayload::Numbering { preset }
}

fn numbering_info(state: &OnboardingState) -> &OnboardingStepInfo {
    state.steps.iter().find(|i| i.step == Numbering).unwrap()
}

impl Env {
    async fn schemes(&self) -> Vec<(String, String, String, i64)> {
        sqlx::query_as("SELECT pattern, reset, scope, active FROM numbering_scheme ORDER BY id")
            .fetch_all(&mut self.raw().await)
            .await
            .unwrap()
    }

    fn numbering(&self) -> NumberingService {
        NumberingService::new(self.ctx())
    }

    async fn custom_scheme(&self, pattern: &str) {
        let update = NumberingUpdate {
            target: MATTER,
            pattern: pattern.to_owned(),
            reset: NumberingReset::Never,
            scope: NumberingScope::Global,
        };
        self.numbering().update(&update).await.unwrap();
    }
}

#[tokio::test]
async fn the_numbering_step_comes_between_the_backup_and_the_end() {
    let e = env_with(STEPS).await;
    let s = e.state().await;
    let steps: Vec<_> = s.steps.iter().map(|i| i.step).collect();
    assert_eq!(steps, [Welcome, Firm, Backup, Numbering, Done]);
    assert_eq!(
        numbering_info(&s).settings_section,
        Some(SettingsSection::Numbering)
    );
    let shown = s.numbering.unwrap();
    assert_eq!(shown.current, Some(NumberingPresetId::Year));
    assert_eq!(shown.pattern, "{YYYY}-{SEQ:4}");
    // `T0` is in 2026.
    let examples: Vec<_> = shown.presets.iter().map(|p| p.example.as_str()).collect();
    assert_eq!(examples, ["2026-0042", "26/042", "FAM-2026-001"]);
}

#[tokio::test]
async fn nothing_is_shown_while_the_step_is_not_available() {
    assert_eq!(env().await.state().await.numbering, None);
}

#[tokio::test]
async fn a_preset_becomes_the_scheme_and_completes_the_step() {
    for (id, pattern, scope) in [
        (NumberingPresetId::ShortYear, "{YY}/{SEQ:3}", "global"),
        (
            NumberingPresetId::AreaYear,
            "{AREA}-{YYYY}-{SEQ:3}",
            "practice_area",
        ),
    ] {
        let e = env_with(STEPS).await;
        let s = e.step(Numbering, choose(Some(id))).await;
        assert_eq!(numbering_info(&s).state, StepState::Completed);
        let shown = s.numbering.unwrap();
        assert_eq!((shown.current, shown.pattern.as_str()), (Some(id), pattern));
        assert_eq!(
            e.schemes().await,
            [
                ("{YYYY}-{SEQ:4}".into(), "yearly".into(), "global".into(), 0),
                (pattern.into(), "yearly".into(), scope.into(), 1),
            ]
        );
        let entities: Vec<String> = sqlx::query_scalar("SELECT entity FROM change_log ORDER BY id")
            .fetch_all(&mut e.raw().await)
            .await
            .unwrap();
        assert_eq!(
            entities,
            ["numbering_scheme", "numbering_scheme", "settings"]
        );
        // Again: nothing to write.
        let count = e.change_count().await;
        e.step(Numbering, choose(Some(id))).await;
        assert_eq!(e.change_count().await, count);
    }
}

#[tokio::test]
async fn the_preset_in_force_completes_without_writing_a_scheme() {
    let e = env_with(STEPS).await;
    let s = e
        .step(Numbering, choose(Some(NumberingPresetId::Year)))
        .await;
    assert_eq!(numbering_info(&s).state, StepState::Completed);
    assert!(!numbering_info(&s).needs_attention);
    assert_eq!(e.schemes().await.len(), 1);
    // The step's state only.
    assert_eq!(e.change_count().await, 1);
}

#[tokio::test]
async fn a_custom_scheme_is_kept_and_completes_the_step() {
    let e = env_with(STEPS).await;
    e.custom_scheme("M{SEQ:3}").await;
    let schemes = e.schemes().await;
    let s = e.state().await;
    assert_eq!(s.numbering.as_ref().unwrap().current, None);
    assert_eq!(s.numbering.as_ref().unwrap().pattern, "M{SEQ:3}");
    // The user's pattern is not in `Debug`.
    assert!(!format!("{s:?}").contains("M{SEQ:3}"));
    let s = e.step(Numbering, choose(None)).await;
    assert_eq!(numbering_info(&s).state, StepState::Completed);
    assert_eq!(e.schemes().await, schemes);
}

#[tokio::test]
async fn keeping_the_default_scheme_completes_the_step() {
    let e = env_with(STEPS).await;
    let s = e.step(Numbering, choose(None)).await;
    assert_eq!(numbering_info(&s).state, StepState::Completed);
}

#[tokio::test]
async fn skipping_numbering_changes_nothing_and_needs_attention() {
    let e = env_with(STEPS).await;
    let s = e.step(Numbering, OnboardingPayload::Skip).await;
    assert_eq!(numbering_info(&s).state, StepState::Skipped);
    assert!(numbering_info(&s).needs_attention);
    assert_eq!(e.schemes().await.len(), 1);
    assert_eq!(
        e.try_step(Numbering, OnboardingPayload::Complete).await,
        Err(CoreError::Validation {
            field: "payload",
            key: "onboarding.payload_mismatch"
        })
    );
    assert_eq!(
        e.try_step(Welcome, choose(None)).await,
        Err(CoreError::Validation {
            field: "payload",
            key: "onboarding.payload_mismatch"
        })
    );
}

#[tokio::test]
async fn a_changed_or_used_numbering_no_longer_needs_attention() {
    // Changed in Réglages, even back to the seeded pattern.
    let e = env_with(STEPS).await;
    e.step(Numbering, OnboardingPayload::Skip).await;
    let s = e.step(Done, OnboardingPayload::Complete).await;
    assert!(s.reminder.contains(&Numbering));
    e.custom_scheme("M{SEQ:3}").await;
    let s = e.state().await;
    assert!(!numbering_info(&s).needs_attention);
    assert!(!s.reminder.contains(&Numbering));

    // A counter exists.
    let e = env_with(STEPS).await;
    e.step(Numbering, OnboardingPayload::Skip).await;
    e.numbering()
        .set_next(&NumberingSetNext {
            target: MATTER,
            value: 43,
            practice_area_id: None,
        })
        .await
        .unwrap();
    let s = e.state().await;
    assert_eq!(numbering_info(&s).state, StepState::Skipped);
    assert!(!numbering_info(&s).needs_attention);
}

#[tokio::test]
async fn a_failed_step_write_rolls_the_scheme_back() {
    let e = env_with(STEPS).await;
    sqlx::query(
        "CREATE TRIGGER no_steps BEFORE INSERT ON settings WHEN NEW.key = 'onboarding.steps' \
         BEGIN SELECT RAISE(ABORT, 'refused'); END",
    )
    .execute(&mut e.raw().await)
    .await
    .unwrap();
    let refused = e
        .try_step(Numbering, choose(Some(NumberingPresetId::ShortYear)))
        .await;
    assert!(refused.is_err());
    assert_eq!(e.schemes().await.len(), 1);
    assert_eq!(e.change_count().await, 0);
}

#[tokio::test]
async fn without_a_matter_scheme_the_step_is_not_found() {
    let e = env_with(STEPS).await;
    sqlx::query("UPDATE numbering_scheme SET active = 0")
        .execute(&mut e.raw().await)
        .await
        .unwrap();
    for preset in [None, Some(NumberingPresetId::Year)] {
        assert_eq!(
            e.try_step(Numbering, choose(preset)).await,
            Err(CoreError::NotFound {
                entity: "numbering_scheme"
            })
        );
    }
    assert_eq!(e.change_count().await, 0);
}

#[tokio::test]
async fn a_finished_onboarding_is_offered_the_numbering_step() {
    let e = env_with(BEFORE_NUMBERING).await;
    e.step(Done, OnboardingPayload::Complete).await;
    let later = OnboardingService::new(STEPS);
    let s = later.state(&e.ctx(), FV).await.unwrap();
    assert_eq!(s.mode, OnboardingMode::NewSteps);
    assert_eq!(s.current, Numbering);
}

#[test]
fn the_numbering_payload_is_the_contract_shape() {
    let parsed: OnboardingPayload =
        serde_json::from_value(json!({ "kind": "numbering", "preset": "area_year" })).unwrap();
    assert_eq!(parsed, choose(Some(NumberingPresetId::AreaYear)));
    assert_eq!(parsed.kind(), "numbering");
    let kept: OnboardingPayload =
        serde_json::from_value(json!({ "kind": "numbering", "preset": null })).unwrap();
    assert_eq!(kept, choose(None));
}
