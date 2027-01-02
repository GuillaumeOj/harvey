//! `note_*` (#77): the notes of clients and matters. Thin adapters over `harvey_core::notes::NoteService`: every rule
//! lives there, and a `CoreError` reaches the UI as the same `AppError`. Nothing about a note is logged here (NFR-02).
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::notes::{Note, NoteCreate, NoteListFilter, NotePage, NotePatch, NoteService};
use harvey_core::{Id, UtcInstant};
use tauri::State;

use crate::error::AppError;
use crate::startup::Startup;

async fn service(startup: &Startup) -> Result<NoteService, AppError> {
    Ok(NoteService::new(startup.services().await?.ctx().await?))
}

/// One page of the notes matching `filter`, the latest first.
#[tauri::command]
#[specta::specta]
pub async fn note_list(
    startup: State<'_, Startup>,
    filter: NoteListFilter,
) -> Result<NotePage, AppError> {
    Ok(service(&startup).await?.list(&filter).await?)
}

/// The note `id`, with its body.
#[tauri::command]
#[specta::specta]
pub async fn note_get(startup: State<'_, Startup>, id: Id) -> Result<Note, AppError> {
    Ok(service(&startup).await?.get(id).await?)
}

/// Adds a note to a client, a matter or both.
#[tauri::command]
#[specta::specta]
pub async fn note_create(startup: State<'_, Startup>, input: NoteCreate) -> Result<Note, AppError> {
    Ok(service(&startup).await?.create(input).await?)
}

/// Applies `patch` if `expected_updated_at` is the stored version; returns the note.
#[tauri::command]
#[specta::specta]
pub async fn note_update(
    startup: State<'_, Startup>,
    id: Id,
    patch: NotePatch,
    expected_updated_at: UtcInstant,
) -> Result<Note, AppError> {
    Ok(service(&startup)
        .await?
        .update(id, &patch, expected_updated_at)
        .await?)
}

/// Deletes the note `id` for good.
#[tauri::command]
#[specta::specta]
pub async fn note_delete(startup: State<'_, Startup>, id: Id) -> Result<(), AppError> {
    Ok(service(&startup).await?.delete(id).await?)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::commands::client::{client_create, client_list};
    use crate::commands::test_support::{Fixture, json_of};
    use crate::events::EntitySource;
    use crate::test_support::parse;

    /// The id of a new client.
    async fn client(f: &Fixture) -> Id {
        let input = json!({ "new_person": { "last_name": "Dupont" }, "stage": "client" });
        client_create(f.startup(), parse(input)).await.unwrap().id
    }

    #[tokio::test]
    async fn every_command_round_trips() {
        let f = Fixture::new().await;
        let client_id = client(&f).await;
        let input = json!({ "client_id": client_id, "title": "Appel", "duration_s": 600 });
        let created = note_create(f.startup(), parse(input)).await.unwrap();
        let sent = serde_json::to_value(&created).unwrap();
        assert_eq!(sent["type"]["code"], json!(null));
        assert_eq!(sent["client"]["display_name"], "Dupont");
        assert_eq!(
            (&sent["matter"], &sent["duration_s"]),
            (&json!(null), &json!(600))
        );

        let filter = json!({ "client_id": client_id });
        let page = note_list(f.startup(), parse(filter)).await.unwrap();
        assert_eq!(page.rows.len(), 1);
        assert_eq!((page.rows[0].id, page.next_cursor), (created.id, None));
        let clients = client_list(f.startup(), parse(json!({}))).await.unwrap();
        assert!(clients.rows[0].last_activity.is_some());

        let updated = note_update(
            f.startup(),
            created.id,
            parse(json!({ "title": "Rappel" })),
            created.updated_at,
        )
        .await
        .unwrap();
        assert_eq!(updated.title, "Rappel");
        assert!(note_get(f.startup(), created.id).await.unwrap() == updated);

        note_delete(f.startup(), created.id).await.unwrap();
        assert_eq!(
            json_of(note_get(f.startup(), created.id).await.err()),
            json!({ "kind": "not_found" })
        );
    }

    #[tokio::test]
    async fn rule_errors_reach_app_error_with_their_field_and_key() {
        let f = Fixture::new().await;
        let client_id = client(&f).await;
        assert_eq!(
            note_create(f.startup(), parse(json!({}))).await.err(),
            Some(AppError::validation("client_id", "note.owner_required"))
        );
        assert_eq!(
            note_list(f.startup(), parse(json!({ "limit": 0 })))
                .await
                .err(),
            Some(AppError::validation("limit", "note.limit_invalid"))
        );
        let input = json!({ "client_id": client_id });
        let note = note_create(f.startup(), parse(input)).await.unwrap();
        let update = || {
            let patch = parse(json!({ "title": "Appel" }));
            note_update(f.startup(), note.id, patch, note.updated_at)
        };
        update().await.unwrap();
        assert_eq!(
            json_of(update().await.err()),
            json!({ "kind": "conflict", "key": "conflict.stale" })
        );
    }

    #[tokio::test]
    async fn every_mutation_emits_entity_changed_for_the_note_only() {
        let f = Fixture::new().await;
        let client_id = client(&f).await;
        let mut seen = f.events_for(&["person", "client"]).await.len();
        let input = json!({ "client_id": client_id });
        let note = note_create(f.startup(), parse(input)).await.unwrap();
        let mut check = async || {
            let events = f.events_after(seen, &["note"]).await;
            seen += events.len();
            for event in events {
                assert_eq!(event.entity, "note");
                assert_eq!(event.source, EntitySource::App);
                assert_eq!(event.ids, [note.id.to_string()]);
            }
        };
        check().await;
        let patch = parse(json!({ "title": "Appel" }));
        note_update(f.startup(), note.id, patch, note.updated_at)
            .await
            .unwrap();
        check().await;
        note_delete(f.startup(), note.id).await.unwrap();
        check().await;
    }
}
