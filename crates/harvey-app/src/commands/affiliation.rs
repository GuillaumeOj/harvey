//! `affiliation_*` (#56): the links between persons and companies. Thin adapters over
//! `harvey_core::contacts::ContactService`: every rule lives there, and a `CoreError` reaches the UI as the same
//! `AppError`. `person_get` and `company_get` read the links. Nothing about them is logged here (NFR-02).
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::contacts::{Affiliation, AffiliationCreate, AffiliationPatch};
use harvey_core::{Id, UtcInstant};
use tauri::State;

use super::person::service;
use crate::error::AppError;
use crate::startup::Startup;

/// Links a person to a company.
#[tauri::command]
#[specta::specta]
pub async fn affiliation_create(
    startup: State<'_, Startup>,
    input: AffiliationCreate,
) -> Result<Affiliation, AppError> {
    Ok(service(&startup).await?.affiliation_create(input).await?)
}

/// Applies `patch` if `expected_updated_at` is the stored version; returns the affiliation.
#[tauri::command]
#[specta::specta]
pub async fn affiliation_update(
    startup: State<'_, Startup>,
    id: Id,
    patch: AffiliationPatch,
    expected_updated_at: UtcInstant,
) -> Result<Affiliation, AppError> {
    Ok(service(&startup)
        .await?
        .affiliation_update(id, &patch, expected_updated_at)
        .await?)
}

/// Removes the affiliation `id`.
#[tauri::command]
#[specta::specta]
pub async fn affiliation_delete(startup: State<'_, Startup>, id: Id) -> Result<(), AppError> {
    Ok(service(&startup).await?.affiliation_delete(id).await?)
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::commands::company::{company_create, company_get};
    use crate::commands::person::{person_create, person_delete, person_get};
    use crate::commands::reference::{ref_deactivate, ref_list};
    use crate::commands::test_support::Fixture;
    use crate::events::EntitySource;
    use crate::test_support::parse;

    /// A person, a company and the first two affiliation roles.
    struct Parties {
        person: Id,
        company: Id,
        roles: [Id; 2],
    }

    impl Parties {
        async fn new(f: &Fixture) -> Self {
            let person = person_create(f.startup(), parse(json!({ "last_name": "Durand" })))
                .await
                .unwrap()
                .id;
            let company = company_create(f.startup(), parse(json!({ "name": "Acme" })))
                .await
                .unwrap()
                .id;
            let roles = ref_list(f.startup(), parse(json!("affiliation_role")))
                .await
                .unwrap();
            Self {
                person,
                company,
                roles: [roles[0].id, roles[1].id],
            }
        }

        /// The input of a link with the first role, plus `extra`.
        fn input(&self, extra: &Value) -> AffiliationCreate {
            let mut input = json!({
                "person_id": self.person,
                "company_id": self.company,
                "role_id": self.roles[0],
            });
            let fields = input.as_object_mut().unwrap();
            fields.extend(extra.as_object().unwrap().clone());
            parse(input)
        }
    }

    fn wire(err: AppError) -> Value {
        serde_json::to_value(err).unwrap()
    }

    #[tokio::test]
    async fn every_command_round_trips_and_both_sides_see_the_link() {
        let f = Fixture::new().await;
        let p = Parties::new(&f).await;
        let created = affiliation_create(f.startup(), p.input(&json!({})))
            .await
            .unwrap();
        assert!(created.active);
        let person = person_get(f.startup(), p.person).await.unwrap();
        assert!(person.affiliations == [created.clone()]);
        let company = company_get(f.startup(), p.company).await.unwrap();
        assert!(company.affiliations == [created.clone()]);

        let updated = affiliation_update(
            f.startup(),
            created.id,
            parse(json!({ "start_date": "2020-01-01", "end_date": "2020-12-31" })),
            created.updated_at,
        )
        .await
        .unwrap();
        assert!(!updated.active);
        let company = company_get(f.startup(), p.company).await.unwrap();
        assert!(company.affiliations == [updated]);

        affiliation_delete(f.startup(), created.id).await.unwrap();
        let person = person_get(f.startup(), p.person).await.unwrap();
        assert!(person.affiliations.is_empty());
        let company = company_get(f.startup(), p.company).await.unwrap();
        assert!(company.affiliations.is_empty());
    }

    #[tokio::test]
    async fn rule_errors_reach_app_error_with_their_field_and_key() {
        let f = Fixture::new().await;
        let p = Parties::new(&f).await;
        let backwards = json!({ "start_date": "2024-02-01", "end_date": "2024-01-31" });
        let err = affiliation_create(f.startup(), p.input(&backwards))
            .await
            .err();
        assert_eq!(
            err,
            Some(AppError::validation(
                "end_date",
                "affiliation.end_before_start"
            ))
        );

        let created = affiliation_create(f.startup(), p.input(&json!({})))
            .await
            .unwrap();
        ref_deactivate(f.startup(), p.roles[1], false)
            .await
            .unwrap();
        let err = affiliation_update(
            f.startup(),
            created.id,
            parse(json!({ "role_id": p.roles[1] })),
            created.updated_at,
        )
        .await
        .err();
        assert_eq!(err, Some(AppError::validation("role_id", "ref.inactive")));

        let patch = || parse(json!({ "start_date": "2024-01-01" }));
        affiliation_update(f.startup(), created.id, patch(), created.updated_at)
            .await
            .unwrap();
        let stale = affiliation_update(f.startup(), created.id, patch(), created.updated_at)
            .await
            .unwrap_err();
        assert_eq!(
            wire(stale),
            json!({ "kind": "conflict", "key": "conflict.stale" })
        );
    }

    #[tokio::test]
    async fn a_linked_person_is_not_deleted() {
        let f = Fixture::new().await;
        let p = Parties::new(&f).await;
        affiliation_create(f.startup(), p.input(&json!({})))
            .await
            .unwrap();

        let err = person_delete(f.startup(), p.person).await.unwrap_err();
        assert_eq!(
            wire(err),
            json!({ "kind": "conflict", "key": "person.has_linked_data" })
        );
        assert!(person_get(f.startup(), p.person).await.is_ok());
    }

    #[tokio::test]
    async fn a_mutation_emits_entity_changed_for_the_links_alone() {
        let f = Fixture::new().await;
        let p = Parties::new(&f).await;
        let primary = json!({ "is_primary_contact": true });
        let first = affiliation_create(f.startup(), p.input(&primary))
            .await
            .unwrap();
        // The events of the two records and of the first link: what follows is the second link's alone.
        let before = f.events_for(&["person", "company", "person_company"]).await;
        let second = affiliation_create(
            f.startup(),
            p.input(&json!({ "role_id": p.roles[1], "is_primary_contact": true })),
        )
        .await
        .unwrap();

        let events = f.events_after(before.len(), &["person_company"]).await;
        assert!(events.iter().all(|e| e.entity == "person_company"));
        assert!(events.iter().all(|e| e.source == EntitySource::App));
        let mut ids: Vec<String> = events.iter().flat_map(|e| e.ids.clone()).collect();
        ids.sort();
        let mut written = [first.id.to_string(), second.id.to_string()];
        written.sort();
        assert_eq!(ids, written);
    }
}
