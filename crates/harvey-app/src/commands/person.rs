//! `person_*` (#54): persons and their contact points. Thin adapters over
//! `harvey_core::contacts::ContactService`: every rule lives there, and a `CoreError` reaches the UI as the same
//! `AppError`. Nothing about a person is logged here (NFR-02).
//!
//! The commands belong to the main window (`capabilities/main.json`).

use harvey_core::contacts::{
    ContactService, Person, PersonCreate, PersonListFilter, PersonPage, PersonPatch,
};
use harvey_core::{Id, UtcInstant};
use tauri::State;

use crate::error::AppError;
use crate::startup::Startup;

async fn service(startup: &Startup) -> Result<ContactService, AppError> {
    Ok(ContactService::new(startup.services().await?.ctx()))
}

/// One page of persons matching `filter`, and how many match.
#[tauri::command]
#[specta::specta]
pub async fn person_list(
    startup: State<'_, Startup>,
    filter: PersonListFilter,
) -> Result<PersonPage, AppError> {
    Ok(service(&startup).await?.person_list(&filter).await?)
}

/// The person `id` with their contact points, archived or not.
#[tauri::command]
#[specta::specta]
pub async fn person_get(startup: State<'_, Startup>, id: Id) -> Result<Person, AppError> {
    Ok(service(&startup).await?.person_get(id).await?)
}

/// Adds a person and their contact points.
#[tauri::command]
#[specta::specta]
pub async fn person_create(
    startup: State<'_, Startup>,
    input: PersonCreate,
) -> Result<Person, AppError> {
    Ok(service(&startup).await?.person_create(input).await?)
}

/// Applies `patch` if `expected_updated_at` is the stored version; returns the person.
#[tauri::command]
#[specta::specta]
pub async fn person_update(
    startup: State<'_, Startup>,
    id: Id,
    patch: PersonPatch,
    expected_updated_at: UtcInstant,
) -> Result<Person, AppError> {
    Ok(service(&startup)
        .await?
        .person_update(id, &patch, expected_updated_at)
        .await?)
}

/// Archives the person `id`.
#[tauri::command]
#[specta::specta]
pub async fn person_archive(startup: State<'_, Startup>, id: Id) -> Result<Person, AppError> {
    Ok(service(&startup).await?.person_archive(id).await?)
}

/// Restores the archived person `id`.
#[tauri::command]
#[specta::specta]
pub async fn person_restore(startup: State<'_, Startup>, id: Id) -> Result<Person, AppError> {
    Ok(service(&startup).await?.person_restore(id).await?)
}

/// Hard-deletes the person `id`, which no other data may reference.
#[tauri::command]
#[specta::specta]
pub async fn person_delete(startup: State<'_, Startup>, id: Id) -> Result<(), AppError> {
    Ok(service(&startup).await?.person_delete(id).await?)
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use harvey_core::CoreError;
    use harvey_db::DataDir;
    use serde::de::DeserializeOwned;
    use serde_json::{Value, json};
    use tauri::test::{MockRuntime, mock_app};
    use tauri::{App, Manager};

    use super::*;
    use crate::events::{EntityChanged, EntitySource};
    use crate::startup::{boot, take_app_lock};

    /// An app over a temporary database, so that the commands are called as they are, and the events of its change
    /// feed.
    struct Fixture {
        app: App<MockRuntime>,
        events: Arc<Mutex<Vec<EntityChanged>>>,
        /// Last: fields drop in order, and the database must close before its directory goes.
        _tmp: tempfile::TempDir,
    }

    impl Fixture {
        async fn new() -> Self {
            let tmp = tempfile::tempdir().unwrap();
            let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
            let startup = Startup::pending(take_app_lock(&dir).unwrap());
            let events = Arc::new(Mutex::new(Vec::new()));
            let sink = Arc::clone(&events);
            let local = tmp.path().join("Local").join("local.json");
            let keys = Arc::new(harvey_core::backup::FakeKeyStore::new());
            startup.finish(
                boot(dir, local, keys, Duration::from_millis(10), move |event| {
                    sink.lock().unwrap().push(event);
                })
                .await,
            );
            let app = mock_app();
            app.manage(startup);
            Self {
                app,
                events,
                _tmp: tmp,
            }
        }

        fn startup(&self) -> State<'_, Startup> {
            self.app.state()
        }

        async fn create(&self, input: Value) -> Result<Person, AppError> {
            person_create(self.startup(), parse(input)).await
        }

        /// The events so far, once one for each of `entities` has arrived.
        async fn events_for(&self, entities: &[&str]) -> Vec<EntityChanged> {
            tokio::time::timeout(Duration::from_secs(10), async {
                loop {
                    let seen = self.events.lock().unwrap().clone();
                    if entities
                        .iter()
                        .all(|entity| seen.iter().any(|e| e.entity == *entity))
                    {
                        return seen;
                    }
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .expect("no entity_changed event")
        }
    }

    /// An argument as the webview sends it.
    fn parse<T: DeserializeOwned>(value: Value) -> T {
        serde_json::from_value(value).unwrap()
    }

    fn dupont() -> Value {
        json!({
            "first_name": "Élodie",
            "last_name": "Dupont",
            "contact_points": [{ "kind": "email", "value": "elodie@example.org" }],
        })
    }

    #[tokio::test]
    async fn every_command_round_trips() {
        let f = Fixture::new().await;
        let created = f.create(dupont()).await.unwrap();
        assert_eq!(created.contact_points.len(), 1);

        let page = person_list(f.startup(), parse(json!({ "query": "elodie" })))
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.rows[0].id, created.id);
        assert_eq!(page.rows[0].email.as_deref(), Some("elodie@example.org"));

        let updated = person_update(
            f.startup(),
            created.id,
            parse(json!({ "profession": "Architecte" })),
            created.updated_at,
        )
        .await
        .unwrap();
        assert_eq!(updated.profession.as_deref(), Some("Architecte"));
        assert!(person_get(f.startup(), created.id).await.unwrap() == updated);

        let archived = person_archive(f.startup(), created.id).await.unwrap();
        assert!(archived.archived_at.is_some());
        let restored = person_restore(f.startup(), created.id).await.unwrap();
        assert!(restored.archived_at.is_none());

        person_delete(f.startup(), created.id).await.unwrap();
        assert_eq!(
            person_get(f.startup(), created.id).await.err(),
            Some(AppError::from(CoreError::NotFound { entity: "person" }))
        );
    }

    #[tokio::test]
    async fn rule_errors_reach_app_error_with_their_field_and_key() {
        let f = Fixture::new().await;
        let err = f
            .create(json!({
                "last_name": "Dupont",
                "contact_points": [
                    { "kind": "phone", "value": "06 12 34 56 78" },
                    { "kind": "email", "value": "nope" },
                ],
            }))
            .await
            .err();
        assert_eq!(
            err,
            Some(AppError::validation(
                "contact_points.1.value",
                "contact_point.email_invalid"
            ))
        );

        let created = f.create(dupont()).await.unwrap();
        let patch = || parse(json!({ "profession": "Architecte" }));
        person_update(f.startup(), created.id, patch(), created.updated_at)
            .await
            .unwrap();
        let stale = person_update(f.startup(), created.id, patch(), created.updated_at)
            .await
            .err();
        assert_eq!(
            serde_json::to_value(stale.unwrap()).unwrap(),
            json!({ "kind": "conflict", "key": "conflict.stale" })
        );
    }

    #[tokio::test]
    async fn a_referenced_person_is_not_deleted() {
        let f = Fixture::new().await;
        let id = f.create(dupont()).await.unwrap().id;
        // A table no issue has added yet: the foreign key alone refuses the delete.
        let ctx = f.startup().services().await.unwrap().ctx();
        harvey_db::write(ctx.db(), |c| {
            Box::pin(async move {
                sqlx::raw_sql(
                    "CREATE TABLE holder (person_id TEXT NOT NULL REFERENCES person (id) ON DELETE RESTRICT) STRICT",
                )
                .execute(&mut *c)
                .await?;
                sqlx::query("INSERT INTO holder (person_id) VALUES (?)")
                    .bind(id)
                    .execute(c)
                    .await?;
                Ok::<_, CoreError>(())
            })
        })
        .await
        .unwrap();

        let err = person_delete(f.startup(), id).await.unwrap_err();
        assert_eq!(
            serde_json::to_value(err).unwrap(),
            json!({ "kind": "conflict", "key": "person.has_linked_data" })
        );
        assert!(person_get(f.startup(), id).await.is_ok());
    }

    #[tokio::test]
    async fn a_mutation_emits_entity_changed() {
        let f = Fixture::new().await;
        let person = f.create(dupont()).await.unwrap();
        let events = f.events_for(&["person", "contact_point"]).await;
        let ids = |entity: &str| {
            let event = events.iter().find(|e| e.entity == entity).unwrap();
            assert_eq!(event.source, EntitySource::App);
            event.ids.clone()
        };
        assert_eq!(ids("person"), [person.id.to_string()]);
        assert_eq!(
            ids("contact_point"),
            [person.contact_points[0].id.to_string()]
        );
    }
}
