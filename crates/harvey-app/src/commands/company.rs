//! `company_*` (#55): companies and their contact points. Thin adapters over
//! `harvey_core::contacts::ContactService`: every rule lives there, and a `CoreError` reaches the UI as the same
//! `AppError`. Nothing about a company is logged here (NFR-02).
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::contacts::{
    Company, CompanyCreate, CompanyListFilter, CompanyPage, CompanyPatch, ContactService,
};
use harvey_core::{Id, UtcInstant};
use tauri::State;

use crate::error::AppError;
use crate::startup::Startup;

async fn service(startup: &Startup) -> Result<ContactService, AppError> {
    Ok(ContactService::new(startup.services().await?.ctx()))
}

/// One page of companies matching `filter`, and how many match.
#[tauri::command]
#[specta::specta]
pub async fn company_list(
    startup: State<'_, Startup>,
    filter: CompanyListFilter,
) -> Result<CompanyPage, AppError> {
    Ok(service(&startup).await?.company_list(&filter).await?)
}

/// The company `id` with its contact points, archived or not.
#[tauri::command]
#[specta::specta]
pub async fn company_get(startup: State<'_, Startup>, id: Id) -> Result<Company, AppError> {
    Ok(service(&startup).await?.company_get(id).await?)
}

/// Adds a company and its contact points.
#[tauri::command]
#[specta::specta]
pub async fn company_create(
    startup: State<'_, Startup>,
    input: CompanyCreate,
) -> Result<Company, AppError> {
    Ok(service(&startup).await?.company_create(input).await?)
}

/// Applies `patch` if `expected_updated_at` is the stored version; returns the company.
#[tauri::command]
#[specta::specta]
pub async fn company_update(
    startup: State<'_, Startup>,
    id: Id,
    patch: CompanyPatch,
    expected_updated_at: UtcInstant,
) -> Result<Company, AppError> {
    Ok(service(&startup)
        .await?
        .company_update(id, &patch, expected_updated_at)
        .await?)
}

/// Archives the company `id`.
#[tauri::command]
#[specta::specta]
pub async fn company_archive(startup: State<'_, Startup>, id: Id) -> Result<Company, AppError> {
    Ok(service(&startup).await?.company_archive(id).await?)
}

/// Restores the archived company `id`.
#[tauri::command]
#[specta::specta]
pub async fn company_restore(startup: State<'_, Startup>, id: Id) -> Result<Company, AppError> {
    Ok(service(&startup).await?.company_restore(id).await?)
}

/// Hard-deletes the company `id`, which no other data may reference.
#[tauri::command]
#[specta::specta]
pub async fn company_delete(startup: State<'_, Startup>, id: Id) -> Result<(), AppError> {
    Ok(service(&startup).await?.company_delete(id).await?)
}

#[cfg(test)]
mod tests {
    use harvey_core::CoreError;
    use serde_json::{Value, json};

    use super::*;
    use crate::commands::test_support::{Fixture, parse};
    use crate::events::EntitySource;

    async fn create(f: &Fixture, input: Value) -> Result<Company, AppError> {
        company_create(f.startup(), parse(input)).await
    }

    fn acme() -> Value {
        json!({
            "name": "Société Acme",
            "contact_points": [{ "kind": "email", "value": "contact@example.org" }],
        })
    }

    #[tokio::test]
    async fn every_command_round_trips() {
        let f = Fixture::new().await;
        let created = create(&f, acme()).await.unwrap();
        assert_eq!(created.contact_points.len(), 1);

        let page = company_list(f.startup(), parse(json!({ "query": "societe" })))
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.rows[0].id, created.id);
        assert_eq!(page.rows[0].email.as_deref(), Some("contact@example.org"));

        let updated = company_update(
            f.startup(),
            created.id,
            parse(json!({ "legal_form": "SAS" })),
            created.updated_at,
        )
        .await
        .unwrap();
        assert_eq!(updated.legal_form.as_deref(), Some("SAS"));
        assert!(company_get(f.startup(), created.id).await.unwrap() == updated);

        let archived = company_archive(f.startup(), created.id).await.unwrap();
        assert!(archived.archived_at.is_some());
        let restored = company_restore(f.startup(), created.id).await.unwrap();
        assert!(restored.archived_at.is_none());

        company_delete(f.startup(), created.id).await.unwrap();
        assert_eq!(
            company_get(f.startup(), created.id).await.err(),
            Some(AppError::from(CoreError::NotFound { entity: "company" }))
        );
    }

    #[tokio::test]
    async fn rule_errors_reach_app_error_with_their_field_and_key() {
        let f = Fixture::new().await;
        let err = create(&f, json!({ "name": "Acme", "siren": "123" }))
            .await
            .err();
        assert_eq!(
            err,
            Some(AppError::validation("siren", "company.siren_invalid"))
        );

        let created = create(&f, acme()).await.unwrap();
        let patch = || parse(json!({ "legal_form": "SAS" }));
        company_update(f.startup(), created.id, patch(), created.updated_at)
            .await
            .unwrap();
        let stale = company_update(f.startup(), created.id, patch(), created.updated_at)
            .await
            .err();
        assert_eq!(
            serde_json::to_value(stale.unwrap()).unwrap(),
            json!({ "kind": "conflict", "key": "conflict.stale" })
        );
    }

    #[tokio::test]
    async fn a_referenced_company_is_not_deleted() {
        let f = Fixture::new().await;
        let id = create(&f, acme()).await.unwrap().id;
        // A table no issue has added yet: the foreign key alone refuses the delete.
        f.reference(
            "CREATE TABLE holder (company_id TEXT NOT NULL REFERENCES company (id) ON DELETE RESTRICT) STRICT",
            "INSERT INTO holder (company_id) VALUES (?)",
            id,
        )
        .await;

        let err = company_delete(f.startup(), id).await.unwrap_err();
        assert_eq!(
            serde_json::to_value(err).unwrap(),
            json!({ "kind": "conflict", "key": "company.has_linked_data" })
        );
        assert!(company_get(f.startup(), id).await.is_ok());
    }

    #[tokio::test]
    async fn a_mutation_emits_entity_changed() {
        let f = Fixture::new().await;
        let company = create(&f, acme()).await.unwrap();
        let events = f.events_for(&["company", "contact_point"]).await;
        let ids = |entity: &str| {
            let event = events.iter().find(|e| e.entity == entity).unwrap();
            assert_eq!(event.source, EntitySource::App);
            event.ids.clone()
        };
        assert_eq!(ids("company"), [company.id.to_string()]);
        assert_eq!(
            ids("contact_point"),
            [company.contact_points[0].id.to_string()]
        );
    }
}
