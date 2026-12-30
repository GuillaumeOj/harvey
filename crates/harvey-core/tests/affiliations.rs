//! The affiliations of `ContactService` on a temporary database (#56): the rules of `api-contract.md`, the primary
//! contact, what persons, companies and their lists show, and the hard delete with the real `LINKED_DATA`.

mod common;

use common::T0;
use common::contacts::{Fixture, Log, STALE, invalid};
use harvey_core::contacts::{
    Affiliation, AffiliationCreate, AffiliationPatch, ArchivedFilter, Company, CompanyListFilter,
    ContactService, Person, PersonListFilter,
};
use harvey_core::reference::{RefColor, RefCreate, RefList, ReferenceService};
use harvey_core::{Actor, CoreError, Id, UtcInstant};
use serde_json::{Value, json};

const NO_LINK: CoreError = CoreError::NotFound {
    entity: "person_company",
};
const DUPLICATE: CoreError = CoreError::Conflict {
    key: "affiliation.duplicate",
};
const OVERLAP: CoreError = CoreError::Conflict {
    key: "affiliation.overlap",
};

/// The seeded lists, and the service over the real linked-data registry (that of [`Fixture`] is a test one).
struct World {
    f: Fixture,
    svc: ContactService,
    refs: ReferenceService,
}

impl World {
    async fn new() -> Self {
        let f = Fixture::new().await;
        let svc = ContactService::new(f.ctx.clone());
        let refs = ReferenceService::new(f.ctx.clone());
        refs.seed_defaults_if_empty().await.unwrap();
        Self { f, svc, refs }
    }

    async fn role(&self, label: &str) -> Id {
        let roles = self.refs.list(RefList::AffiliationRole).await.unwrap();
        roles.iter().find(|r| r.label == label).unwrap().id
    }

    async fn person(&self, first_name: &str, last_name: &str) -> Person {
        let input = json!({ "first_name": first_name, "last_name": last_name });
        let input = serde_json::from_value(input).unwrap();
        self.svc.person_create(input).await.unwrap()
    }

    async fn company(&self, name: &str) -> Company {
        let input = serde_json::from_value(json!({ "name": name })).unwrap();
        self.svc.company_create(input).await.unwrap()
    }

    /// A person, a company and the role « Gérant », to link.
    async fn parts(&self) -> (Id, Id, Id) {
        (
            self.person("Jeanne", "Dupont").await.id,
            self.company("ACME").await.id,
            self.role("Gérant").await,
        )
    }

    async fn create(
        &self,
        (person, company, role): (Id, Id, Id),
        fields: Value,
    ) -> Result<Affiliation, CoreError> {
        self.svc
            .affiliation_create(input((person, company, role), fields))
            .await
    }

    async fn update(&self, link: &Affiliation, fields: Value) -> Result<Affiliation, CoreError> {
        let patch: AffiliationPatch = serde_json::from_value(fields).unwrap();
        self.svc
            .affiliation_update(link.id, &patch, link.updated_at)
            .await
    }

    async fn of_person(&self, id: Id) -> Vec<Affiliation> {
        self.svc.person_get(id).await.unwrap().affiliations
    }

    async fn of_company(&self, id: Id) -> Vec<Affiliation> {
        self.svc.company_get(id).await.unwrap().affiliations
    }

    /// The names on the rows of the person list, by row.
    async fn listed_companies(&self) -> Vec<Vec<String>> {
        let filter = PersonListFilter {
            archived: ArchivedFilter::Include,
            ..PersonListFilter::default()
        };
        let page = self.svc.person_list(&filter).await.unwrap();
        page.rows.into_iter().map(|r| r.companies).collect()
    }

    /// The names on the rows of the company list, by row.
    async fn listed_persons(&self) -> Vec<Vec<String>> {
        let filter = CompanyListFilter {
            archived: ArchivedFilter::Include,
            ..CompanyListFilter::default()
        };
        let page = self.svc.company_list(&filter).await.unwrap();
        page.rows.into_iter().map(|r| r.persons).collect()
    }

    async fn log_len(&self) -> usize {
        self.f.log().await.len()
    }
}

fn input((person, company, role): (Id, Id, Id), mut fields: Value) -> AffiliationCreate {
    fields["person_id"] = json!(person);
    fields["company_id"] = json!(company);
    fields["role_id"] = json!(role);
    serde_json::from_value(fields).unwrap()
}

const fn not_found(entity: &'static str) -> CoreError {
    CoreError::NotFound { entity }
}

fn later(instant: UtcInstant, ms: i64) -> UtcInstant {
    UtcInstant::from_millisecond_unchecked(instant.as_millisecond() + ms)
}

fn period(start: Option<&str>, end: Option<&str>) -> Value {
    json!({ "start_date": start, "end_date": end })
}

// --- create, update, delete ---------------------------------------------------------------------------------------

#[tokio::test]
async fn a_link_is_created_changed_and_removed() {
    let w = World::new().await;
    let parts @ (person, company, role) = w.parts().await;
    let skip = w.log_len().await;

    let fields = json!({ "start_date": " 2024-01-01 ", "end_date": " " });
    let link = w.create(parts, fields).await.unwrap();
    assert_eq!(
        serde_json::to_value(&link).unwrap(),
        json!({
            "id": link.id,
            "person": { "id": person, "display_name": "Jeanne Dupont", "archived": false },
            "company": { "id": company, "display_name": "ACME", "archived": false },
            "role": { "id": role, "label": "Gérant", "color": link.role.color, "active": true },
            "start_date": "2024-01-01",
            "end_date": null,
            "active": true,
            "is_primary_contact": false,
            "created_at": T0,
            "updated_at": T0,
        })
    );

    // The clock has not moved: the version does.
    let associate = w.role("Associé").await;
    let patch =
        json!({ "role_id": associate, "end_date": "2024-12-31", "is_primary_contact": true });
    let changed = w.update(&link, patch).await.unwrap();
    assert_eq!(changed.role.label, "Associé");
    assert_eq!(changed.end_date, Some("2024-12-31".parse().unwrap()));
    assert_eq!(changed.start_date, link.start_date);
    assert!(changed.is_primary_contact && !changed.active);
    assert_eq!(changed.updated_at, later(T0, 1));
    assert_eq!(changed.created_at, T0);
    let cleared = json!({ "start_date": "", "end_date": "", "is_primary_contact": false });
    let changed = w.update(&changed, cleared).await.unwrap();
    assert_eq!((changed.start_date, changed.end_date), (None, None));
    assert!(changed.active && !changed.is_primary_contact);

    w.svc.affiliation_delete(link.id).await.unwrap();
    assert!(w.of_person(person).await.is_empty());
    assert_eq!(w.svc.affiliation_delete(link.id).await, Err(NO_LINK));
    assert_eq!(w.update(&changed, json!({})).await, Err(NO_LINK));

    let log: Vec<Log> = w.f.log().await.split_off(skip);
    let what: Vec<&str> = log.iter().map(|l| l.what.as_str()).collect();
    assert_eq!(
        what,
        [
            "person_company create",
            "person_company update",
            "person_company update",
            "person_company delete"
        ]
    );
    assert!(log.iter().all(|l| l.id == link.id.to_string()));
    let created = log[0].after.as_ref().unwrap();
    assert_eq!(created["person_id"], json!(person));
    assert_eq!(created["company_id"], json!(company));
    assert_eq!(created["start_date"], "2024-01-01");
    let (before, after) = (log[1].before.as_ref(), log[1].after.as_ref().unwrap());
    assert_eq!(before.unwrap()["role_id"], json!(role));
    assert_eq!(after["role_id"], json!(associate));
    assert_eq!(after["end_date"], "2024-12-31");
    let deleted = log[3].before.as_ref().unwrap();
    assert_eq!(deleted["person_id"], json!(person));
    assert!(log[3].after.is_none());
}

#[tokio::test]
async fn a_stale_version_is_refused_and_a_no_op_writes_nothing() {
    let w = World::new().await;
    let parts = w.parts().await;
    let fields = json!({ "start_date": "2024-01-01", "is_primary_contact": true });
    let old = w.create(parts, fields).await.unwrap();
    let link = w
        .update(&old, json!({ "end_date": "2030-01-01" }))
        .await
        .unwrap();
    let skip = w.log_len().await;

    // The version is checked before the patch.
    for patch in [json!({}), json!({ "end_date": "x" })] {
        assert_eq!(w.update(&old, patch).await, Err(STALE));
    }
    w.f.clock.set(later(T0, 3_600_000));
    let same = json!({
        "role_id": parts.2, "start_date": "2024-01-01", "end_date": "2030-01-01", "is_primary_contact": true,
    });
    for patch in [json!({}), same] {
        assert_eq!(w.update(&link, patch).await.unwrap(), link);
    }
    assert_eq!(w.log_len().await, skip);
}

#[tokio::test]
async fn a_link_moves_no_version_of_its_two_sides() {
    let w = World::new().await;
    let parts @ (person, company, _) = w.parts().await;
    w.f.clock.set(later(T0, 3_600_000));
    let link = w.create(parts, json!({})).await.unwrap();
    w.update(&link, json!({ "end_date": "2024-01-01" }))
        .await
        .unwrap();
    let p = w.svc.person_get(person).await.unwrap();
    let c = w.svc.company_get(company).await.unwrap();
    assert_eq!((p.updated_at, c.updated_at), (T0, T0));
}

#[tokio::test]
async fn only_the_app_deletes() {
    let w = World::new().await;
    let link = w.create(w.parts().await, json!({})).await.unwrap();
    let mcp = ContactService::new(w.f.ctx.with_actor(Actor::mcp()));
    let denied = CoreError::PermissionDenied {
        resource: "person_company",
    };
    assert_eq!(mcp.affiliation_delete(link.id).await, Err(denied));
    let patch = serde_json::from_value(json!({ "end_date": "2024-01-01" })).unwrap();
    let changed = mcp
        .affiliation_update(link.id, &patch, link.updated_at)
        .await;
    assert!(changed.is_ok(), "the rest is open");
}

// --- validation ---------------------------------------------------------------------------------------------------

#[tokio::test]
async fn rules_in_the_order_of_the_contract() {
    let w = World::new().await;
    let (person, company, role) = w.parts().await;
    let note = w.refs.list(RefList::NoteType).await.unwrap()[0].id;
    let inactive = w.role("Salarié").await;
    w.refs.deactivate(inactive, false).await.unwrap();
    let unknown = Id::new();
    let skip = w.log_len().await;

    // Each row breaks its own rule and every later one.
    let bad = json!({ "start_date": "2024-02-30", "end_date": "31/12/2023" });
    let end = json!({ "start_date": "2024-02-29", "end_date": "2024-1-1" });
    let order = json!({ "start_date": "2024-02-29", "end_date": "2024-02-28" });
    let creations = [
        ((unknown, unknown, unknown), &bad, not_found("person")),
        ((person, unknown, unknown), &bad, not_found("company")),
        ((person, company, unknown), &bad, not_found("ref_value")),
        (
            (person, company, note),
            &bad,
            invalid("role_id", "ref.wrong_list"),
        ),
        (
            (person, company, inactive),
            &bad,
            invalid("role_id", "ref.inactive"),
        ),
        (
            (person, company, role),
            &bad,
            invalid("start_date", "affiliation.date_invalid"),
        ),
        (
            (person, company, role),
            &end,
            invalid("end_date", "affiliation.date_invalid"),
        ),
        (
            (person, company, role),
            &order,
            invalid("end_date", "affiliation.end_before_start"),
        ),
    ];
    for (parts, fields, error) in creations {
        assert_eq!(
            w.create(parts, fields.clone()).await,
            Err(error),
            "{fields}"
        );
    }
    assert_eq!(w.log_len().await, skip);

    // An update is checked on the merged result.
    let link = w
        .create(
            (person, company, role),
            period(Some("2024-01-01"), Some("2024-12-31")),
        )
        .await
        .unwrap();
    let updates = [
        (
            json!({ "role_id": unknown, "end_date": "x" }),
            not_found("ref_value"),
        ),
        (
            json!({ "role_id": note, "end_date": "x" }),
            invalid("role_id", "ref.wrong_list"),
        ),
        (
            json!({ "role_id": inactive, "end_date": "x" }),
            invalid("role_id", "ref.inactive"),
        ),
        (
            json!({ "end_date": "x" }),
            invalid("end_date", "affiliation.date_invalid"),
        ),
        (
            json!({ "end_date": "2023-12-31" }),
            invalid("end_date", "affiliation.end_before_start"),
        ),
        (
            json!({ "start_date": "2025-01-01" }),
            invalid("end_date", "affiliation.end_before_start"),
        ),
    ];
    for (patch, error) in updates {
        assert_eq!(w.update(&link, patch.clone()).await, Err(error), "{patch}");
    }
    assert_eq!(w.of_person(person).await, [link]);
    assert_eq!(w.log_len().await, skip + 1);
}

#[tokio::test]
async fn a_deactivated_role_is_kept_but_not_chosen() {
    let w = World::new().await;
    let parts @ (person, _, role) = w.parts().await;
    let link = w.create(parts, json!({})).await.unwrap();
    let associate = w.role("Associé").await;
    // « Gérant » is the default of the list, which cannot be deactivated.
    let link = w
        .update(&link, json!({ "role_id": associate }))
        .await
        .unwrap();
    w.refs.deactivate(associate, false).await.unwrap();

    let patch = json!({ "role_id": associate, "start_date": "2024-01-01" });
    let link = w.update(&link, patch).await.unwrap();
    assert!(!link.role.active);
    assert!(!w.of_person(person).await[0].role.active);
    // Once left, it cannot be taken again.
    let link = w.update(&link, json!({ "role_id": role })).await.unwrap();
    assert_eq!(
        w.update(&link, json!({ "role_id": associate })).await,
        Err(invalid("role_id", "ref.inactive"))
    );
}

// --- periods ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn periods_of_one_role_share_no_day() {
    const JAN: Option<&str> = Some("2024-01-01");
    const JUN: Option<&str> = Some("2024-06-30");
    const JUL: Option<&str> = Some("2024-07-01");
    const DEC: Option<&str> = Some("2024-12-31");

    let w = World::new().await;
    let (person, _, role) = w.parts().await;
    let other_role = w.role("Associé").await;
    let table = [
        // The same start, the ends whatever they are.
        ((JAN, JUN), (JAN, JUN), Some(DUPLICATE)),
        ((JAN, JUN), (JAN, None), Some(DUPLICATE)),
        ((None, None), (None, None), Some(DUPLICATE)),
        ((None, JAN), (None, DEC), Some(DUPLICATE)),
        // Adjacent days, then one shared day.
        ((JAN, JUN), (JUL, DEC), None),
        ((JAN, JUN), (JUN, DEC), Some(OVERLAP)),
        ((JAN, JUL), (JUL, JUL), Some(OVERLAP)),
        // One inside the other.
        ((JAN, DEC), (JUN, JUL), Some(OVERLAP)),
        // Open-ended.
        ((None, JUN), (JUL, None), None),
        ((None, JUN), (JUN, None), Some(OVERLAP)),
        ((None, None), (JUN, JUL), Some(OVERLAP)),
        ((JUL, None), (JAN, JUN), None),
        ((JAN, None), (JUL, None), Some(OVERLAP)),
        ((None, JUL), (JUN, DEC), Some(OVERLAP)),
        ((None, JAN), (JUN, DEC), None),
    ];
    for (index, (one, two, refused)) in table.into_iter().enumerate() {
        for (first, second) in [(one, two), (two, one)] {
            let company = w.company(&format!("Société {index}")).await.id;
            let parts = (person, company, role);
            w.create(parts, period(first.0, first.1)).await.unwrap();
            let fields = period(second.0, second.1);
            let skip = w.log_len().await;
            // Another role never conflicts, on a creation; changing it to this one does.
            let elsewhere = w
                .create((person, company, other_role), fields.clone())
                .await
                .unwrap();
            let created = w.create(parts, fields).await;
            let label = format!("{first:?} then {second:?}");
            if let Some(error) = refused {
                assert_eq!(created, Err(error), "{label}");
                assert_eq!(w.log_len().await, skip + 1, "{label}");
                let moved = w.update(&elsewhere, json!({ "role_id": role })).await;
                assert_eq!(moved, Err(error), "{label}");
            } else {
                assert!(created.is_ok(), "{label}");
            }
        }
    }
}

#[tokio::test]
async fn an_exact_duplicate_wins_over_an_overlap() {
    let w = World::new().await;
    let parts = w.parts().await;
    w.create(parts, period(Some("2024-01-01"), Some("2024-06-30")))
        .await
        .unwrap();
    w.create(parts, period(Some("2024-07-01"), None))
        .await
        .unwrap();
    // It overlaps the first and duplicates the second, then the other way round.
    let before = w
        .create(parts, period(None, Some("2023-12-31")))
        .await
        .unwrap();
    for start in ["2024-01-01", "2024-07-01"] {
        let fields = period(Some(start), Some("2025-01-01"));
        assert_eq!(w.create(parts, fields.clone()).await, Err(DUPLICATE));
        assert_eq!(w.update(&before, fields).await, Err(DUPLICATE));
    }
    let across = period(Some("2024-03-01"), Some("2025-01-01"));
    assert_eq!(w.update(&before, across).await, Err(OVERLAP));
}

#[tokio::test]
async fn an_update_does_not_conflict_with_itself() {
    let w = World::new().await;
    let parts = w.parts().await;
    let link = w
        .create(parts, period(Some("2024-01-01"), Some("2024-12-31")))
        .await
        .unwrap();
    // The same start, then a period that overlaps the stored one.
    let link = w
        .update(&link, json!({ "end_date": "2024-06-30" }))
        .await
        .unwrap();
    let moved = json!({ "start_date": "2024-03-01", "end_date": "" });
    assert!(w.update(&link, moved).await.is_ok());
}

// --- primary contact ----------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_new_primary_contact_takes_the_place_of_the_previous_one() {
    let w = World::new().await;
    let (person, company, role) = w.parts().await;
    let second = w.person("Paul", "Martin").await.id;
    let elsewhere = w.company("Autre").await.id;
    let primary = json!({ "is_primary_contact": true });
    let other = w
        .create((person, elsewhere, role), primary.clone())
        .await
        .unwrap();
    let first = w
        .create((person, company, role), primary.clone())
        .await
        .unwrap();
    assert!(first.is_primary_contact);
    let skip = w.log_len().await;

    // By a creation: the previous one is written before the new one.
    let new = w
        .create((second, company, role), primary.clone())
        .await
        .unwrap();
    let log = w.f.log().await.split_off(skip);
    assert_eq!(log.len(), 2);
    assert_eq!(
        (log[0].what.as_str(), &log[0].id),
        ("person_company update", &first.id.to_string())
    );
    let sides = [&log[0].before, &log[0].after].map(|s| s.as_ref().unwrap().clone());
    assert_eq!(sides[0]["is_primary_contact"], true);
    assert_eq!(sides[1]["is_primary_contact"], false);
    assert_eq!(log[1].what, "person_company create");
    let links = w.of_company(company).await;
    let cleared = links.iter().find(|l| l.id == first.id).unwrap();
    assert!(!cleared.is_primary_contact);
    assert!(cleared.updated_at > first.updated_at);
    assert_eq!(
        w.update(&first, json!({ "end_date": "" })).await,
        Err(STALE)
    );

    // By an update, back again.
    let skip = w.log_len().await;
    let back = w.update(cleared, primary).await.unwrap();
    assert!(back.is_primary_contact);
    let log = w.f.log().await.split_off(skip);
    let ids: Vec<&str> = log.iter().map(|l| l.id.as_str()).collect();
    assert_eq!(ids, [new.id.to_string(), first.id.to_string()]);

    // The other company keeps its own, untouched.
    assert_eq!(w.of_company(elsewhere).await, [other]);

    // An ended link keeps the flag; `false` leaves the company with none.
    let ended = w
        .update(&back, json!({ "end_date": "2024-01-01" }))
        .await
        .unwrap();
    assert!(ended.is_primary_contact && !ended.active);
    w.update(&ended, json!({ "is_primary_contact": false }))
        .await
        .unwrap();
    let links = w.of_company(company).await;
    assert!(links.iter().all(|l| !l.is_primary_contact));
}

#[tokio::test]
async fn a_refused_write_leaves_the_primary_contact() {
    let w = World::new().await;
    let parts = w.parts().await;
    let fields = json!({ "start_date": "2024-01-01", "is_primary_contact": true });
    let link = w.create(parts, fields).await.unwrap();
    let overlapping = json!({ "start_date": "2024-02-01", "is_primary_contact": true });
    assert_eq!(w.create(parts, overlapping).await, Err(OVERLAP));
    assert_eq!(w.of_company(parts.1).await, [link]);
}

// --- what persons and companies show ------------------------------------------------------------------------------

#[tokio::test]
async fn active_ends_at_local_midnight() {
    let w = World::new().await;
    let parts @ (person, company, _) = w.parts().await;
    let link = w
        .create(parts, json!({ "end_date": "2026-06-30" }))
        .await
        .unwrap();
    // Midnight in Paris is 22:00 UTC, still 30 June: the local date decides.
    for (now, active) in [
        ("2026-06-29T12:00:00", true),
        ("2026-06-30T00:00:00", true),
        ("2026-06-30T23:59:59", true),
        ("2026-07-01T00:00:00", false),
        ("2026-07-01T12:00:00", false),
    ] {
        w.f.clock.set_local(now);
        assert_eq!(w.of_person(person).await[0].active, active, "{now}");
        assert_eq!(w.of_company(company).await[0].active, active, "{now}");
        let unchanged = w.update(&link, json!({})).await.unwrap();
        assert_eq!(unchanged.active, active, "{now}");
        let names = |name: &str| {
            vec![if active {
                vec![name.to_owned()]
            } else {
                vec![]
            }]
        };
        assert_eq!(w.listed_companies().await, names("ACME"), "{now}");
        assert_eq!(w.listed_persons().await, names("Jeanne Dupont"), "{now}");
    }

    // A link that has not started yet is active.
    let future = json!({ "start_date": "2030-01-01" });
    assert!(w.create(parts, future).await.unwrap().active);
}

#[tokio::test]
async fn both_sides_show_the_link_with_its_role_and_archived_flags() {
    let w = World::new().await;
    let parts @ (person, company, _) = w.parts().await;
    let link = w
        .create(parts, json!({ "is_primary_contact": true }))
        .await
        .unwrap();
    assert_eq!(w.of_person(person).await, std::slice::from_ref(&link));
    assert_eq!(w.of_company(company).await, std::slice::from_ref(&link));
    let gerant = w.refs.list(RefList::AffiliationRole).await.unwrap();
    let color = gerant.iter().find(|r| r.id == link.role.id).unwrap().color;
    assert!(RefColor::ALL.contains(&color));
    assert_eq!(
        (link.role.label.as_str(), link.role.color),
        ("Gérant", color)
    );

    // Every method that returns one side fills them, and shows the state of the other.
    let archived = w.svc.person_archive(person).await.unwrap();
    assert!(archived.affiliations[0].person.archived);
    let shown = w.svc.company_archive(company).await.unwrap();
    assert!(shown.affiliations[0].person.archived && shown.affiliations[0].company.archived);
    // Links are open on archived records, as their other data.
    assert!(
        w.update(&link, json!({ "start_date": "2024-01-01" }))
            .await
            .is_ok()
    );

    let restored = w.svc.person_restore(person).await.unwrap();
    assert!(!restored.affiliations[0].person.archived);
    let patch = serde_json::from_value(json!({ "first_name": "" })).unwrap();
    let renamed = w
        .svc
        .person_update(person, &patch, restored.updated_at)
        .await
        .unwrap();
    assert_eq!(renamed.affiliations[0].person.display_name, "Dupont");
    let restored = w.svc.company_restore(company).await.unwrap();
    assert_eq!(restored.affiliations[0].person.display_name, "Dupont");
    let patch = serde_json::from_value(json!({ "name": "ACME SAS" })).unwrap();
    let renamed = w
        .svc
        .company_update(company, &patch, restored.updated_at)
        .await
        .unwrap();
    assert_eq!(renamed.affiliations[0].company.display_name, "ACME SAS");
}

#[tokio::test]
async fn affiliations_have_a_stable_order() {
    let w = World::new().await;
    let role = w.role("Gérant").await;
    let person = w.person("Jeanne", "Dupont").await.id;
    // (company, start, end), in the wanted order; written in reverse.
    let wanted = [
        ("Zeta", Some("2025-01-01"), None),
        ("alpha", Some("2024-01-01"), None),
        ("Éclair", Some("2024-01-01"), None),
        ("Foxtrot", Some("2024-01-01"), Some("2030-01-01")),
        ("Alpha 2", None, None),
        ("Beta", None, None),
        ("Yankee", Some("2023-01-01"), Some("2023-12-31")),
        ("Able", None, Some("2020-01-01")),
    ];
    for (name, start, end) in wanted.iter().rev() {
        let company = w.company(name).await.id;
        w.create((person, company, role), period(*start, *end))
            .await
            .unwrap();
    }
    let shown: Vec<String> = w
        .of_person(person)
        .await
        .into_iter()
        .map(|l| l.company.display_name)
        .collect();
    assert_eq!(shown, wanted.map(|(name, ..)| name));

    // Persons go by last name, as in their list; the same person twice by the id of the link.
    let company = w.company("ACME").await.id;
    let mut ids = Vec::new();
    for (first, last) in [("Anne", "Zola"), ("Zoé", "Abel")] {
        let person = w.person(first, last).await.id;
        for role in ["Gérant", "Associé"] {
            let parts = (person, company, w.role(role).await);
            ids.push(w.create(parts, json!({})).await.unwrap().id);
        }
    }
    let mut last: Vec<Id> = ids.split_off(2);
    last.sort();
    ids.sort();
    last.append(&mut ids);
    let shown: Vec<Id> = w.of_company(company).await.iter().map(|l| l.id).collect();
    assert_eq!(shown, last);
}

#[tokio::test]
async fn list_rows_name_the_other_side_once() {
    let w = World::new().await;
    let (gerant, associate) = (w.role("Gérant").await, w.role("Associé").await);
    let abel = w.person("Zoé", "Abel").await.id;
    let zola = w.person("Anne", "Zola").await.id;
    let acme = w.company("ACME").await.id;
    let twin = w.company("ACME").await.id;
    let beta = w.company("Bêta").await.id;
    let ended = json!({ "end_date": "2020-01-01" });
    for (parts, fields) in [
        ((abel, beta, gerant), json!({})),
        // Two roles, then another company of the same name.
        ((abel, acme, gerant), json!({})),
        ((abel, acme, associate), json!({})),
        ((abel, twin, gerant), json!({})),
        ((zola, acme, gerant), json!({})),
        ((zola, beta, gerant), ended),
    ] {
        w.create(parts, fields).await.unwrap();
    }
    w.svc.company_archive(beta).await.unwrap();
    w.svc.person_archive(zola).await.unwrap();

    assert_eq!(
        w.listed_companies().await,
        [vec!["ACME", "Bêta"], vec!["ACME"]]
    );
    let mut persons = w.listed_persons().await;
    persons.sort();
    assert_eq!(
        persons,
        [
            vec!["Zoé Abel"],
            vec!["Zoé Abel"],
            vec!["Zoé Abel", "Anne Zola"]
        ]
    );
}

// --- hard delete --------------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_link_refuses_the_hard_delete_and_its_diffs_go_with_either_side() {
    for from_company in [false, true] {
        let w = World::new().await;
        let parts @ (person, company, role) = w.parts().await;
        let delete = async || {
            if from_company {
                w.svc.company_delete(company).await
            } else {
                w.svc.person_delete(person).await
            }
        };
        let linked = CoreError::Conflict {
            key: if from_company {
                "company.has_linked_data"
            } else {
                "person.has_linked_data"
            },
        };

        // One link removed long ago, one changed, and one between two others.
        let old = w
            .create(parts, period(Some("2001-02-03"), Some("2002-02-03")))
            .await
            .unwrap();
        w.svc.affiliation_delete(old.id).await.unwrap();
        let link = w
            .create(parts, period(Some("2011-02-03"), None))
            .await
            .unwrap();
        let link = w
            .update(&link, json!({ "end_date": "2012-02-03" }))
            .await
            .unwrap();
        let bystanders = (
            w.person("Paul", "Martin").await.id,
            w.company("Autre").await.id,
            role,
        );
        let other = w.create(bystanders, json!({})).await.unwrap();

        let before = w.f.dump().await;
        assert_eq!(delete().await, Err(linked));
        assert_eq!(w.f.dump().await, before);

        w.svc.affiliation_delete(link.id).await.unwrap();
        delete().await.unwrap();

        let ours = [old.id, link.id].map(|id| id.to_string());
        let log = w.f.log().await;
        let rows: Vec<&Log> = log.iter().filter(|l| ours.contains(&l.id)).collect();
        assert_eq!(rows.len(), 2 + 3);
        assert!(rows.iter().all(|l| l.before.is_none() && l.after.is_none()));
        let dump = w.f.dump().await;
        for value in ["2001-02-03", "2002-02-03", "2011-02-03", "2012-02-03"] {
            assert!(!dump.contains(value), "{value}");
        }
        let gone = if from_company { company } else { person };
        assert!(!dump.contains(&gone.to_string()));
        let kept = log.iter().find(|l| l.id == other.id.to_string()).unwrap();
        assert!(kept.after.is_some());
    }
}

#[tokio::test]
async fn a_role_in_use_is_not_deleted() {
    let w = World::new().await;
    let (person, company, _) = w.parts().await;
    let role = w.role("Associé").await;
    let link = w.create((person, company, role), json!({})).await.unwrap();
    let in_use = CoreError::Conflict { key: "ref.in_use" };
    assert_eq!(w.refs.delete(role).await, Err(in_use));
    w.svc.affiliation_delete(link.id).await.unwrap();
    w.refs.delete(role).await.unwrap();
}

// --- privacy ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let w = World::new().await;
    let person = w.person("SECRET", "SECRET").await.id;
    let company = w.company("SECRET").await.id;
    let role = RefCreate {
        list: RefList::AffiliationRole,
        label: "SECRET".into(),
        color: RefColor::Pin,
        semantic: None,
        code: None,
    };
    let role = w.refs.create(&role).await.unwrap().id;
    let parts = (person, company, role);

    let fields =
        json!({ "start_date": "1980-02-29", "end_date": "1981-02-28", "is_primary_contact": true });
    let create = input(parts, fields.clone());
    let patch: AffiliationPatch = serde_json::from_value(fields.clone()).unwrap();
    let mut shown = format!("{create:?} {patch:?}");
    let link = w.create(parts, fields.clone()).await.unwrap();
    shown += &format!(
        "{link:?} {:?} {:?} {:?}",
        link.person, link.company, link.role
    );
    let persons = w.svc.person_list(&PersonListFilter::default()).await;
    let companies = w.svc.company_list(&CompanyListFilter::default()).await;
    shown += &format!("{:?} {:?}", persons.unwrap(), companies.unwrap());
    for refused in [
        w.create(parts, fields).await,
        w.create(parts, json!({ "end_date": "1980-12-31" })).await,
        w.create(parts, json!({ "start_date": "SECRET" })).await,
        w.update(&link, json!({ "end_date": "1980-01-01" })).await,
    ] {
        let error = refused.unwrap_err();
        shown += &format!("{error} {error:?}");
    }
    for value in ["SECRET", "1980-02-29", "1981-02-28"] {
        assert!(!shown.contains(value), "{shown}");
    }
    assert!(shown.contains(&link.id.to_string()));
}
