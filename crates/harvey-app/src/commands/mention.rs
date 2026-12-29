//! `mention_resolve` (#51): the current state of the mentions a document shows. A thin adapter over the app's
//! [`MentionRegistry`](harvey_core::richtext::MentionRegistry): it never writes and never logs.

use harvey_core::richtext::{MentionResolver, MentionTarget, Resolution};
use tauri::State;

use crate::error::AppError;
use crate::startup::{AppState, Startup};

async fn resolve(state: &AppState, targets: &[MentionTarget]) -> Result<Vec<Resolution>, AppError> {
    Ok(state.mentions().resolve(&state.ctx(), targets).await?)
}

/// The current label of each target, aligned with `targets`: `present`, `deleted` (its source no longer finds
/// it) or `unknown` (no source for that entity type yet). At most 1 000 targets.
#[tauri::command]
#[specta::specta]
pub async fn mention_resolve(
    startup: State<'_, Startup>,
    targets: Vec<MentionTarget>,
) -> Result<Vec<Resolution>, AppError> {
    resolve(startup.services().await?, &targets).await
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use harvey_core::Id;
    use harvey_core::contacts::ContactService;
    use harvey_core::richtext::{MAX_RESOLVE_TARGETS, MentionEntity};
    use harvey_db::DataDir;
    use serde_json::json;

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

    fn target() -> MentionTarget {
        MentionTarget {
            entity: MentionEntity::Matter,
            id: Id::new(),
        }
    }

    fn person(id: Id) -> MentionTarget {
        MentionTarget {
            entity: MentionEntity::Person,
            id,
        }
    }

    #[tokio::test]
    async fn an_entity_without_a_source_is_unknown() {
        let tmp = tempfile::tempdir().unwrap();
        let state = state(tmp.path()).await;
        let got = resolve(&state, &[target(), target()]).await.unwrap();
        assert_eq!(got, vec![Resolution::Unknown, Resolution::Unknown]);
        assert!(resolve(&state, &[]).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn persons_resolve_to_their_current_name() {
        let tmp = tempfile::tempdir().unwrap();
        let state = state(tmp.path()).await;
        let contacts = ContactService::new(state.ctx());
        let create = async |input: serde_json::Value| {
            let input = serde_json::from_value(input).unwrap();
            contacts.person_create(input).await.unwrap().id
        };
        let live = create(json!({ "first_name": "Élodie", "last_name": "Dupont" })).await;
        let archived = create(json!({ "last_name": "Martin" })).await;
        contacts.person_archive(archived).await.unwrap();
        let deleted = create(json!({ "last_name": "Durand" })).await;
        contacts.person_delete(deleted).await.unwrap();

        let got = resolve(&state, &[person(live), person(archived), person(deleted)])
            .await
            .unwrap();
        let present = |label: &str, archived| Resolution::Present {
            label: label.into(),
            archived,
        };
        assert!(
            got == [
                present("Élodie Dupont", false),
                present("Martin", true),
                Resolution::Deleted
            ]
        );
    }

    #[tokio::test]
    async fn a_company_is_present_then_deleted() {
        let tmp = tempfile::tempdir().unwrap();
        let state = state(tmp.path()).await;
        let contacts = ContactService::new(state.ctx());
        let input = serde_json::from_value(json!({ "name": "Acme" })).unwrap();
        let id = contacts.company_create(input).await.unwrap().id;
        let company = MentionTarget {
            entity: MentionEntity::Company,
            id,
        };
        let present = |archived| Resolution::Present {
            label: "Acme".into(),
            archived,
        };

        let got = resolve(&state, std::slice::from_ref(&company))
            .await
            .unwrap();
        assert!(got == [present(false)]);
        contacts.company_archive(id).await.unwrap();
        let got = resolve(&state, std::slice::from_ref(&company))
            .await
            .unwrap();
        assert!(got == [present(true)]);
        contacts.company_delete(id).await.unwrap();
        let got = resolve(&state, &[company]).await.unwrap();
        assert!(got == [Resolution::Deleted]);
    }

    #[tokio::test]
    async fn too_many_targets_reach_app_error_with_their_key() {
        let tmp = tempfile::tempdir().unwrap();
        let state = state(tmp.path()).await;
        let err = resolve(&state, &vec![target(); MAX_RESOLVE_TARGETS + 1])
            .await
            .unwrap_err();
        assert_eq!(
            err,
            AppError::validation("targets", "mention.too_many_targets")
        );
    }
}
