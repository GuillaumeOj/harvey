//! `client_*` and `prospect_convert` (#57): prospects and clients. Thin adapters over
//! `harvey_core::contacts::ContactService`: every rule lives there, and a `CoreError` reaches the UI as the same
//! `AppError`. Nothing about a client is logged here (NFR-02).
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::contacts::{
    Client, ClientArchiveOptions, ClientArchived, ClientCreate, ClientListFilter, ClientPage,
    ClientPatch,
};
use harvey_core::{Id, UtcInstant};
use tauri::State;

use super::person::service;
use crate::error::AppError;
use crate::startup::Startup;

/// One page of clients and prospects matching `filter`, and how many match.
#[tauri::command]
#[specta::specta]
pub async fn client_list(
    startup: State<'_, Startup>,
    filter: ClientListFilter,
) -> Result<ClientPage, AppError> {
    Ok(service(&startup).await?.client_list(&filter).await?)
}

/// The client or prospect `id`, archived or not.
#[tauri::command]
#[specta::specta]
pub async fn client_get(startup: State<'_, Startup>, id: Id) -> Result<Client, AppError> {
    Ok(service(&startup).await?.client_get(id).await?)
}

/// Makes a person or a company, stored or new, a prospect or a client.
#[tauri::command]
#[specta::specta]
pub async fn client_create(
    startup: State<'_, Startup>,
    input: ClientCreate,
) -> Result<Client, AppError> {
    Ok(service(&startup).await?.client_create(input).await?)
}

/// Applies `patch` if `expected_updated_at` is the stored version; returns the record.
#[tauri::command]
#[specta::specta]
pub async fn client_update(
    startup: State<'_, Startup>,
    id: Id,
    patch: ClientPatch,
    expected_updated_at: UtcInstant,
) -> Result<Client, AppError> {
    Ok(service(&startup)
        .await?
        .client_update(id, &patch, expected_updated_at)
        .await?)
}

/// Archives the client or prospect `id`; with `archive_open_matters`, its open matters too, whose ids it returns.
#[tauri::command]
#[specta::specta]
pub async fn client_archive(
    startup: State<'_, Startup>,
    id: Id,
    archive_open_matters: bool,
) -> Result<ClientArchived, AppError> {
    let options = ClientArchiveOptions {
        archive_open_matters,
    };
    Ok(service(&startup).await?.client_archive(id, options).await?)
}

/// Restores the archived client or prospect `id` and the matters `matter_ids` of it, all or nothing.
#[tauri::command]
#[specta::specta]
pub async fn client_restore(
    startup: State<'_, Startup>,
    id: Id,
    matter_ids: Vec<Id>,
) -> Result<Client, AppError> {
    Ok(service(&startup)
        .await?
        .client_restore(id, &matter_ids)
        .await?)
}

/// Hard-deletes the client or prospect `id`, which no other data may reference. Its person or company stays.
#[tauri::command]
#[specta::specta]
pub async fn client_delete(startup: State<'_, Startup>, id: Id) -> Result<(), AppError> {
    Ok(service(&startup).await?.client_delete(id).await?)
}

/// Turns the prospect `id` into a client, with the `converted` status `prospect_status_id` (the default one when null),
/// if `expected_updated_at`, when given, is the stored version.
#[tauri::command]
#[specta::specta]
pub async fn prospect_convert(
    startup: State<'_, Startup>,
    id: Id,
    prospect_status_id: Option<Id>,
    expected_updated_at: Option<UtcInstant>,
) -> Result<Client, AppError> {
    Ok(service(&startup)
        .await?
        .prospect_convert(id, prospect_status_id, expected_updated_at)
        .await?)
}

#[cfg(test)]
mod tests {
    use harvey_core::CoreError;
    use harvey_core::contacts::ClientStage;
    use serde_json::{Value, json};

    use super::*;
    use crate::commands::company::company_create;
    use crate::commands::matter::{MatterGetOptions, matter_create, matter_get};
    use crate::commands::test_support::{Fixture, json_of};
    use crate::events::EntitySource;
    use crate::test_support::parse;

    /// The id of a new French company without a SIREN.
    async fn company(f: &Fixture) -> Id {
        company_create(f.startup(), parse(json!({ "name": "Société Acme" })))
            .await
            .unwrap()
            .id
    }

    /// A new prospect on that company.
    async fn prospect(f: &Fixture) -> Client {
        let input = json!({ "company_id": company(f).await, "stage": "prospect" });
        client_create(f.startup(), parse(input)).await.unwrap()
    }

    fn billing() -> Value {
        json!({ "billing_siren": "732829320", "billing_vat_number": "FR44732829320" })
    }

    #[tokio::test]
    async fn every_command_round_trips() {
        let f = Fixture::new().await;
        let created = prospect(&f).await;

        let page = client_list(f.startup(), parse(json!({ "query": "societe" })))
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.rows[0].id, created.id);

        let updated = client_update(
            f.startup(),
            created.id,
            parse(billing()),
            created.updated_at,
        )
        .await
        .unwrap();
        assert_eq!(updated.billing.siren.as_deref(), Some("732829320"));
        assert!(client_get(f.startup(), created.id).await.unwrap() == updated);

        let converted = prospect_convert(f.startup(), created.id, None, None)
            .await
            .unwrap();
        assert_eq!(converted.stage, ClientStage::Client);

        let archived = client_archive(f.startup(), created.id, false)
            .await
            .unwrap();
        assert!(archived.client.archived_at.is_some());
        assert!(archived.matter_ids.is_empty());
        let restored = client_restore(f.startup(), created.id, Vec::new())
            .await
            .unwrap();
        assert!(restored.archived_at.is_none());

        client_delete(f.startup(), created.id).await.unwrap();
        assert_eq!(
            client_get(f.startup(), created.id).await.err(),
            Some(AppError::from(CoreError::NotFound { entity: "client" }))
        );
    }

    #[tokio::test]
    async fn rule_errors_reach_app_error_with_their_field_and_key() {
        let f = Fixture::new().await;
        let created = prospect(&f).await;

        assert_eq!(
            prospect_convert(f.startup(), created.id, None, None)
                .await
                .err(),
            Some(AppError::validation(
                "billing_siren",
                "client.professional_requires_siren"
            ))
        );

        let update = || {
            client_update(
                f.startup(),
                created.id,
                parse(billing()),
                created.updated_at,
            )
        };
        update().await.unwrap();
        assert_eq!(
            json_of(update().await.err()),
            json!({ "kind": "conflict", "key": "conflict.stale" })
        );

        prospect_convert(f.startup(), created.id, None, None)
            .await
            .unwrap();
        assert_eq!(
            json_of(
                prospect_convert(f.startup(), created.id, None, None)
                    .await
                    .err()
            ),
            json!({ "kind": "conflict", "key": "client.already_converted" })
        );
    }

    #[tokio::test]
    async fn a_referenced_client_is_not_deleted() {
        let f = Fixture::new().await;
        let id = prospect(&f).await.id;
        // A table no issue has added yet: the foreign key alone refuses the delete.
        f.reference(
            "CREATE TABLE holder (client_id TEXT NOT NULL REFERENCES client (id) ON DELETE RESTRICT) STRICT",
            "INSERT INTO holder (client_id) VALUES (?)",
            id,
        )
        .await;

        assert_eq!(
            json_of(client_delete(f.startup(), id).await.err()),
            json!({ "kind": "conflict", "key": "client.has_linked_data" })
        );
        assert!(client_get(f.startup(), id).await.is_ok());
    }

    #[tokio::test]
    async fn a_mutation_emits_entity_changed() {
        let f = Fixture::new().await;
        let client = prospect(&f).await;
        let events = f.events_for(&["client"]).await;
        let event = events.iter().find(|e| e.entity == "client").unwrap();
        assert_eq!(event.source, EntitySource::App);
        assert_eq!(event.ids, [client.id.to_string()]);
    }

    #[tokio::test]
    async fn an_archive_takes_the_open_matters_when_asked() {
        let f = Fixture::new().await;
        let client_id = prospect(&f).await.id;
        let input = json!({ "client_id": client_id, "title": "Divorce" });
        let matter = matter_create(f.startup(), parse(input)).await.unwrap();
        f.events_for(&["matter"]).await;
        let archived_matter = async || {
            let options = MatterGetOptions {
                record_recent: false,
            };
            matter_get(f.startup(), matter.id, options)
                .await
                .unwrap()
                .archived_at
        };

        let plain = client_archive(f.startup(), client_id, false).await.unwrap();
        assert!(plain.matter_ids.is_empty());
        assert!(archived_matter().await.is_none());

        let seen = f.events_for(&["client"]).await.len();
        let archived = client_archive(f.startup(), client_id, true).await.unwrap();
        assert_eq!(archived.matter_ids, [matter.id]);
        assert!(archived_matter().await.is_some());
        let events = f.events_after(seen, &["matter"]).await;
        let event = events.iter().find(|e| e.entity == "matter").unwrap();
        assert_eq!(event.ids, [matter.id.to_string()]);

        let unknown = client_restore(f.startup(), client_id, vec![matter.id, Id::new()]).await;
        assert_eq!(
            unknown.err(),
            Some(AppError::from(CoreError::NotFound { entity: "matter" }))
        );
        assert!(archived_matter().await.is_some());
        let seen = f.events_for(&["matter"]).await.len();
        let restored = client_restore(f.startup(), client_id, archived.matter_ids)
            .await
            .unwrap();
        assert!(restored.archived_at.is_none());
        assert!(archived_matter().await.is_none());
        let events = f.events_after(seen, &["client", "matter"]).await;
        let ids = |entity: &str| &events.iter().find(|e| e.entity == entity).unwrap().ids;
        assert_eq!(*ids("client"), [client_id.to_string()]);
        assert_eq!(*ids("matter"), [matter.id.to_string()]);
    }

    #[tokio::test]
    async fn a_new_contact_and_its_record_emit_their_events() {
        let f = Fixture::new().await;
        let input = json!({
            "new_company": {
                "name": "Société Acme", "siren": "732829320", "vat_number": "FR44732829320",
                "contact_points": [{ "kind": "email", "value": "contact@acme.fr" }],
            },
            "stage": "client",
        });
        let client = client_create(f.startup(), parse(input)).await.unwrap();
        let events = f.events_for(&["company", "contact_point", "client"]).await;
        let ids = |entity: &str| &events.iter().find(|e| e.entity == entity).unwrap().ids;
        assert_eq!(*ids("company"), [client.contact.id.to_string()]);
        assert_eq!(
            *ids("contact_point"),
            [client.contact_points[0].id.to_string()]
        );
        assert_eq!(*ids("client"), [client.id.to_string()]);

        let refused = json!({ "new_person": { "last_name": "" }, "stage": "prospect" });
        assert_eq!(
            json_of(client_create(f.startup(), parse(refused)).await.err()),
            json!({
                "kind": "validation", "field": "new_person.last_name", "key": "person.last_name_required",
            })
        );
    }

    #[tokio::test]
    async fn a_conversion_takes_a_status() {
        let f = Fixture::new().await;
        let input = json!({ "new_person": { "last_name": "Dupont" }, "stage": "prospect" });
        let created = client_create(f.startup(), parse(input)).await.unwrap();
        let open = created.prospect_status.unwrap().id;
        assert_eq!(
            json_of(
                prospect_convert(f.startup(), created.id, Some(open), None)
                    .await
                    .err()
            ),
            json!({
                "kind": "validation", "field": "prospect_status_id", "key": "prospect.status_not_converted",
            })
        );
    }
}
