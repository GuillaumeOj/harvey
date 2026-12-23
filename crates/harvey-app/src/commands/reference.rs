//! `ref_*`: the reference lists (#39). Thin adapters over `harvey_core::reference::ReferenceService`: every rule lives
//! there, and a `CoreError` reaches the UI as the same `AppError`.

use harvey_core::Id;
use harvey_core::reference::{RefCreate, RefList, RefPatch, RefValue, ReferenceService};
use tauri::State;

use super::alias::window_alias;
use crate::error::AppError;
use crate::startup::{AppState, Startup};

async fn service(startup: &Startup) -> Result<ReferenceService, AppError> {
    Ok(service_of(startup.services().await?))
}

fn service_of(state: &AppState) -> ReferenceService {
    ReferenceService::new(state.ctx())
}

/// The values of `list` by position, inactive ones included.
#[tauri::command]
#[specta::specta]
pub async fn ref_list(
    startup: State<'_, Startup>,
    list: RefList,
) -> Result<Vec<RefValue>, AppError> {
    Ok(service(&startup).await?.list(list).await?)
}

window_alias!(
    main,
    async ref_list(startup: State<'_, Startup>, list: RefList) -> Result<Vec<RefValue>, AppError>
);

/// Adds a value at the end of its list.
#[tauri::command]
#[specta::specta]
pub async fn ref_create(
    startup: State<'_, Startup>,
    input: RefCreate,
) -> Result<RefValue, AppError> {
    Ok(service(&startup).await?.create(&input).await?)
}

/// Edits a value's label, colour, code or default flag.
#[tauri::command]
#[specta::specta]
pub async fn ref_update(
    startup: State<'_, Startup>,
    id: Id,
    patch: RefPatch,
) -> Result<RefValue, AppError> {
    Ok(service(&startup).await?.update(id, &patch).await?)
}

/// Reorders `list` to `ids`, which must hold exactly its values.
#[tauri::command]
#[specta::specta]
pub async fn ref_reorder(
    startup: State<'_, Startup>,
    list: RefList,
    ids: Vec<Id>,
) -> Result<Vec<RefValue>, AppError> {
    Ok(service(&startup).await?.reorder(list, &ids).await?)
}

/// Activates or deactivates a value.
#[tauri::command]
#[specta::specta]
pub async fn ref_deactivate(
    startup: State<'_, Startup>,
    id: Id,
    active: bool,
) -> Result<RefValue, AppError> {
    Ok(service(&startup).await?.deactivate(id, active).await?)
}

/// Deletes a value that nothing references.
#[tauri::command]
#[specta::specta]
pub async fn ref_delete(startup: State<'_, Startup>, id: Id) -> Result<(), AppError> {
    Ok(service(&startup).await?.delete(id).await?)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use harvey_core::reference::{RefColor, RefCreate, RefList, RefPatch};
    use harvey_db::DataDir;

    use super::*;
    use crate::startup::boot;

    async fn state(root: &std::path::Path) -> AppState {
        let dir = DataDir::from_path(root.join("Harvey")).unwrap();
        boot(
            dir,
            root.join("Local").join("local.json"),
            std::sync::Arc::new(harvey_core::backup::FakeKeyStore::new()),
            Duration::from_millis(10),
            |_| {},
        )
        .await
        .unwrap()
    }

    #[test]
    fn main_wrapper_has_the_base_signature() {
        let functions = crate::commands::collected(&crate::commands::specta_builder());
        let find = |name: &str| {
            functions
                .iter()
                .find(|f| f.name() == name)
                .unwrap_or_else(|| panic!("{name} is not registered"))
        };
        let (base, wrapper) = (find("ref_list"), find("main__ref_list"));
        assert_eq!(base.args(), wrapper.args());
        assert_eq!(base.result(), wrapper.result());
        assert_eq!(base.asyncness(), wrapper.asyncness());
    }

    #[tokio::test]
    async fn every_command_round_trips() {
        let tmp = tempfile::tempdir().unwrap();
        let state = state(tmp.path()).await;
        let svc = service_of(&state);

        let list = svc.list(RefList::NoteType).await.unwrap();
        assert!(!list.is_empty());

        let created = svc
            .create(&RefCreate {
                list: RefList::NoteType,
                label: "Fax".into(),
                color: RefColor::Ocre,
                semantic: None,
                code: None,
            })
            .await
            .unwrap();
        let updated = svc
            .update(
                created.id,
                &RefPatch {
                    label: Some("Télécopie".into()),
                    ..RefPatch::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(updated.label, "Télécopie");

        let mut ids: Vec<_> = svc
            .list(RefList::NoteType)
            .await
            .unwrap()
            .iter()
            .map(|v| v.id)
            .collect();
        ids.reverse();
        let reordered = svc.reorder(RefList::NoteType, &ids).await.unwrap();
        assert_eq!(reordered.first().unwrap().id, created.id);

        let off = svc.deactivate(created.id, false).await.unwrap();
        assert!(!off.active);
        svc.delete(created.id).await.unwrap();
        assert!(
            svc.list(RefList::NoteType)
                .await
                .unwrap()
                .iter()
                .all(|v| v.id != created.id)
        );
    }

    #[tokio::test]
    async fn a_rule_error_reaches_app_error_with_its_key() {
        let tmp = tempfile::tempdir().unwrap();
        let state = state(tmp.path()).await;
        let err = AppError::from(
            service_of(&state)
                .create(&RefCreate {
                    list: RefList::NoteType,
                    label: String::new(),
                    color: RefColor::Ocre,
                    semantic: None,
                    code: None,
                })
                .await
                .unwrap_err(),
        );
        assert_eq!(err, AppError::validation("label", "ref.label_required"));
    }
}
