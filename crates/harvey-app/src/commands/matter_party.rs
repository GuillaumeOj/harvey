//! `matter_party_*` (#71): the parties of a matter. Thin adapters over `harvey_core::matters::MatterService`: every rule
//! lives there, and a `CoreError` reaches the UI as the same `AppError`. `person_get` and `company_get` read the roles of
//! a contact in matters. Nothing about a party is logged here (NFR-02).
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::matters::{MatterParty, MatterPartyCreate, MatterPartyPatch};
use harvey_core::{Id, UtcInstant};
use tauri::State;

use super::matter::service;
use crate::error::AppError;
use crate::startup::Startup;

/// The parties of the matter `matter_id`, archived or not, by position.
#[tauri::command]
#[specta::specta]
pub async fn matter_party_list(
    startup: State<'_, Startup>,
    matter_id: Id,
) -> Result<Vec<MatterParty>, AppError> {
    Ok(service(&startup).await?.party_list(matter_id).await?)
}

/// Adds a party to the matter `matter_id`, after the others.
#[tauri::command]
#[specta::specta]
pub async fn matter_party_add(
    startup: State<'_, Startup>,
    matter_id: Id,
    input: MatterPartyCreate,
) -> Result<MatterParty, AppError> {
    Ok(service(&startup).await?.party_add(matter_id, input).await?)
}

/// Applies `patch` if `expected_updated_at` is the stored version; returns the party.
#[tauri::command]
#[specta::specta]
pub async fn matter_party_update(
    startup: State<'_, Startup>,
    id: Id,
    patch: MatterPartyPatch,
    expected_updated_at: UtcInstant,
) -> Result<MatterParty, AppError> {
    Ok(service(&startup)
        .await?
        .party_update(id, &patch, expected_updated_at)
        .await?)
}

/// Removes the party `id`.
#[tauri::command]
#[specta::specta]
pub async fn matter_party_remove(startup: State<'_, Startup>, id: Id) -> Result<(), AppError> {
    Ok(service(&startup).await?.party_remove(id).await?)
}

#[cfg(test)]
mod tests {
    use harvey_core::CoreError;
    use serde_json::{Value, json};

    use super::*;
    use crate::commands::client::client_create;
    use crate::commands::company::{company_create, company_delete, company_get};
    use crate::commands::matter::matter_create;
    use crate::commands::person::{person_create, person_delete, person_get};
    use crate::commands::reference::{ref_delete, ref_list};
    use crate::commands::test_support::{Fixture, json_of};
    use crate::events::EntitySource;
    use crate::test_support::parse;

    /// A matter, a person, a company and a party role that is not the default of the list, which
    /// cannot be deleted.
    struct Case {
        matter: Id,
        person: Id,
        company: Id,
        role: Id,
    }

    impl Case {
        async fn new(f: &Fixture) -> Self {
            let client = json!({ "new_person": { "last_name": "Dupont" }, "stage": "client" });
            let client = client_create(f.startup(), parse(client)).await.unwrap().id;
            let matter = json!({ "client_id": client, "title": "Divorce" });
            let person = json!({ "first_name": "Jeanne", "last_name": "Durand" });
            let company = json!({ "name": "Acme" });
            let roles = ref_list(f.startup(), parse(json!("party_role"))).await;
            Self {
                matter: matter_create(f.startup(), parse(matter)).await.unwrap().id,
                person: person_create(f.startup(), parse(person)).await.unwrap().id,
                company: company_create(f.startup(), parse(company))
                    .await
                    .unwrap()
                    .id,
                role: roles.unwrap().iter().find(|r| !r.is_default).unwrap().id,
            }
        }

        async fn add(&self, f: &Fixture, owner: Value) -> Result<MatterParty, AppError> {
            let mut input = owner;
            input["role_id"] = json!(self.role);
            matter_party_add(f.startup(), self.matter, parse(input)).await
        }
    }

    #[tokio::test]
    async fn every_command_round_trips_and_the_contacts_see_their_roles() {
        let f = Fixture::new().await;
        let c = Case::new(&f).await;
        let party = c.add(&f, json!({ "person_id": c.person })).await.unwrap();
        let wire = serde_json::to_value(&party).unwrap();
        assert_eq!(wire["kind"], "person");
        assert_eq!(wire["display_name"], "Jeanne Durand");
        assert_eq!(wire["role"]["semantic"], Value::Null);
        let person = person_get(f.startup(), c.person).await.unwrap();
        assert_eq!(person.matter_roles.len(), 1);
        assert_eq!(person.matter_roles[0].party_id, party.id);

        let patch = json!({ "company_id": c.company, "court": "TJ de Lyon" });
        let updated = matter_party_update(f.startup(), party.id, parse(patch), party.updated_at)
            .await
            .unwrap();
        assert_eq!(updated.company_id, Some(c.company));
        let listed = matter_party_list(f.startup(), c.matter).await.unwrap();
        assert!(listed == [updated]);
        let person = person_get(f.startup(), c.person).await.unwrap();
        assert!(person.matter_roles.is_empty());
        let company = company_get(f.startup(), c.company).await.unwrap();
        assert_eq!(company.matter_roles[0].matter_id, c.matter);

        matter_party_remove(f.startup(), party.id).await.unwrap();
        let listed = matter_party_list(f.startup(), c.matter).await.unwrap();
        assert!(listed.is_empty());
    }

    #[tokio::test]
    async fn rule_errors_reach_app_error_with_their_field_and_key() {
        let f = Fixture::new().await;
        let c = Case::new(&f).await;
        assert_eq!(
            c.add(&f, json!({})).await.err(),
            Some(AppError::validation("person_id", "party.owner_required"))
        );
        let party = c.add(&f, json!({ "person_id": c.person })).await.unwrap();
        assert_eq!(
            json_of(c.add(&f, json!({ "person_id": c.person })).await.err()),
            json!({ "kind": "conflict", "key": "party.duplicate" })
        );

        let update = || {
            let patch = parse(json!({ "court": "TJ de Lyon" }));
            matter_party_update(f.startup(), party.id, patch, party.updated_at)
        };
        update().await.unwrap();
        assert_eq!(
            json_of(update().await.err()),
            json!({ "kind": "conflict", "key": "conflict.stale" })
        );

        let not_found = |entity| Some(AppError::from(CoreError::NotFound { entity }));
        assert_eq!(
            matter_party_list(f.startup(), Id::new()).await.err(),
            not_found("matter")
        );
        assert_eq!(
            matter_party_remove(f.startup(), Id::new()).await.err(),
            not_found("matter_party")
        );
    }

    #[tokio::test]
    async fn a_party_and_its_role_are_not_deleted() {
        let f = Fixture::new().await;
        let c = Case::new(&f).await;
        c.add(&f, json!({ "person_id": c.person })).await.unwrap();
        c.add(&f, json!({ "company_id": c.company })).await.unwrap();
        for (refused, key) in [
            (
                person_delete(f.startup(), c.person).await,
                "person.has_linked_data",
            ),
            (
                company_delete(f.startup(), c.company).await,
                "company.has_linked_data",
            ),
            (ref_delete(f.startup(), c.role).await, "ref.in_use"),
        ] {
            assert_eq!(
                json_of(refused.err()),
                json!({ "kind": "conflict", "key": key })
            );
        }
    }

    #[tokio::test]
    async fn a_mutation_emits_entity_changed_for_the_party_alone() {
        let f = Fixture::new().await;
        let c = Case::new(&f).await;
        let before = f.events_for(&["matter", "person", "company"]).await;
        let party = c.add(&f, json!({ "person_id": c.person })).await.unwrap();
        let events = f.events_after(before.len(), &["matter_party"]).await;
        for event in events {
            assert_eq!(event.entity, "matter_party");
            assert_eq!(event.source, EntitySource::App);
            assert_eq!(event.ids, [party.id.to_string()]);
        }
    }
}
