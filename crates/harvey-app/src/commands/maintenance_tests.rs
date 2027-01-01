//! The commands around a maintenance operation (#65): refused during it, back after it without a restart.

use harvey_core::numbering::NumberingTarget;
use harvey_core::reference::RefList;
use harvey_core::settings::{SettingsSection, UI_SETTINGS_SECTION, WindowFrame};
use harvey_core::{Id, UtcInstant};
use harvey_db::MaintenanceGuard;
use serde_json::json;
use tauri::test::MockRuntime;
use tauri::{App, Manager, State};

use super::{dashboard, firm_profile, mention, numbering, onboarding, person, reference, settings};
use crate::error::AppError;
use crate::settings_window::{TauriWindows, WindowManager};
use crate::startup::Startup;
use crate::startup::testing::{booted_app, fake_platform};
use crate::test_support::{parse, restore_guard};

/// One read or write of every domain, with the error it ended with.
async fn call_all(app: &App<MockRuntime>) -> Vec<(&'static str, Option<AppError>)> {
    let s = || -> State<'_, Startup> { app.state() };
    let person = json!({ "last_name": "Dupont" });
    // The seeded scheme and value: both writes change nothing.
    let scheme = json!({
        "target": "matter", "pattern": "{YYYY}-{SEQ:4}", "reset": "yearly", "scope": "global"
    });
    let next = json!({ "target": "matter", "value": 1, "practice_area_id": null });
    let sample = json!({
        "target": "matter", "pattern": "{SEQ:1}", "reset": "never", "scope": "global",
        "practice_area_id": null, "client_short_code": null
    });
    vec![
        (
            "person_list",
            person::person_list(s(), parse(json!({}))).await.err(),
        ),
        (
            "person_create",
            person::person_create(s(), parse(person)).await.err(),
        ),
        (
            "ref_list",
            reference::ref_list(s(), RefList::NoteType).await.err(),
        ),
        ("dashboard_get", dashboard::dashboard_get(s()).await.err()),
        (
            "firm_profile_get",
            firm_profile::firm_profile_get(s()).await.err(),
        ),
        (
            "settings_get",
            settings::settings_get(s(), None).await.err(),
        ),
        (
            "onboarding_state",
            onboarding::onboarding_state(s()).await.err(),
        ),
        (
            "onboarding_dismiss_reminder",
            onboarding::onboarding_dismiss_reminder(s()).await.err(),
        ),
        (
            "mention_resolve",
            mention::mention_resolve(s(), Vec::new()).await.err(),
        ),
        (
            "numbering_get",
            numbering::numbering_get(s(), NumberingTarget::Matter)
                .await
                .err(),
        ),
        (
            "numbering_update",
            numbering::numbering_update(s(), parse(scheme)).await.err(),
        ),
        (
            "numbering_preview",
            numbering::numbering_preview(s(), parse(sample)).await.err(),
        ),
        (
            "numbering_set_next",
            numbering::numbering_set_next(s(), parse(next)).await.err(),
        ),
    ]
}

async fn hold(app: &App<MockRuntime>) -> MaintenanceGuard {
    let startup: State<'_, Startup> = app.state();
    let ctx = startup.services().await.unwrap().ctx().await.unwrap();
    restore_guard(ctx.db()).await
}

#[tokio::test]
async fn commands_answer_maintenance_then_work_again() {
    let tmp = tempfile::tempdir().unwrap();
    let app = booted_app(tmp.path(), fake_platform(), |_| {}).await;
    let guard = hold(&app).await;
    for (command, error) in call_all(&app).await {
        assert_eq!(error, Some(AppError::Maintenance), "{command}");
    }
    // Refused before the arguments are looked at.
    let stale = UtcInstant::from_millisecond_unchecked(0);
    let update = person::person_update(app.state(), Id::new(), parse(json!({})), stale).await;
    assert_eq!(update.err(), Some(AppError::Maintenance));

    guard.finish().await.unwrap();
    for (command, error) in call_all(&app).await {
        assert_eq!(error, None, "{command}");
    }
}

/// The settings window still opens during maintenance: only its saved state is out of reach.
#[tokio::test]
async fn the_settings_window_state_is_skipped_during_maintenance() {
    let tmp = tempfile::tempdir().unwrap();
    let app = booted_app(tmp.path(), fake_platform(), |_| {}).await;
    let windows = TauriWindows::new(app.handle().clone());
    let frame = WindowFrame {
        x: 10,
        y: 20,
        width: 800,
        height: 600,
    };
    crate::settings_window::save_frame(app.handle(), frame).await;
    let guard = hold(&app).await;
    assert_eq!(windows.saved_frame().await, None);
    windows.store_section(SettingsSection::ReferenceLists).await;
    guard.finish().await.unwrap();

    assert_eq!(windows.saved_frame().await, Some(frame));
    let section = async || {
        let startup: State<'_, Startup> = app.state();
        let state = startup.services().await.unwrap();
        let ctx = state.ctx().await.unwrap();
        state.settings().get(&ctx, UI_SETTINGS_SECTION).await
    };
    assert_ne!(section().await, Ok(SettingsSection::ReferenceLists));
    windows.store_section(SettingsSection::ReferenceLists).await;
    assert_eq!(section().await, Ok(SettingsSection::ReferenceLists));
}
