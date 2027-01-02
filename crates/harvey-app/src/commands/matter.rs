//! `matter_*` (#70): matters (dossiers). Thin adapters over `harvey_core::matters::MatterService`: every rule lives
//! there, and a `CoreError` reaches the UI as the same `AppError`. Nothing about a matter is logged here (NFR-02).
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::matters::{
    Matter, MatterCreate, MatterDuplicate, MatterListFilter, MatterPage, MatterPatch, MatterService,
};
use harvey_core::numbering::NumberingPreview;
use harvey_core::{Id, UtcInstant};
use tauri::State;

use crate::error::AppError;
use crate::startup::Startup;

pub(super) async fn service(startup: &Startup) -> Result<MatterService, AppError> {
    Ok(MatterService::new(startup.services().await?.ctx().await?))
}

/// One page of matters matching `filter`, and how many match.
#[tauri::command]
#[specta::specta]
pub async fn matter_list(
    startup: State<'_, Startup>,
    filter: MatterListFilter,
) -> Result<MatterPage, AppError> {
    Ok(service(&startup).await?.list(&filter).await?)
}

/// The matter `id`, archived or not.
#[tauri::command]
#[specta::specta]
pub async fn matter_get(startup: State<'_, Startup>, id: Id) -> Result<Matter, AppError> {
    Ok(service(&startup).await?.get(id).await?)
}

/// Adds a matter, with the next reference unless one is given.
#[tauri::command]
#[specta::specta]
pub async fn matter_create(
    startup: State<'_, Startup>,
    input: MatterCreate,
) -> Result<Matter, AppError> {
    Ok(service(&startup).await?.create(input).await?)
}

/// Applies `patch` if `expected_updated_at` is the stored version; returns the matter.
#[tauri::command]
#[specta::specta]
pub async fn matter_update(
    startup: State<'_, Startup>,
    id: Id,
    patch: MatterPatch,
    expected_updated_at: UtcInstant,
) -> Result<Matter, AppError> {
    Ok(service(&startup)
        .await?
        .update(id, &patch, expected_updated_at)
        .await?)
}

/// Archives the matter `id`.
#[tauri::command]
#[specta::specta]
pub async fn matter_archive(startup: State<'_, Startup>, id: Id) -> Result<Matter, AppError> {
    Ok(service(&startup).await?.archive(id).await?)
}

/// Restores the archived matter `id`.
#[tauri::command]
#[specta::specta]
pub async fn matter_restore(startup: State<'_, Startup>, id: Id) -> Result<Matter, AppError> {
    Ok(service(&startup).await?.restore(id).await?)
}

/// A new matter with the set-up of the matter `id`, and its parties if asked.
#[tauri::command]
#[specta::specta]
pub async fn matter_duplicate(
    startup: State<'_, Startup>,
    id: Id,
    input: MatterDuplicate,
) -> Result<Matter, AppError> {
    Ok(service(&startup).await?.duplicate(id, input).await?)
}

/// The reference a matter created now for this client and this practice area would get, or what it lacks. It only reads.
#[tauri::command]
#[specta::specta]
pub async fn matter_reference_preview(
    startup: State<'_, Startup>,
    client_id: Option<Id>,
    practice_area_id: Option<Id>,
) -> Result<NumberingPreview, AppError> {
    Ok(service(&startup)
        .await?
        .reference_preview(client_id, practice_area_id)
        .await?)
}

#[cfg(test)]
mod tests {
    use harvey_core::CoreError;
    use serde_json::json;

    use super::*;
    use crate::commands::client::{client_archive, client_create};
    use crate::commands::matter_party::{matter_party_add, matter_party_list};
    use crate::commands::reference::ref_list;
    use crate::commands::test_support::{Fixture, json_of};
    use crate::events::EntitySource;
    use crate::test_support::parse;

    /// The id of a new client.
    async fn client(f: &Fixture) -> Id {
        let input = json!({ "new_person": { "last_name": "Dupont" }, "stage": "client" });
        client_create(f.startup(), parse(input)).await.unwrap().id
    }

    async fn create(f: &Fixture, client_id: Id, title: &str) -> Result<Matter, AppError> {
        let input = json!({ "client_id": client_id, "title": title });
        matter_create(f.startup(), parse(input)).await
    }

    #[tokio::test]
    async fn every_command_round_trips() {
        let f = Fixture::new().await;
        let client_id = client(&f).await;
        let preview = matter_reference_preview(f.startup(), Some(client_id), None)
            .await
            .unwrap();
        let created = create(&f, client_id, "Divorce").await.unwrap();
        assert_eq!(
            preview.reference.as_deref(),
            Some(created.reference.as_str())
        );

        let page = matter_list(f.startup(), parse(json!({ "query": "divorce" })))
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.rows[0].id, created.id);

        let updated = matter_update(
            f.startup(),
            created.id,
            parse(json!({ "title": "Succession" })),
            created.updated_at,
        )
        .await
        .unwrap();
        assert_eq!(updated.title, "Succession");
        assert!(matter_get(f.startup(), created.id).await.unwrap() == updated);

        let archived = matter_archive(f.startup(), created.id).await.unwrap();
        assert!(archived.archived_at.is_some());
        let restored = matter_restore(f.startup(), created.id).await.unwrap();
        assert!(restored.archived_at.is_none());
    }

    #[tokio::test]
    async fn rule_errors_reach_app_error_with_their_field_and_key() {
        let f = Fixture::new().await;
        let client_id = client(&f).await;
        assert_eq!(
            create(&f, client_id, " ").await.err(),
            Some(AppError::validation("title", "matter.title_required"))
        );

        let first = create(&f, client_id, "Divorce").await.unwrap();
        let taken =
            json!({ "client_id": client_id, "title": "Bail", "reference": first.reference });
        assert_eq!(
            json_of(matter_create(f.startup(), parse(taken)).await.err()),
            json!({ "kind": "conflict", "key": "matter.reference_taken" })
        );

        let update = || {
            matter_update(
                f.startup(),
                first.id,
                parse(json!({ "title": "Succession" })),
                first.updated_at,
            )
        };
        update().await.unwrap();
        assert_eq!(
            json_of(update().await.err()),
            json!({ "kind": "conflict", "key": "conflict.stale" })
        );

        assert_eq!(
            matter_get(f.startup(), Id::new()).await.err(),
            Some(AppError::from(CoreError::NotFound { entity: "matter" }))
        );

        client_archive(f.startup(), client_id, false).await.unwrap();
        assert_eq!(
            create(&f, client_id, "Bail").await.err(),
            Some(AppError::validation("client_id", "matter.client_archived"))
        );
    }

    #[tokio::test]
    async fn a_duplicate_copies_the_matter_and_its_parties() {
        let f = Fixture::new().await;
        let client_id = client(&f).await;
        let source = create(&f, client_id, "Divorce").await.unwrap();
        let roles = ref_list(f.startup(), parse(json!("party_role"))).await;
        let party = json!({ "free_name": "Inconnu", "role_id": roles.unwrap()[0].id });
        matter_party_add(f.startup(), source.id, parse(party))
            .await
            .unwrap();
        let before = f.events_for(&["matter", "matter_party"]).await.len();

        let input = json!({ "title": "Copie", "client_id": client_id, "copy_parties": true });
        let copy = matter_duplicate(f.startup(), source.id, parse(input.clone()))
            .await
            .unwrap();
        assert_eq!(copy.title, "Copie");
        assert_ne!(copy.reference, source.reference);
        let parties = matter_party_list(f.startup(), copy.id).await.unwrap();
        assert_eq!(parties.len(), 1);

        let events = f.events_after(before, &["matter", "matter_party"]).await;
        let ids = |entity: &str| {
            events
                .iter()
                .filter(|e| e.entity == entity)
                .flat_map(|e| e.ids.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(ids("matter"), [copy.id.to_string()]);
        assert_eq!(ids("matter_party"), [parties[0].id.to_string()]);

        assert_eq!(
            matter_duplicate(f.startup(), Id::new(), parse(input))
                .await
                .err(),
            Some(AppError::from(CoreError::NotFound { entity: "matter" }))
        );
        let blank = json!({ "title": " ", "client_id": client_id, "copy_parties": false });
        assert_eq!(
            matter_duplicate(f.startup(), source.id, parse(blank))
                .await
                .err(),
            Some(AppError::validation("title", "matter.title_required"))
        );
    }

    #[tokio::test]
    async fn a_mutation_emits_entity_changed() {
        let f = Fixture::new().await;
        let client_id = client(&f).await;
        let matter = create(&f, client_id, "Divorce").await.unwrap();
        let events = f.events_for(&["matter"]).await;
        let event = events.iter().find(|e| e.entity == "matter").unwrap();
        assert_eq!(event.source, EntitySource::App);
        assert_eq!(event.ids, [matter.id.to_string()]);
    }
}
