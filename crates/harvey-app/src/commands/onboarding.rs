//! `onboarding_state` / `onboarding_complete_step` / `onboarding_dismiss_reminder` (#46): thin adapters over
//! `harvey_core::onboarding::OnboardingService`, with the cached FileVault status. The rules live there; logs carry
//! step names and error kinds only.
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::onboarding::{
    OnboardingPayload, OnboardingService, OnboardingState, OnboardingStep,
};
use harvey_core::{CoreError, Ctx};
use tauri::State;

use crate::error::AppError;
use crate::filevault::FileVaultCheck;
use crate::startup::Startup;

/// The onboarding, derived: what the main window shows, the steps and the reminder.
#[tauri::command]
#[specta::specta]
pub async fn onboarding_state(startup: State<'_, Startup>) -> Result<OnboardingState, AppError> {
    let s = startup.services().await?;
    Ok(state(s.onboarding(), &s.ctx().await?, s.filevault()).await?)
}

/// Completes or skips `step` with `payload`; returns the new state.
#[tauri::command]
#[specta::specta]
pub async fn onboarding_complete_step(
    startup: State<'_, Startup>,
    step: OnboardingStep,
    payload: OnboardingPayload,
) -> Result<OnboardingState, AppError> {
    let s = startup.services().await?;
    Ok(complete_step(
        s.onboarding(),
        &s.ctx().await?,
        s.filevault(),
        step,
        &payload,
    )
    .await?)
}

/// Hides the skipped-steps reminder until a step is skipped later; returns the new state.
#[tauri::command]
#[specta::specta]
pub async fn onboarding_dismiss_reminder(
    startup: State<'_, Startup>,
) -> Result<OnboardingState, AppError> {
    let s = startup.services().await?;
    Ok(dismiss_reminder(s.onboarding(), &s.ctx().await?, s.filevault()).await?)
}

async fn state(
    service: &OnboardingService,
    ctx: &Ctx,
    filevault: &FileVaultCheck,
) -> Result<OnboardingState, CoreError> {
    service.state(ctx, filevault.status().await).await
}

async fn complete_step(
    service: &OnboardingService,
    ctx: &Ctx,
    filevault: &FileVaultCheck,
    step: OnboardingStep,
    payload: &OnboardingPayload,
) -> Result<OnboardingState, CoreError> {
    service
        .complete_step(ctx, step, payload, filevault.status().await)
        .await
}

async fn dismiss_reminder(
    service: &OnboardingService,
    ctx: &Ctx,
    filevault: &FileVaultCheck,
) -> Result<OnboardingState, CoreError> {
    service
        .dismiss_reminder(ctx, filevault.status().await)
        .await
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use harvey_core::migrate::{self, NoopHooks};
    use harvey_core::onboarding::{FileVaultStatus, OnboardingMode, StepState};
    use harvey_core::settings::FirmProfilePatch;
    use harvey_core::{Actor, Db, SystemClock};
    use harvey_db::{DataDir, DbConfig, LATEST_SCHEMA_VERSION, OpenRole};
    use serde_json::json;
    use tempfile::TempDir;

    use super::*;
    use crate::error::AppError;
    use crate::filevault::FakeProbe;

    struct Env {
        _tmp: TempDir,
        ctx: Ctx,
        svc: OnboardingService,
        filevault: FileVaultCheck,
    }

    async fn env() -> Env {
        let tmp = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let db = Db::open(DbConfig::new(
            dir,
            OpenRole::App {
                latest_version: LATEST_SCHEMA_VERSION,
            },
        ))
        .await
        .unwrap();
        migrate::run(&db, &NoopHooks).await.unwrap();
        Env {
            _tmp: tmp,
            ctx: Ctx::new(Arc::new(db), Arc::new(SystemClock), Actor::app()),
            svc: OnboardingService::default(),
            filevault: FileVaultCheck::new(Arc::new(FakeProbe::new(FileVaultStatus::Inactive))),
        }
    }

    #[tokio::test]
    async fn the_state_carries_the_filevault_check() {
        let e = env().await;
        let s = state(&e.svc, &e.ctx, &e.filevault).await.unwrap();
        assert_eq!(s.mode, OnboardingMode::FirstRun);
        assert_eq!(s.filevault, FileVaultStatus::Inactive);
        let json = serde_json::to_value(&s).unwrap();
        assert_eq!(json["mode"], json!("first_run"));
        assert_eq!(json["current"], json!("welcome"));
        assert_eq!(json["filevault"], json!("inactive"));
        assert_eq!(json["steps"][1]["settings_section"], json!("general"));
    }

    #[tokio::test]
    async fn a_flow_through_the_adapters_ends_with_the_reminder() {
        let e = env().await;
        let welcome = complete_step(
            &e.svc,
            &e.ctx,
            &e.filevault,
            OnboardingStep::Welcome,
            &OnboardingPayload::Complete,
        )
        .await
        .unwrap();
        let version = welcome.firm_profile.unwrap().updated_at;
        let firm = complete_step(
            &e.svc,
            &e.ctx,
            &e.filevault,
            OnboardingStep::FirmProfile,
            &OnboardingPayload::FirmProfile {
                patch: FirmProfilePatch {
                    name: Some("Cabinet".into()),
                    ..FirmProfilePatch::default()
                },
                expected_updated_at: version,
            },
        )
        .await
        .unwrap();
        assert_eq!(firm.steps[1].state, StepState::Completed);
        let done = complete_step(
            &e.svc,
            &e.ctx,
            &e.filevault,
            OnboardingStep::Done,
            &OnboardingPayload::Complete,
        )
        .await
        .unwrap();
        assert_eq!(done.mode, OnboardingMode::None);
        assert!(done.reminder.is_empty());
        // Nothing typed would have been recorded skipped: that one reminds.
        let dismissed = dismiss_reminder(&e.svc, &e.ctx, &e.filevault)
            .await
            .unwrap();
        assert!(dismissed.reminder.is_empty());
    }

    #[tokio::test]
    async fn errors_reach_the_ui_as_the_same_kind() {
        let e = env().await;
        let err = complete_step(
            &e.svc,
            &e.ctx,
            &e.filevault,
            OnboardingStep::Backup,
            &OnboardingPayload::Skip,
        )
        .await
        .unwrap_err();
        assert_eq!(
            serde_json::to_value(AppError::from(err)).unwrap(),
            serde_json::to_value(AppError::from(CoreError::Validation {
                field: "step",
                key: "onboarding.step_unavailable",
            }))
            .unwrap()
        );
        let mcp = e.ctx.with_actor(Actor::mcp());
        assert_eq!(
            dismiss_reminder(&e.svc, &mcp, &e.filevault).await,
            Err(CoreError::PermissionDenied {
                resource: "settings"
            })
        );
    }

    #[test]
    fn the_payload_is_parsed_from_the_contract_shape() {
        let payload: OnboardingPayload = serde_json::from_value(json!({
            "kind": "firm_profile",
            "patch": {},
            "expected_updated_at": "2026-01-01T00:00:00.000Z",
        }))
        .unwrap();
        assert_eq!(payload.kind(), "firm_profile");
        let step: OnboardingStep = serde_json::from_value(json!("firm_profile")).unwrap();
        assert_eq!(step, OnboardingStep::FirmProfile);
    }
}
