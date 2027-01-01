//! `numbering_*`: the numbering schemes (#69). Thin adapters over `harvey_core::numbering::NumberingService`: every
//! rule lives there, and a `CoreError` reaches the UI as the same `AppError`. Granted to the settings window only.

use harvey_core::numbering::{
    NumberingPreview, NumberingPreviewInput, NumberingService, NumberingSetNext, NumberingState,
    NumberingTarget, NumberingUpdate,
};
use tauri::State;

use crate::error::AppError;
use crate::startup::Startup;

async fn service(startup: &Startup) -> Result<NumberingService, AppError> {
    Ok(NumberingService::new(
        startup.services().await?.ctx().await?,
    ))
}

/// The active scheme of `target`, its next value and the presets.
#[tauri::command]
#[specta::specta]
pub async fn numbering_get(
    startup: State<'_, Startup>,
    target: NumberingTarget,
) -> Result<NumberingState, AppError> {
    Ok(service(&startup).await?.get(target).await?)
}

/// Replaces the active scheme of a target.
#[tauri::command]
#[specta::specta]
pub async fn numbering_update(
    startup: State<'_, Startup>,
    input: NumberingUpdate,
) -> Result<NumberingState, AppError> {
    Ok(service(&startup).await?.update(&input).await?)
}

/// The next reference of a scheme that need not be saved, or every error of it.
#[tauri::command]
#[specta::specta]
pub async fn numbering_preview(
    startup: State<'_, Startup>,
    input: NumberingPreviewInput,
) -> Result<NumberingPreview, AppError> {
    Ok(service(&startup).await?.preview(&input).await?)
}

/// Moves the counter of the active scheme up.
#[tauri::command]
#[specta::specta]
pub async fn numbering_set_next(
    startup: State<'_, Startup>,
    input: NumberingSetNext,
) -> Result<(), AppError> {
    Ok(service(&startup).await?.set_next(&input).await?)
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tauri::test::MockRuntime;
    use tauri::{App, Manager};

    use super::*;
    use crate::startup::testing::{booted_app, fake_platform};
    use crate::test_support::parse;

    async fn app(tmp: &tempfile::TempDir) -> App<MockRuntime> {
        booted_app(tmp.path(), fake_platform(), |_| {}).await
    }

    fn scheme(pattern: &str, reset: &str) -> NumberingUpdate {
        parse(json!({ "target": "matter", "pattern": pattern, "reset": reset, "scope": "global" }))
    }

    fn sample(pattern: &str, reset: &str) -> NumberingPreviewInput {
        parse(json!({
            "target": "matter", "pattern": pattern, "reset": reset, "scope": "global",
            "practice_area_id": null, "client_short_code": null
        }))
    }

    fn next(target: &str, value: i64) -> NumberingSetNext {
        parse(json!({ "target": target, "value": value, "practice_area_id": null }))
    }

    #[tokio::test]
    async fn every_command_round_trips() {
        let tmp = tempfile::tempdir().unwrap();
        let app = app(&tmp).await;

        let seeded = numbering_get(app.state(), NumberingTarget::Matter)
            .await
            .unwrap();
        assert_eq!(seeded.scheme.pattern, "{YYYY}-{SEQ:4}");
        assert_eq!(seeded.next_value, 1);

        let updated = numbering_update(app.state(), scheme("M{SEQ:3}", "never"))
            .await
            .unwrap();
        assert_eq!(updated.scheme.pattern, "M{SEQ:3}");

        numbering_set_next(app.state(), next("matter", 7))
            .await
            .unwrap();
        let preview = numbering_preview(app.state(), sample("M{SEQ:3}", "never"))
            .await
            .unwrap();
        assert_eq!(preview.reference.as_deref(), Some("M007"));
        assert_eq!(preview.next_value, Some(7));
    }

    #[tokio::test]
    async fn a_rule_error_reaches_app_error_with_its_field_and_key() {
        let tmp = tempfile::tempdir().unwrap();
        let app = app(&tmp).await;

        let refused = numbering_update(app.state(), scheme("{SEQ:4}", "yearly")).await;
        assert_eq!(
            refused.err(),
            Some(AppError::validation(
                "reset",
                "numbering.reset.requires_year"
            ))
        );
        let refused = numbering_set_next(app.state(), next("matter", -1)).await;
        assert_eq!(
            refused.err(),
            Some(AppError::validation("value", "numbering.next_below_one"))
        );
        let none = numbering_get(app.state(), NumberingTarget::Invoice).await;
        assert_eq!(none.err(), Some(AppError::NotFound));
    }

    #[tokio::test]
    async fn the_preview_has_every_error_at_once() {
        let tmp = tempfile::tempdir().unwrap();
        let app = app(&tmp).await;

        let preview = numbering_preview(app.state(), sample("{nope}", "monthly"))
            .await
            .unwrap();
        assert_eq!(preview.reference, None);
        let errors: Vec<(&str, &str)> = preview
            .errors
            .iter()
            .map(|e| (e.field.as_str(), e.key.as_str()))
            .collect();
        assert_eq!(
            errors,
            [
                ("pattern", "numbering.pattern.unknown_token"),
                ("pattern", "numbering.pattern.seq_missing"),
                ("reset", "numbering.reset.requires_year"),
                ("reset", "numbering.reset.requires_month"),
            ]
        );
    }
}
