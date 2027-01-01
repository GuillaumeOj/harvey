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

    use super::*;
    use crate::commands::test_support::Fixture;
    use crate::test_support::parse;

    fn scheme(pattern: &str, reset: &str) -> NumberingUpdate {
        parse(json!({ "target": "matter", "pattern": pattern, "reset": reset, "scope": "global" }))
    }

    fn sample(pattern: &str, reset: &str) -> NumberingPreviewInput {
        parse(json!({
            "target": "matter", "pattern": pattern, "reset": reset, "scope": "global",
            "practice_area_id": null, "client_short_code": null, "start_at": null
        }))
    }

    fn next(target: &str, value: i64) -> NumberingSetNext {
        parse(json!({ "target": target, "value": value, "practice_area_id": null }))
    }

    #[tokio::test]
    async fn every_command_round_trips() {
        let fx = Fixture::new().await;

        let seeded = numbering_get(fx.startup(), NumberingTarget::Matter)
            .await
            .unwrap();
        assert_eq!(seeded.scheme.pattern, "{YYYY}-{SEQ:4}");
        assert_eq!(seeded.next_value, 1);

        let updated = numbering_update(fx.startup(), scheme("M{SEQ:3}", "never"))
            .await
            .unwrap();
        assert_eq!(updated.scheme.pattern, "M{SEQ:3}");

        numbering_set_next(fx.startup(), next("matter", 7))
            .await
            .unwrap();
        let preview = numbering_preview(fx.startup(), sample("M{SEQ:3}", "never"))
            .await
            .unwrap();
        assert_eq!(preview.reference.as_deref(), Some("M007"));
        assert_eq!(preview.next_value, Some(7));
    }

    #[tokio::test]
    async fn the_preview_takes_a_start_value() {
        let fx = Fixture::new().await;
        let from = |start_at: i64| NumberingPreviewInput {
            start_at: Some(start_at),
            ..sample("M{SEQ:3}", "never")
        };

        let preview = numbering_preview(fx.startup(), from(43)).await.unwrap();
        assert_eq!(preview.reference.as_deref(), Some("M043"));
        let refused = numbering_preview(fx.startup(), from(0)).await.unwrap();
        assert_eq!(refused.next_value, Some(1));
        assert_eq!(refused.errors[0].key, "numbering.next_below_one");
    }

    #[tokio::test]
    async fn a_rule_error_reaches_app_error_with_its_field_and_key() {
        let fx = Fixture::new().await;

        let refused = numbering_update(fx.startup(), scheme("{SEQ:4}", "yearly")).await;
        assert_eq!(
            refused.err(),
            Some(AppError::validation(
                "reset",
                "numbering.reset.requires_year"
            ))
        );
        let refused = numbering_set_next(fx.startup(), next("matter", -1)).await;
        assert_eq!(
            refused.err(),
            Some(AppError::validation("value", "numbering.next_below_one"))
        );
        let none = numbering_get(fx.startup(), NumberingTarget::Invoice).await;
        assert_eq!(none.err(), Some(AppError::NotFound));
    }

    #[tokio::test]
    async fn the_preview_has_every_error_at_once() {
        let fx = Fixture::new().await;

        let preview = numbering_preview(fx.startup(), sample("{nope}", "monthly"))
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
