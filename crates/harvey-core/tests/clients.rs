//! What the `client` table changes for the services that already exist (#57): the search folding it relies on, the
//! linked contacts and the used list values.

mod common;

use common::migrated_with;
use harvey_core::contacts::{ContactService, LAST_ACTIVITY_SOURCES, PersonCreate};
use harvey_core::fold::fold;
use harvey_core::reference::{RefList, ReferenceService};
use harvey_core::{CoreError, Ctx, Id, SEEDED_USER_ID, UtcInstant};
use harvey_db::repos::client::{
    self as clients, Archived, ClientQuery, ClientRow, ClientSort, Direction, Owner,
};

const T0: &str = "2026-01-01T00:00:00.000Z";

fn prospect(person: Id, status: Id) -> ClientRow {
    let t0: UtcInstant = T0.parse().unwrap();
    ClientRow {
        id: Id::new(),
        owner: Owner::Person(person),
        stage: "prospect".into(),
        prospect_status_id: Some(status),
        client_status_id: None,
        lost_reason: None,
        source_id: None,
        expected_area_id: None,
        first_contact_date: None,
        converted_at: None,
        short_code: None,
        is_professional: false,
        billing_name: None,
        billing_address_line1: None,
        billing_address_line2: None,
        billing_postal_code: None,
        billing_city: None,
        billing_country: None,
        billing_siren: None,
        billing_vat_number: None,
        mcp_excluded: false,
        archived_at: None,
        created_at: t0,
        updated_at: t0,
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

/// A person « Élodie Lefèvre » who is a prospect with the default status; the person's and the status's ids.
async fn elodie(ctx: &Ctx) -> (Id, Id) {
    let references = ReferenceService::new(ctx.clone());
    references.seed_defaults_if_empty().await.unwrap();
    let status = harvey_core::reference::default_for(ctx, RefList::ProspectStatus)
        .await
        .unwrap();
    let person = ContactService::new(ctx.clone())
        .person_create(PersonCreate {
            civility: None,
            first_name: Some("Élodie".into()),
            last_name: "Lefèvre".into(),
            birth_date: None,
            birth_place: None,
            nationality: None,
            profession: None,
            notes: None,
            contact_points: Vec::new(),
        })
        .await
        .unwrap();
    let row = prospect(person.id, status);
    harvey_db::write(ctx.db(), |c| {
        let row = row.clone();
        Box::pin(async move {
            clients::insert(c, &row).await?;
            Ok::<_, CoreError>(())
        })
    })
    .await
    .unwrap();
    (person.id, status)
}

#[tokio::test]
async fn a_query_without_accents_finds_an_accented_name() {
    let (_tmp, _clock, ctx) = migrated_with("none", "SELECT 1;").await;
    elodie(&ctx).await;
    for typed in ["elodie", "LEFEVRE élo"] {
        let query = ClientQuery {
            stage: None,
            words: typed.split_whitespace().map(fold).collect(),
            status_ids: Vec::new(),
            semantics: vec!["open".into()],
            expected_area_ids: Vec::new(),
            archived: Archived::Exclude,
            sort: ClientSort::Name,
            direction: Direction::Asc,
            offset: 0,
            limit: 100,
            activity_sources: LAST_ACTIVITY_SOURCES,
        };
        let page = ctx
            .read(|c| {
                let query = query.clone();
                Box::pin(async move { Ok(clients::list(c, &query).await?) })
            })
            .await
            .unwrap();
        assert_eq!(page.total, 1, "{typed}");
        assert_eq!(page.rows[0].first_name.as_deref(), Some("Élodie"));
        assert_eq!(page.rows[0].last_activity, None);
    }
}

#[tokio::test]
async fn a_client_record_keeps_its_person_and_its_values() {
    let (_tmp, _clock, ctx) = migrated_with("none", "SELECT 1;").await;
    let (person, status) = elodie(&ctx).await;
    assert_eq!(
        ContactService::new(ctx.clone())
            .person_delete(person)
            .await
            .unwrap_err(),
        CoreError::Conflict {
            key: "person.has_linked_data"
        }
    );
    let values = ReferenceService::new(ctx.clone())
        .list(RefList::ProspectStatus)
        .await
        .unwrap();
    let used = values.iter().find(|v| v.id == status).unwrap();
    assert!(used.in_use);
    assert!(values.iter().filter(|v| v.id != status).all(|v| !v.in_use));
}
