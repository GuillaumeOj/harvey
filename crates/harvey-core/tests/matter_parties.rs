//! The parties of `MatterService` on a temporary database (#71): the rules of `api-contract.md`, the order, what persons
//! and companies show, the audit rows, and the hard delete with the real `LINKED_DATA`.

mod common;

use common::contacts::{Fixture, Log, STALE, conflict, mention_doc, text_doc, with};
use common::{T0, ref_value};
use harvey_core::contacts::{Client, Company, ContactService, Person};
use harvey_core::matters::{
    Matter, MatterParty, MatterPartyCreate, MatterPartyPatch, MatterRole, MatterService, PartyKind,
};
use harvey_core::reference::{RefList, ReferenceService};
use harvey_core::{Actor, CoreError, Id, UtcInstant};
use serde_json::{Value, json};

const NO_PARTY: CoreError = not_found("matter_party");
const DUPLICATE: CoreError = conflict("party.duplicate");
const OWNER_REQUIRED: CoreError = invalid("person_id", "party.owner_required");

const fn not_found(entity: &'static str) -> CoreError {
    CoreError::NotFound { entity }
}

const fn invalid(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

/// The seeded lists, and the services over the real linked-data registry (that of [`Fixture`] is a test one).
struct World {
    f: Fixture,
    contacts: ContactService,
    matters: MatterService,
    refs: ReferenceService,
    client: Client,
}

impl World {
    async fn new() -> Self {
        let f = Fixture::seeded().await;
        let contacts = ContactService::new(f.ctx.clone());
        let input = json!({ "stage": "client", "new_person": { "last_name": "Client" } });
        let input = serde_json::from_value(input).unwrap();
        Self {
            client: contacts.client_create(input).await.unwrap(),
            contacts,
            matters: MatterService::new(f.ctx.clone()),
            refs: f.refs(),
            f,
        }
    }

    async fn role(&self, label: &str) -> Id {
        ref_value(&self.refs, RefList::PartyRole, label).await.id
    }

    async fn person(&self, first_name: &str, last_name: &str) -> Person {
        let input = json!({ "first_name": first_name, "last_name": last_name });
        let input = serde_json::from_value(input).unwrap();
        self.contacts.person_create(input).await.unwrap()
    }

    async fn company(&self, name: &str) -> Company {
        let input = serde_json::from_value(json!({ "name": name })).unwrap();
        self.contacts.company_create(input).await.unwrap()
    }

    async fn matter(&self, fields: Value) -> Matter {
        let base = json!({ "client_id": self.client.id, "title": "Divorce" });
        let input = serde_json::from_value(with(base, fields)).unwrap();
        self.matters.create(input).await.unwrap()
    }

    async fn add(&self, matter: Id, fields: Value) -> Result<MatterParty, CoreError> {
        self.matters.party_add(matter, input(fields)).await
    }

    async fn update(&self, party: &MatterParty, fields: Value) -> Result<MatterParty, CoreError> {
        let patch: MatterPartyPatch = serde_json::from_value(fields).unwrap();
        self.matters
            .party_update(party.id, &patch, party.updated_at)
            .await
    }

    async fn list(&self, matter: Id) -> Vec<MatterParty> {
        self.matters.party_list(matter).await.unwrap()
    }

    async fn log_len(&self) -> usize {
        self.f.log().await.len()
    }

    /// Moves the clock on by one second.
    fn tick(&self) {
        let now = self.f.ctx.clock().now().as_millisecond();
        self.f
            .clock
            .set(UtcInstant::from_millisecond_unchecked(now + 1000));
    }
}

fn input(fields: Value) -> MatterPartyCreate {
    serde_json::from_value(fields).unwrap()
}

/// The owner columns of `party`, as set or not.
fn owner_of(party: &MatterParty) -> (PartyKind, Option<Id>, Option<Id>, &str) {
    (
        party.kind,
        party.person_id,
        party.company_id,
        &party.display_name,
    )
}

// --- each kind ----------------------------------------------------------------------------------------------------

#[tokio::test]
async fn each_kind_is_added_listed_changed_and_removed() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let (person, company) = (
        w.person("Jeanne", "Dupont").await.id,
        w.company("ACME").await.id,
    );
    let role = w.role("Témoin").await;
    for (owner, want) in [
        (
            json!({ "person_id": person }),
            (PartyKind::Person, Some(person), None, "Jeanne Dupont"),
        ),
        (
            json!({ "company_id": company }),
            (PartyKind::Company, None, Some(company), "ACME"),
        ),
        (
            json!({ "free_name": "  Tribunal de Lyon " }),
            (PartyKind::Free, None, None, "Tribunal de Lyon"),
        ),
    ] {
        let skip = w.log_len().await;
        let fields = json!({
            "role_id": role, "court": " TJ de Lyon ", "chamber": "2e", "case_number": "24/01234",
            "other_references": " ", "notes": text_doc("Corps"),
        });
        let party = w.add(matter, with(owner, fields)).await.unwrap();
        assert_eq!(owner_of(&party), want);
        assert_eq!((party.matter_id, party.position), (matter, 0));
        assert!(!party.archived);
        assert_eq!((party.role.id, party.role.semantic), (role, None));
        assert!(party.role.active);
        assert_eq!(party.court.as_deref(), Some("TJ de Lyon"));
        assert_eq!(party.chamber.as_deref(), Some("2e"));
        assert_eq!(party.case_number.as_deref(), Some("24/01234"));
        assert_eq!(party.other_references, None, "a blank text is none");
        assert!(party.notes.is_some());
        assert_eq!(party.created_at, party.updated_at);
        assert!(w.list(matter).await == [party.clone()]);

        w.tick();
        let clear = json!({ "court": "", "notes": [], "other_references": "P. 24" });
        let changed = w.update(&party, clear).await.unwrap();
        assert_eq!(owner_of(&changed), want, "the owner stays");
        assert_eq!((&changed.court, &changed.notes), (&None, &None));
        assert_eq!(changed.other_references.as_deref(), Some("P. 24"));
        assert_eq!(changed.chamber, party.chamber, "left out is unchanged");
        assert!(changed.updated_at > party.updated_at);
        assert!(w.list(matter).await == [changed.clone()]);

        w.matters.party_remove(party.id).await.unwrap();
        assert!(w.list(matter).await.is_empty());
        assert_eq!(w.matters.party_remove(party.id).await, Err(NO_PARTY));
        assert_eq!(w.update(&changed, json!({})).await.err(), Some(NO_PARTY));

        let log = w.f.log().await.split_off(skip);
        let what: Vec<&str> = log.iter().map(|l| l.what.as_str()).collect();
        assert_eq!(
            what,
            [
                "matter_party create",
                "matter_party update",
                "matter_party delete"
            ]
        );
        assert!(log.iter().all(|l| l.id == party.id.to_string()));
        let created = log[0].after.as_ref().unwrap();
        assert!(log[0].before.is_none());
        assert_eq!(created["person_id"], json!(want.1));
        assert_eq!(created["company_id"], json!(want.2));
        assert_eq!(created["case_number"], "24/01234");
        // Every column but `notes_text`, which the app does not log.
        assert_eq!(created.as_object().unwrap().len(), 16);
        let (before, after) = (log[1].before.as_ref(), log[1].after.as_ref());
        assert_eq!(before.unwrap()["court"], "TJ de Lyon");
        assert_eq!(after.unwrap()["court"], Value::Null);
        let removed = log[2].before.as_ref().unwrap();
        assert!(log[2].after.is_none());
        assert_eq!(removed["other_references"], "P. 24");
    }
}

#[tokio::test]
async fn a_change_of_kind_leaves_one_owner() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let role = w.role("Témoin").await;
    let person = w.person("Jeanne", "Dupont").await.id;
    let company = w.company("ACME").await.id;
    let kinds = [
        (
            json!({ "person_id": person }),
            (PartyKind::Person, Some(person), None, "Jeanne Dupont"),
        ),
        (
            json!({ "company_id": company }),
            (PartyKind::Company, None, Some(company), "ACME"),
        ),
        (
            json!({ "free_name": "X" }),
            (PartyKind::Free, None, None, "X"),
        ),
    ];
    for (from, (first, _)) in kinds.iter().enumerate() {
        for (to, (second, want)) in kinds.iter().enumerate() {
            if from == to {
                continue;
            }
            let fields = with(first.clone(), json!({ "role_id": role, "court": "TJ" }));
            let party = w.add(matter, fields).await.unwrap();
            let party = w.update(&party, second.clone()).await.unwrap();
            assert_eq!(owner_of(&party), *want, "{first} to {second}");
            assert_eq!(party.court.as_deref(), Some("TJ"));
            let log = w.f.log().await;
            let after = log.last().unwrap().after.as_ref().unwrap();
            let set = ["person_id", "company_id", "free_name"]
                .iter()
                .filter(|column| after.get(**column).is_some_and(|v| !v.is_null()))
                .count();
            assert_eq!(set, 1, "{after}");
            w.matters.party_remove(party.id).await.unwrap();
        }
    }
}

// --- validation ---------------------------------------------------------------------------------------------------

#[tokio::test]
async fn rules_in_the_order_of_the_contract() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let person = w.person("Jeanne", "Dupont").await.id;
    let role = w.role("Témoin").await;
    let note = w.refs.list(RefList::NoteType).await.unwrap()[0].id;
    let inactive = w.role("Expert").await;
    w.refs.deactivate(inactive, false).await.unwrap();
    let unknown = Id::new();
    let long = "é".repeat(201);

    // Each row breaks its own rule and, as far as it can, every later one: a fix is applied on top of the one before.
    let broken = json!({
        "person_id": unknown, "company_id": unknown, "free_name": " ", "role_id": unknown, "court": long,
        "chamber": long, "case_number": long, "other_references": "é".repeat(501), "notes": { "x": 1 },
    });
    let steps = [
        (json!({}), OWNER_REQUIRED),
        (json!({ "free_name": null }), OWNER_REQUIRED),
        (
            json!({ "person_id": null, "company_id": null, "free_name": " " }),
            invalid("free_name", "party.free_name_required"),
        ),
        (
            json!({ "free_name": long }),
            invalid("free_name", "party.too_long"),
        ),
        (
            json!({ "free_name": null, "company_id": unknown }),
            not_found("company"),
        ),
        (
            json!({ "company_id": null, "person_id": unknown }),
            not_found("person"),
        ),
        (json!({ "person_id": person }), not_found("ref_value")),
        (
            json!({ "role_id": note }),
            invalid("role_id", "ref.wrong_list"),
        ),
        (
            json!({ "role_id": inactive }),
            invalid("role_id", "ref.inactive"),
        ),
        (
            json!({ "role_id": role }),
            invalid("court", "party.too_long"),
        ),
        (
            json!({ "court": "é".repeat(200) }),
            invalid("chamber", "party.too_long"),
        ),
        (
            json!({ "chamber": "é".repeat(200) }),
            invalid("case_number", "party.too_long"),
        ),
        (
            json!({ "case_number": "é".repeat(200) }),
            invalid("other_references", "party.too_long"),
        ),
        (
            json!({ "other_references": "é".repeat(500) }),
            invalid("notes", "rich_text.invalid_json"),
        ),
    ];

    let free = json!({ "free_name": "é".repeat(200), "role_id": role });
    let stored = w.add(matter, free).await.unwrap();
    let skip = w.log_len().await;
    let mut fields = broken.clone();
    for (fix, error) in &steps {
        fields = with(fields, fix.clone());
        let added = w.add(matter, fields.clone()).await;
        assert_eq!(added.err(), Some(*error), "add, {fix}");
        let updated = w.update(&stored, fields.clone()).await;
        assert_eq!(updated.err(), Some(*error), "update, {fix}");
    }
    assert_eq!(w.log_len().await, skip);
    assert!(w.list(matter).await == [stored.clone()]);

    // The record comes first, then its version.
    let add = w.add(unknown, broken.clone()).await;
    assert_eq!(add.err(), Some(not_found("matter")));
    let list = w.matters.party_list(unknown).await;
    assert_eq!(list.err(), Some(not_found("matter")));
    let patch: MatterPartyPatch = serde_json::from_value(broken).unwrap();
    let update = w.matters.party_update(unknown, &patch, T0).await;
    assert_eq!(update.err(), Some(NO_PARTY));
    w.tick();
    w.update(&stored, json!({ "court": "TJ" })).await.unwrap();
    let stale = w
        .matters
        .party_update(stored.id, &patch, stored.updated_at)
        .await;
    assert_eq!(stale.err(), Some(STALE));

    // No owner at all: required on a new party only.
    let none = w.add(matter, json!({ "role_id": role })).await;
    assert_eq!(none.err(), Some(OWNER_REQUIRED));
    // The last step repaired.
    let fixed = with(fields, json!({ "notes": text_doc("N") }));
    w.add(matter, fixed).await.unwrap();
}

#[tokio::test]
async fn a_contact_has_a_role_once_on_a_matter() {
    let w = World::new().await;
    let (matter, other) = (w.matter(json!({})).await.id, w.matter(json!({})).await.id);
    let (role, second) = (w.role("Témoin").await, w.role("Expert").await);
    for (owner, replacement) in [
        (
            json!({ "person_id": w.person("Jeanne", "Dupont").await.id }),
            json!({ "person_id": w.person("Paul", "Martin").await.id }),
        ),
        (
            json!({ "company_id": w.company("ACME").await.id }),
            json!({ "company_id": w.company("Autre").await.id }),
        ),
    ] {
        let with_role = |owner: &Value, role: Id| with(owner.clone(), json!({ "role_id": role }));
        let first = w.add(matter, with_role(&owner, role)).await.unwrap();
        let skip = w.log_len().await;
        let twice = w.add(matter, with_role(&owner, role)).await;
        assert_eq!(twice.err(), Some(DUPLICATE));
        assert_eq!(w.log_len().await, skip);

        // Another role, another matter and another contact pass.
        let by_role = w.add(matter, with_role(&owner, second)).await.unwrap();
        w.add(other, with_role(&owner, role)).await.unwrap();
        let by_owner = w.add(matter, with_role(&replacement, role)).await.unwrap();

        let skip = w.log_len().await;
        let taken = w.update(&by_role, json!({ "role_id": role })).await;
        assert_eq!(taken.err(), Some(DUPLICATE));
        let taken = w.update(&by_owner, owner.clone()).await;
        assert_eq!(taken.err(), Some(DUPLICATE));
        assert_eq!(w.log_len().await, skip);

        // Not with itself.
        let same = with(with_role(&owner, role), json!({ "court": "TJ" }));
        assert!(w.update(&first, same).await.is_ok());
    }
    let free = json!({ "free_name": "Témoin", "role_id": role });
    w.add(matter, free.clone()).await.unwrap();
    w.add(matter, free).await.unwrap();
}

#[tokio::test]
async fn a_deactivated_role_is_kept_but_not_chosen() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let (role, other) = (w.role("Témoin").await, w.role("Expert").await);
    let fields = json!({ "free_name": "X", "role_id": role });
    let party = w.add(matter, fields.clone()).await.unwrap();
    assert_eq!(w.refs.delete(role).await, Err(conflict("ref.in_use")));
    w.refs.deactivate(role, false).await.unwrap();

    let patch = json!({ "role_id": role, "court": "TJ" });
    let party = w.update(&party, patch).await.unwrap();
    assert!(!party.role.active);
    assert!(!w.list(matter).await[0].role.active);
    let party = w.update(&party, json!({ "role_id": other })).await.unwrap();
    let inactive = Some(invalid("role_id", "ref.inactive"));
    let back = w.update(&party, json!({ "role_id": role })).await;
    assert_eq!(back.err(), inactive);
    assert_eq!(w.add(matter, fields).await.err(), inactive);
    // Free again once no party has it.
    w.refs.delete(role).await.unwrap();
}

// --- order and versions -------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_new_party_goes_last_and_a_removal_leaves_a_gap() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let role = w.role("Témoin").await;
    let free = |name: &str| json!({ "free_name": name, "role_id": role });
    let order = async || {
        let parties = w.list(matter).await;
        parties
            .into_iter()
            .map(|p| (p.position, p.display_name))
            .collect::<Vec<_>>()
    };
    let at = |position: u32, name: &str| (position, name.to_owned());

    w.add(matter, free("C")).await.unwrap();
    let middle = w.add(matter, free("B")).await.unwrap();
    w.add(matter, free("A")).await.unwrap();
    assert_eq!(order().await, [at(0, "C"), at(1, "B"), at(2, "A")]);
    w.matters.party_remove(middle.id).await.unwrap();
    assert_eq!(order().await, [at(0, "C"), at(2, "A")]);
    w.add(matter, free("B")).await.unwrap();
    assert_eq!(order().await, [at(0, "C"), at(2, "A"), at(3, "B")]);
}

#[tokio::test]
async fn a_stale_version_is_refused_and_a_no_op_writes_nothing() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await;
    let person = w.person("Jeanne", "Dupont").await;
    let role = w.role("Témoin").await;
    let fields = json!({ "person_id": person.id, "role_id": role, "notes": text_doc("Avant") });
    let party = w.add(matter.id, fields).await.unwrap();
    w.tick();
    let patch = json!({ "court": " TJ ", "notes": text_doc("Après") });
    let changed = w.update(&party, patch.clone()).await.unwrap();

    let skip = w.log_len().await;
    w.tick();
    let stale = w
        .update(&party, json!({ "notes": text_doc("Perdu") }))
        .await;
    assert_eq!(stale.err(), Some(STALE));
    // The same again: the notes as they came back, since a block sent without an id gets a new one.
    let again = with(patch, json!({ "notes": changed.notes }));
    assert!(w.update(&changed, again).await.unwrap() == changed);
    assert!(w.update(&changed, json!({})).await.unwrap() == changed);
    assert!(w.list(matter.id).await == [changed.clone()]);
    assert_eq!(w.log_len().await, skip);

    w.matters.party_remove(changed.id).await.unwrap();
    let matter_now = w.matters.get(matter.id).await.unwrap();
    assert!(matter_now == matter, "its version does not move");
    let person_now = w.contacts.person_get(person.id).await.unwrap();
    assert!(person_now == person);
}

// --- archives and roles -------------------------------------------------------------------------------------------

#[tokio::test]
async fn archived_records_are_accepted_and_flagged() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let role = w.role("Témoin").await;
    let person = w.person("Jeanne", "Dupont").await.id;
    let company = w.company("ACME").await.id;
    w.matters.archive(matter).await.unwrap();
    w.contacts.person_archive(person).await.unwrap();
    w.contacts.company_archive(company).await.unwrap();

    let fields = json!({ "person_id": person, "role_id": role });
    let first = w.add(matter, fields).await.unwrap();
    assert!(first.archived);
    let fields = json!({ "free_name": "X", "role_id": role });
    let second = w.add(matter, fields).await.unwrap();
    assert!(!second.archived);
    let second = w.update(&second, json!({ "company_id": company })).await;
    assert!(second.unwrap().archived);
    w.contacts.person_restore(person).await.unwrap();
    let flags: Vec<bool> = w.list(matter).await.iter().map(|p| p.archived).collect();
    assert_eq!(flags, [false, true]);
    w.matters.party_remove(first.id).await.unwrap();
}

#[tokio::test]
async fn contacts_show_their_roles_in_matters() {
    for is_company in [false, true] {
        let w = World::new().await;
        let (id, column) = if is_company {
            (w.company("ACME").await.id, "company_id")
        } else {
            (w.person("Jeanne", "Dupont").await.id, "person_id")
        };
        let roles = async || {
            if is_company {
                w.contacts.company_get(id).await.unwrap().matter_roles
            } else {
                w.contacts.person_get(id).await.unwrap().matter_roles
            }
        };
        assert!(roles().await.is_empty());
        let (witness, expert) = (w.role("Témoin").await, w.role("Expert").await);
        let dated =
            |date: &str, reference: &str| json!({ "opened_date": date, "reference": reference });
        // Created out of order; the archived one is the latest opened.
        let archived = w.matter(dated("2026-03-01", "Z")).await.id;
        let old = w.matter(dated("2024-01-01", "A")).await.id;
        let b = w.matter(dated("2025-01-01", "B")).await.id;
        let a = w.matter(dated("2025-01-01", "AA")).await.id;
        let unrelated = w.matter(dated("2026-01-01", "U")).await.id;
        for (matter, role) in [
            (archived, witness),
            (old, witness),
            (b, expert),
            (b, witness),
            (a, witness),
        ] {
            let fields = with(json!({ "role_id": role }), json!({ column: id }));
            w.add(matter, fields).await.unwrap();
        }
        let free = json!({ "free_name": "X", "role_id": witness });
        w.add(unrelated, free).await.unwrap();
        w.matters.archive(archived).await.unwrap();

        let shown = roles().await;
        let lines: Vec<(Id, &str, &str, bool)> = shown
            .iter()
            .map(|r: &MatterRole| {
                (
                    r.matter_id,
                    r.reference.as_str(),
                    r.role.label.as_str(),
                    r.archived,
                )
            })
            .collect();
        assert_eq!(
            lines,
            [
                (a, "AA", "Témoin", false),
                (b, "B", "Expert", false),
                (b, "B", "Témoin", false),
                (old, "A", "Témoin", false),
                (archived, "Z", "Témoin", true),
            ]
        );
        assert!(shown.iter().all(|r| r.title == "Divorce"));
        assert_ne!(shown[1].party_id, shown[2].party_id);

        // Every method that returns the record has them.
        let all = if is_company {
            let c = &w.contacts;
            let now = c.company_get(id).await.unwrap().updated_at;
            let patch = serde_json::from_value(json!({ "legal_form": "SAS" })).unwrap();
            [
                c.company_update(id, &patch, now).await.unwrap(),
                c.company_archive(id).await.unwrap(),
                c.company_restore(id).await.unwrap(),
            ]
            .map(|c| c.matter_roles)
        } else {
            let c = &w.contacts;
            let now = c.person_get(id).await.unwrap().updated_at;
            let patch = serde_json::from_value(json!({ "profession": "Juge" })).unwrap();
            [
                c.person_update(id, &patch, now).await.unwrap(),
                c.person_archive(id).await.unwrap(),
                c.person_restore(id).await.unwrap(),
            ]
            .map(|p| p.matter_roles)
        };
        assert!(all.iter().all(|roles| *roles == shown));
    }
}

#[tokio::test]
async fn the_client_of_a_matter_is_not_a_party_of_it() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let person = w.client.contact.id;
    let shown = w.contacts.person_get(person).await.unwrap();
    assert!(shown.matter_roles.is_empty());
    let fields = json!({ "person_id": person, "role_id": w.role("Demandeur").await });
    w.add(matter, fields).await.unwrap();
    let shown = w.contacts.person_get(person).await.unwrap();
    assert_eq!(shown.matter_roles.len(), 1);
    let linked = Err(conflict("person.has_linked_data"));
    assert_eq!(w.contacts.person_delete(person).await, linked);
}

// --- hard delete --------------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_party_refuses_the_hard_delete_and_its_diffs_go_with_the_contact() {
    for is_company in [false, true] {
        let w = World::new().await;
        let matter = w.matter(json!({})).await.id;
        let role = w.role("Prévenu / mis en cause").await;
        let (id, owner, linked) = if is_company {
            let id = w.company("ACME").await.id;
            (id, json!({ "company_id": id }), "company.has_linked_data")
        } else {
            let id = w.person("Jeanne", "Dupont").await.id;
            (id, json!({ "person_id": id }), "person.has_linked_data")
        };
        let delete = async || {
            if is_company {
                w.contacts.company_delete(id).await
            } else {
                w.contacts.person_delete(id).await
            }
        };
        let fields = |court: &str| json!({ "role_id": role, "court": court });
        let ours = |court: &str| with(owner.clone(), fields(court));
        let free = |court: &str| with(json!({ "free_name": "Libre" }), fields(court));

        // One removed, one that went to another owner, and one that only had them for a while: its `create` and its
        // `delete` rows never name them.
        let other = w.matter(json!({})).await.id;
        let removed = w.add(other, ours("COURT-1")).await.unwrap();
        let replaced = w.add(matter, free("COURT-0")).await.unwrap();
        let replaced = w.update(&replaced, owner.clone()).await.unwrap();
        let passing = w.add(matter, free("COURT-2")).await.unwrap();
        let bystander = w.add(matter, free("COURT-3")).await.unwrap();

        let refused = async || {
            let before = w.f.dump().await;
            assert_eq!(delete().await, Err(conflict(linked)));
            assert_eq!(w.f.dump().await, before);
        };
        refused().await;
        w.matters.party_remove(removed.id).await.unwrap();
        refused().await;
        let replaced = w.update(&replaced, json!({ "free_name": "Autre" })).await;
        let replaced = replaced.unwrap();
        let passing = w.update(&passing, owner.clone()).await.unwrap();
        refused().await;
        let passing = w.update(&passing, json!({ "free_name": "Tiers" })).await;
        let passing = passing.unwrap();
        w.matters.party_remove(passing.id).await.unwrap();
        delete().await.unwrap();

        let gone = [removed.id, replaced.id, passing.id].map(|id| id.to_string());
        let log = w.f.log().await;
        let rows: Vec<&Log> = log.iter().filter(|l| gone.contains(&l.id)).collect();
        assert_eq!(rows.len(), 2 + 3 + 4);
        assert!(rows.iter().all(|l| l.before.is_none() && l.after.is_none()));
        assert!(!w.f.dump().await.contains(&id.to_string()));
        let kept = log.iter().find(|l| l.id == bystander.id.to_string());
        assert!(kept.unwrap().after.is_some());
        // The party that has another owner today is still there.
        let names: Vec<String> = w
            .list(matter)
            .await
            .into_iter()
            .map(|p| p.display_name)
            .collect();
        assert_eq!(names, ["Autre", "Libre"]);
    }
}

#[tokio::test]
async fn a_mention_in_the_notes_of_a_party_is_redacted() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let person = w.person("Jeanne", "Dupont").await.id;
    let notes = mention_doc("person", person, "Jeanne Dupont");
    let fields = json!({ "free_name": "X", "role_id": w.role("Témoin").await, "notes": notes });
    w.add(matter, fields).await.unwrap();
    w.contacts.person_delete(person).await.unwrap();
    let notes = w.list(matter).await.remove(0).notes.unwrap();
    let notes = notes.0.to_string();
    assert!(notes.contains("élément supprimé"), "{notes}");
    assert!(!notes.contains("Dupont"), "{notes}");
}

// --- audit and privacy --------------------------------------------------------------------------------------------

#[tokio::test]
async fn only_the_app_removes_and_changes_carry_the_source_of_their_actor() {
    let w = World::new().await;
    let matter = w.matter(json!({})).await.id;
    let mcp = MatterService::new(w.f.ctx.with_actor(Actor::mcp()));
    let fields = json!({
        "free_name": "X", "role_id": w.role("Témoin").await, "notes": text_doc("Corps"),
    });
    let party = mcp.party_add(matter, input(fields)).await.unwrap();
    let denied = CoreError::PermissionDenied {
        resource: "matter_party",
    };
    assert_eq!(mcp.party_remove(party.id).await, Err(denied));
    assert_eq!(w.list(matter).await.len(), 1);
    let party = w.update(&party, json!({ "court": "TJ" })).await.unwrap();
    let patch = serde_json::from_value(json!({ "court": "CA" })).unwrap();
    mcp.party_update(party.id, &patch, party.updated_at)
        .await
        .unwrap();
    w.matters.party_remove(party.id).await.unwrap();

    let sources: Vec<String> = w
        .f
        .ctx
        .read(|c| {
            Box::pin(async move {
                let sql = "SELECT action || ' ' || source FROM change_log WHERE entity = 'matter_party' ORDER BY id";
                Ok(sqlx::query_scalar(sql).fetch_all(c).await?)
            })
        })
        .await
        .unwrap();
    assert_eq!(
        sources,
        ["create mcp", "update app", "update mcp", "delete app"]
    );
    // An undo of a change made by Claude needs the whole text.
    let log = w.f.log().await;
    let created = log.iter().find(|l| l.what == "matter_party create");
    assert_eq!(
        created.unwrap().after.as_ref().unwrap()["notes_text"],
        "Corps"
    );
}

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let w = World::new().await;
    let matter = w
        .matter(json!({ "title": "SECRET", "reference": "SECRET" }))
        .await
        .id;
    let person = w.person("SECRET", "SECRET").await.id;
    let company = w.company("SECRET").await.id;
    let role = w.f.add_value(RefList::PartyRole, "SECRET", None).await;
    let texts = json!({
        "role_id": role, "court": "SECRET", "chamber": "SECRET", "case_number": "SECRET",
        "other_references": "SECRET", "notes": text_doc("SECRET"),
    });
    let mut shown = String::new();
    let mut last = None;
    for owner in [
        json!({ "person_id": person }),
        json!({ "company_id": company }),
        json!({ "free_name": "SECRET" }),
    ] {
        let fields = with(texts.clone(), owner);
        let create = input(fields.clone());
        shown += &format!("{create:?} {:?} ", MatterPartyPatch::from(create.clone()));
        let party = w.add(matter, fields).await.unwrap();
        shown += &format!("{party:?} {:?} {:?} ", party.role, party.notes);
        assert!(shown.contains(&party.id.to_string()));
        last = Some(party);
    }
    let last = last.unwrap();
    let person_now = w.contacts.person_get(person).await.unwrap();
    let company_now = w.contacts.company_get(company).await.unwrap();
    assert_eq!(person_now.matter_roles.len(), 1);
    shown += &format!(
        "{person_now:?} {company_now:?} {:?}",
        person_now.matter_roles
    );

    let long = "SECRET".repeat(100);
    for bad in [
        json!({ "person_id": person }),
        json!({ "free_name": long }),
        json!({ "court": long }),
        json!({ "chamber": long }),
        json!({ "case_number": long }),
        json!({ "other_references": long }),
        json!({ "notes": { "SECRET": 1 } }),
    ] {
        let error = w.update(&last, bad).await.unwrap_err();
        shown += &format!(" {error} {error:?}");
    }
    assert!(!shown.contains("SECRET"), "{shown}");
}
