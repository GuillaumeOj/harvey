//! The commands around a maintenance operation (#65): refused during it, back after it without a restart.

use std::sync::Arc;

use harvey_core::reference::RefList;
use harvey_core::settings::{SettingsSection, UI_SETTINGS_SECTION, WindowFrame};
use harvey_core::{Id, SystemClock, UtcInstant};
use harvey_db::{MaintenanceGuard, MaintenanceOp};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tauri::test::MockRuntime;
use tauri::{App, Manager, State};

use super::{dashboard, firm_profile, mention, onboarding, person, reference, settings};
use crate::error::AppError;
use crate::settings_window::{TauriWindows, WindowManager};
use crate::startup::Startup;
use crate::startup::testing::{booted_app, fake_platform};

async fn app(root: &std::path::Path) -> App<MockRuntime> {
    booted_app(root, fake_platform(), |_| {}).await
}

/// An argument as the webview sends it.
fn parse<T: DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).unwrap()
}

/// One read or write of every domain, with the error it ended with.
async fn call_all(app: &App<MockRuntime>) -> Vec<(&'static str, Option<AppError>)> {
    let s = || -> State<'_, Startup> { app.state() };
    let person = json!({ "last_name": "Dupont" });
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
    ]
}

async fn hold(app: &App<MockRuntime>) -> MaintenanceGuard {
    let startup: State<'_, Startup> = app.state();
    let ctx = startup.services().await.unwrap().ctx().await.unwrap();
    MaintenanceGuard::acquire(ctx.db(), MaintenanceOp::Restore, Arc::new(SystemClock))
        .await
        .unwrap()
}

#[tokio::test]
async fn commands_answer_maintenance_then_work_again() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(tmp.path()).await;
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
    let app = app(tmp.path()).await;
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
