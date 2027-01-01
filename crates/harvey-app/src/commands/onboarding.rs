//! `onboarding_state` / `onboarding_complete_step` / `onboarding_dismiss_reminder` (#46): thin adapters over
//! `harvey_core::onboarding::OnboardingService`, with what this Mac knows outside the database: the cached FileVault
//! status and where the backup is set up. The rules live there; logs carry step names and error kinds only.
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::onboarding::{DeviceFacts, OnboardingPayload, OnboardingState, OnboardingStep};
use harvey_core::{Actor, CoreError};
use tauri::State;

use crate::error::AppError;
use crate::startup::{AppState, Startup};

/// The onboarding, derived: what the main window shows, the steps and the reminder.
#[tauri::command]
#[specta::specta]
pub async fn onboarding_state(startup: State<'_, Startup>) -> Result<OnboardingState, AppError> {
    let s = startup.services().await?;
    let ctx = s.ctx().await?;
    Ok(s.onboarding().state(&ctx, device_facts(s).await?).await?)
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
    let ctx = s.ctx().await?;
    let device = device_facts(s).await?;
    let service = s.onboarding();
    Ok(service.complete_step(&ctx, step, &payload, device).await?)
}

/// Hides the skipped-steps reminder until a step is skipped later; returns the new state.
#[tauri::command]
#[specta::specta]
pub async fn onboarding_dismiss_reminder(
    startup: State<'_, Startup>,
) -> Result<OnboardingState, AppError> {
    let s = startup.services().await?;
    let ctx = s.ctx().await?;
    let device = device_facts(s).await?;
    Ok(s.onboarding().dismiss_reminder(&ctx, device).await?)
}

/// The folder is not looked at: it may not answer.
async fn device_facts(state: &AppState) -> Result<DeviceFacts, CoreError> {
    Ok(DeviceFacts {
        filevault: state.filevault().status().await,
        backup: state.backup_runner().setup(Actor::app()).await?,
    })
}

#[cfg(test)]
mod tests {
    use harvey_core::onboarding::{OnboardingMode, StepState};
    use harvey_core::settings::FirmProfilePatch;
    use serde_json::json;

    use super::*;
    use crate::commands::test_support::Fixture;
    use crate::error::AppError;

    async fn step(
        env: &Fixture,
        step: OnboardingStep,
        payload: OnboardingPayload,
    ) -> OnboardingState {
        let done = onboarding_complete_step(env.startup(), step, payload);
        done.await.unwrap()
    }

    async fn read(env: &Fixture) -> OnboardingState {
        onboarding_state(env.startup()).await.unwrap()
    }

    #[tokio::test]
    async fn the_commands_carry_what_this_mac_knows() {
        let env = Fixture::new().await;
        let fresh = read(&env).await;
        assert_eq!(fresh.mode, OnboardingMode::FirstRun);
        let startup = env.startup();
        let state = startup.services().await.unwrap();
        assert_eq!(fresh.filevault, state.filevault().status().await);
        let json = serde_json::to_value(&fresh).unwrap();
        assert_eq!(json["current"], json!("welcome"));
        assert_eq!(json["steps"][2]["step"], json!("backup"));
        assert_eq!(json["steps"][2]["settings_section"], json!("backup"));

        // A folder, then the key confirmed: each is read again at the next call.
        step(&env, OnboardingStep::Welcome, OnboardingPayload::Complete).await;
        step(&env, OnboardingStep::Backup, OnboardingPayload::Skip).await;
        let done = step(&env, OnboardingStep::Done, OnboardingPayload::Complete).await;
        // The profile and the numbering were passed over; without a folder, backup is not repeated.
        assert_eq!(
            done.reminder,
            [OnboardingStep::FirmProfile, OnboardingStep::Numbering]
        );

        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path().join("backups");
        std::fs::create_dir(&folder).unwrap();
        let chosen = state.backup_runner().choose_folder(Actor::app(), folder);
        chosen.await.unwrap();
        assert_eq!(
            read(&env).await.reminder,
            [
                OnboardingStep::FirmProfile,
                OnboardingStep::Backup,
                OnboardingStep::Numbering
            ]
        );
        state.backup().ensure_key(Actor::app()).await.unwrap();
        let confirmed = state.backup().confirm_recovery_key_saved(Actor::app());
        confirmed.await.unwrap();
        let saved = read(&env).await;
        assert_eq!(
            saved.reminder,
            [OnboardingStep::FirmProfile, OnboardingStep::Numbering]
        );
        assert!(!saved.steps[2].needs_attention);
        let again = step(&env, OnboardingStep::Backup, OnboardingPayload::Complete).await;
        assert_eq!(again.steps[2].state, StepState::Completed);

        let dismissed = onboarding_dismiss_reminder(env.startup()).await;
        assert!(dismissed.unwrap().reminder.is_empty());
    }

    #[tokio::test]
    async fn errors_reach_the_ui_as_the_same_kind() {
        let env = Fixture::new().await;
        let payload = OnboardingPayload::Skip;
        let refused =
            onboarding_complete_step(env.startup(), OnboardingStep::Calendar, payload).await;
        assert_eq!(
            refused,
            Err(AppError::validation("step", "onboarding.step_unavailable"))
        );
        let patch = FirmProfilePatch::default();
        let welcome = onboarding_complete_step(
            env.startup(),
            OnboardingStep::Welcome,
            OnboardingPayload::FirmProfile {
                patch,
                expected_updated_at: read(&env).await.firm_profile.unwrap().updated_at,
            },
        )
        .await;
        assert_eq!(
            welcome,
            Err(AppError::validation(
                "payload",
                "onboarding.payload_mismatch"
            ))
        );
    }

    #[tokio::test]
    async fn the_numbering_step_applies_a_preset() {
        let env = Fixture::new().await;
        let payload =
            serde_json::from_value(json!({ "kind": "numbering", "preset": "short_year" }));
        let state = step(&env, OnboardingStep::Numbering, payload.unwrap()).await;
        let json = serde_json::to_value(&state).unwrap();
        assert_eq!(json["numbering"]["current"], json!("short_year"));
        assert_eq!(json["numbering"]["pattern"], json!("{YY}/{SEQ:3}"));
        assert_eq!(json["numbering"]["presets"][0]["id"], json!("year"));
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
