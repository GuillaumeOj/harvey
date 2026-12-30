//! `contact_find_duplicates` (#60): the check behind the warning of a creation form. A thin adapter over
//! `harvey_core::contacts::ContactService::find_duplicates`: every rule lives there. It only reads, and nothing about a
//! draft or a candidate is logged here (NFR-02).
//!
//! The command belongs to the main window (`capabilities/main.json`).

use harvey_core::contacts::{DuplicateCandidate, DuplicateDraft};
use tauri::State;

use super::person::service;
use crate::error::AppError;
use crate::startup::Startup;

/// The records that may be the one being typed, archived ones included; none for a draft too short to compare.
#[tauri::command]
#[specta::specta]
pub async fn contact_find_duplicates(
    startup: State<'_, Startup>,
    draft: DuplicateDraft,
) -> Result<Vec<DuplicateCandidate>, AppError> {
    Ok(service(&startup).await?.find_duplicates(&draft).await?)
}

#[cfg(test)]
mod tests {
    use harvey_core::contacts::{ContactKind, DuplicateCriterion};
    use harvey_core::{CoreError, Id};
    use serde_json::{Value, json};

    use super::*;
    use crate::commands::company::company_create;
    use crate::commands::person::person_create;
    use crate::commands::test_support::Fixture;
    use crate::test_support::parse;

    async fn find(f: &Fixture, draft: Value) -> Vec<DuplicateCandidate> {
        contact_find_duplicates(f.startup(), parse(draft))
            .await
            .unwrap()
    }

    fn acme() -> Value {
        json!({
            "name": "Société Acme",
            "contact_points": [{ "kind": "email", "value": "contact@example.org" }],
        })
    }

    fn acme_draft() -> Value {
        json!({ "kind": "company", "name": "Societe Acme", "emails": ["Contact@Example.org"] })
    }

    async fn create_acme(f: &Fixture) -> Id {
        let company = company_create(f.startup(), parse(acme())).await.unwrap();
        company.id
    }

    async fn change_log_rows(f: &Fixture) -> i64 {
        let startup = f.startup();
        let services = startup.services().await.unwrap();
        let ctx = services.ctx().await.unwrap();
        harvey_db::write(ctx.db(), |c| {
            Box::pin(async move {
                let rows = sqlx::query_scalar("SELECT count(*) FROM change_log")
                    .fetch_one(c)
                    .await?;
                Ok::<_, CoreError>(rows)
            })
        })
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn returns_the_candidates_of_a_draft() {
        let f = Fixture::new().await;
        let id = create_acme(&f).await;

        let found = find(&f, acme_draft()).await;

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, id);
        assert_eq!(found[0].kind, ContactKind::Company);
        assert_eq!(found[0].display_name, "Société Acme");
        assert_eq!(found[0].criteria, [DuplicateCriterion::Email]);
        assert!(!found[0].archived);
    }

    #[tokio::test]
    async fn no_match_and_an_incomplete_draft_give_an_empty_list() {
        let f = Fixture::new().await;
        create_acme(&f).await;

        for draft in [
            json!({ "kind": "company", "name": "Autre", "emails": ["contact@example.org"] }),
            json!({ "kind": "company", "name": "", "siren": "123456" }),
            json!({ "kind": "person", "last_name": "" }),
        ] {
            assert!(find(&f, draft.clone()).await.is_empty(), "{draft}");
        }
    }

    #[tokio::test]
    async fn the_check_writes_nothing_and_emits_no_event() {
        let f = Fixture::new().await;
        create_acme(&f).await;
        let seen = f.events_for(&["company", "contact_point"]).await.len();
        let rows = change_log_rows(&f).await;

        assert_eq!(find(&f, acme_draft()).await.len(), 1);
        assert_eq!(change_log_rows(&f).await, rows);

        // A later write marks the end of what the check could have emitted.
        person_create(f.startup(), parse(json!({ "last_name": "Martin" })))
            .await
            .unwrap();
        let events = f.events_after(seen, &["person"]).await;
        assert!(events.iter().all(|e| e.entity == "person"), "{events:?}");
    }
}
