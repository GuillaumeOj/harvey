//! The client part of `ContactService` on a temporary database (#57): the rules of `api-contract.md`, the stages, the
//! billing profile, the list and the hard delete.

mod common;

use common::T0;
use common::contacts::{Fixture, STALE, invalid, values};
use harvey_core::contacts::{
    BillingAddress, Client, ClientCreate, ClientListFilter, ClientPatch, ClientSort, ClientStage,
    Company, ContactKind, ContactService, Person, billing_profile,
};
use harvey_core::reference::{
    RefColor, RefCreate, RefList, RefPatch, RefSemantic, RefValue, ReferenceService,
};
use harvey_core::settings::SortDirection;
use harvey_core::{Actor, CoreError, Id};
use serde_json::{Value, json};

const SIREN: &str = "732829320";
const VAT: &str = "FR44732829320";
/// Another valid SIREN.
const OTHER_SIREN: &str = "356000000";

const NO_CLIENT: CoreError = CoreError::NotFound { entity: "client" };
const NO_VALUE: CoreError = CoreError::NotFound {
    entity: "ref_value",
};

const fn conflict(key: &'static str) -> CoreError {
    CoreError::Conflict { key }
}

/// `base` with the fields of `extra`.
fn with(mut base: Value, extra: Value) -> Value {
    let Value::Object(extra) = extra else {
        panic!("not an object")
    };
    base.as_object_mut().unwrap().extend(extra);
    base
}

impl Fixture {
    /// [`Fixture::new`] with the French lists.
    async fn seeded() -> Self {
        let f = Self::new().await;
        f.refs().seed_defaults_if_empty().await.unwrap();
        f
    }

    fn refs(&self) -> ReferenceService {
        ReferenceService::new(self.ctx.clone())
    }

    async fn value(&self, list: RefList, label: &str) -> RefValue {
        let values = self.refs().list(list).await.unwrap();
        values.into_iter().find(|v| v.label == label).unwrap()
    }

    async fn status(&self, label: &str) -> Id {
        self.value(RefList::ProspectStatus, label).await.id
    }

    async fn add_value(&self, list: RefList, label: &str, semantic: Option<RefSemantic>) -> Id {
        let input = RefCreate {
            list,
            label: label.into(),
            color: RefColor::Pin,
            semantic,
            code: None,
        };
        self.refs().create(&input).await.unwrap().id
    }

    async fn make_default(&self, id: Id) {
        let patch = RefPatch {
            is_default: Some(true),
            ..RefPatch::default()
        };
        self.refs().update(id, &patch).await.unwrap();
    }

    async fn person(&self, first_name: &str, last_name: &str) -> Person {
        let input = json!({ "first_name": first_name, "last_name": last_name });
        let input = serde_json::from_value(input).unwrap();
        self.svc.person_create(input).await.unwrap()
    }

    async fn company(&self, fields: Value) -> Company {
        let input = serde_json::from_value(with(json!({ "name": "ACME" }), fields)).unwrap();
        self.svc.company_create(input).await.unwrap()
    }

    async fn create(&self, fields: Value) -> Result<Client, CoreError> {
        let input: ClientCreate = serde_json::from_value(fields).unwrap();
        self.svc.client_create(input).await
    }

    /// A new person, as a prospect with `fields`.
    async fn prospect(&self, fields: Value) -> Result<Client, CoreError> {
        let person = self.person("Jeanne", "Dupont").await;
        let base = json!({ "person_id": person.id, "stage": "prospect" });
        self.create(with(base, fields)).await
    }

    /// A new person, as a client with `fields`.
    async fn client(&self, fields: Value) -> Result<Client, CoreError> {
        self.prospect(with(json!({ "stage": "client" }), fields))
            .await
    }

    async fn update(&self, client: &Client, fields: Value) -> Result<Client, CoreError> {
        let patch: ClientPatch = serde_json::from_value(fields).unwrap();
        self.svc
            .client_update(client.id, &patch, client.updated_at)
            .await
    }

    async fn names(&self, filter: Value) -> Vec<String> {
        let filter: ClientListFilter = serde_json::from_value(filter).unwrap();
        let page = self.svc.client_list(&filter).await.unwrap();
        page.rows.into_iter().map(|r| r.display_name).collect()
    }

    /// Sets the clock to `text`.
    fn at(&self, text: &str) {
        self.clock.set(text.parse().unwrap());
    }
}

// --- creation -----------------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_new_prospect_has_the_defaults() {
    let f = Fixture::seeded().await;
    let person = f.person("Jeanne", "Dupont").await;
    let prospect = f
        .create(json!({ "person_id": person.id, "stage": "prospect" }))
        .await
        .unwrap();
    assert_eq!(prospect.stage, ClientStage::Prospect);
    let contact = &prospect.contact;
    assert_eq!((contact.kind, contact.id), (ContactKind::Person, person.id));
    assert_eq!(contact.display_name, "Jeanne Dupont");
    let status = prospect.prospect_status.as_ref().unwrap();
    assert_eq!((status.label.as_str(), status.active), ("Nouveau", true));
    assert_eq!(status.semantic, Some(RefSemantic::Open));
    assert_eq!(prospect.client_status, None);
    assert_eq!(prospect.converted_at, None);
    assert_eq!(prospect.first_contact_date, Some(f.ctx.clock().today()));
    assert!(!prospect.is_professional && !prospect.mcp_excluded);
    assert_eq!((prospect.created_at, prospect.updated_at), (T0, T0));
    assert_eq!(f.svc.client_get(prospect.id).await.unwrap(), prospect);

    let log = f.log().await;
    let last = log.last().unwrap();
    assert_eq!(last.what, "client create");
    assert_eq!(last.id, prospect.id.to_string());
    let after = last.after.as_ref().unwrap();
    assert_eq!(after["person_id"], json!(person.id));
    assert_eq!(after.as_object().unwrap().len(), 27, "every column");
}

#[tokio::test]
async fn a_new_client_has_the_defaults() {
    let f = Fixture::seeded().await;
    let company = f
        .company(json!({ "siren": SIREN, "vat_number": VAT }))
        .await;
    let client = f
        .create(json!({ "company_id": company.id, "stage": "client" }))
        .await
        .unwrap();
    assert_eq!(client.stage, ClientStage::Client);
    assert_eq!(client.contact.kind, ContactKind::Company);
    assert_eq!(client.contact.display_name, "ACME");
    assert_eq!(client.client_status.as_ref().unwrap().label, "Actif");
    assert_eq!(client.prospect_status, None);
    assert_eq!(client.first_contact_date, None);
    assert_eq!(client.converted_at, None, "it was never a prospect");
    assert!(client.is_professional, "a company");

    // Said otherwise.
    let association = f.company(json!({})).await;
    let client = f
        .create(
            json!({ "company_id": association.id, "stage": "client", "is_professional": false }),
        )
        .await
        .unwrap();
    assert!(!client.is_professional);
    let status = f.value(RefList::ClientStatus, "Inactif").await.id;
    let client = f
        .client(json!({ "client_status_id": status, "first_contact_date": "2020-02-29" }))
        .await
        .unwrap();
    assert_eq!(client.client_status.unwrap().id, status);
    assert_eq!(client.first_contact_date.unwrap().to_string(), "2020-02-29");
}

#[tokio::test]
async fn the_first_contact_is_today_in_local_time() {
    let f = Fixture::seeded().await;
    // Paris is at UTC+2.
    for (now, want) in [
        ("2026-06-30T21:59:59.999Z", "2026-06-30"),
        ("2026-06-30T22:00:00.000Z", "2026-07-01"),
    ] {
        f.at(now);
        let prospect = f.prospect(json!({})).await.unwrap();
        assert_eq!(prospect.first_contact_date.unwrap().to_string(), want);
    }
    let prospect = f.prospect(json!({ "first_contact_date": "" })).await;
    assert_eq!(prospect.unwrap().first_contact_date, None, "cleared");
}

#[tokio::test]
async fn exactly_one_known_contact() {
    let f = Fixture::seeded().await;
    let (person, company) = (f.person("A", "B").await.id, f.company(json!({})).await.id);
    let writes = f.log().await.len();
    let required = invalid("person_id", "client.contact_required");
    for (contact, want) in [
        (json!({}), required),
        (json!({ "person_id": null }), required),
        (
            json!({ "person_id": person, "company_id": company }),
            required,
        ),
        (
            json!({ "person_id": company }),
            CoreError::NotFound { entity: "person" },
        ),
        (
            json!({ "company_id": person }),
            CoreError::NotFound { entity: "company" },
        ),
    ] {
        let input = with(json!({ "stage": "prospect" }), contact);
        assert_eq!(f.create(input).await, Err(want));
    }
    assert_eq!(f.log().await.len(), writes);
}

#[tokio::test]
async fn one_record_per_contact_and_per_short_code() {
    let f = Fixture::seeded().await;
    let person = f.person("Jeanne", "Dupont").await.id;
    let company = f.company(json!({})).await.id;
    let exists = Err(conflict("client.already_exists"));
    let taken = Err(conflict("client.short_code_taken"));

    for (contact, code) in [
        (json!({ "person_id": person }), "AB1"),
        (json!({ "company_id": company }), "AB2"),
    ] {
        let input = with(contact, json!({ "stage": "prospect" }));
        let coded = with(input.clone(), json!({ "short_code": code }));
        let first = f.create(coded).await.unwrap();
        assert_eq!(f.create(input.clone()).await, exists);
        // Said before any rule: this one would also lack a SIREN.
        let professional = json!({ "stage": "client", "is_professional": true });
        assert_eq!(f.create(with(input.clone(), professional)).await, exists);
        f.svc.client_archive(first.id).await.unwrap();
        assert_eq!(f.create(input).await, exists, "archived ones count");
    }

    assert_eq!(f.prospect(json!({ "short_code": " ab1 " })).await, taken);
    let other = f.prospect(json!({ "short_code": "AB3" })).await.unwrap();
    assert_eq!(
        f.update(&other, json!({ "short_code": "ab1" })).await,
        taken
    );
    assert_eq!(f.svc.client_get(other.id).await.unwrap(), other);
    // Freed by its owner.
    let other = f.update(&other, json!({ "short_code": "" })).await.unwrap();
    assert_eq!(other.short_code, None);
    f.prospect(json!({ "short_code": "AB3" })).await.unwrap();
}

#[tokio::test]
async fn the_lists_must_be_seeded() {
    let f = Fixture::new().await;
    assert_eq!(f.prospect(json!({})).await, Err(NO_VALUE));
    assert_eq!(f.client(json!({})).await, Err(NO_VALUE));
}

// --- fields -------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn refused_fields() {
    let f = Fixture::seeded().await;
    let long = |n: usize| "é".repeat(n);
    let address = |field: &str, value: &str| json!({ "billing_address": { field: value } });
    let country = json!({ "billing_address": { "city": "Lyon", "country": "FRA" } });
    let cases = [
        (
            json!({ "first_contact_date": "2026-02-30" }),
            "first_contact_date",
            "client.first_contact_date_invalid",
        ),
        (
            json!({ "first_contact_date": "01/02/2026" }),
            "first_contact_date",
            "client.first_contact_date_invalid",
        ),
        (
            json!({ "short_code": "ABCDEFGHIJK" }),
            "short_code",
            "client.short_code_invalid",
        ),
        (
            json!({ "short_code": "A B" }),
            "short_code",
            "client.short_code_invalid",
        ),
        (
            json!({ "short_code": "É1" }),
            "short_code",
            "client.short_code_invalid",
        ),
        (
            json!({ "billing_name": long(201) }),
            "billing_name",
            "client.too_long",
        ),
        (
            address("line1", &long(201)),
            "billing_address.line1",
            "client.too_long",
        ),
        (
            address("line2", &long(201)),
            "billing_address.line2",
            "client.too_long",
        ),
        (
            address("postal_code", &long(21)),
            "billing_address.postal_code",
            "client.too_long",
        ),
        (
            address("city", &long(101)),
            "billing_address.city",
            "client.too_long",
        ),
        (country, "billing_address.country", "client.country_invalid"),
        (
            json!({ "billing_siren": "732829321" }),
            "billing_siren",
            "client.siren_invalid",
        ),
        (
            json!({ "billing_vat_number": "FR45732829320" }),
            "billing_vat_number",
            "client.vat_number_invalid",
        ),
        (
            json!({ "billing_vat_number": "DE1" }),
            "billing_vat_number",
            "client.vat_number_invalid",
        ),
        (
            json!({ "billing_siren": OTHER_SIREN, "billing_vat_number": VAT }),
            "billing_vat_number",
            "client.vat_siren_mismatch",
        ),
    ];
    let prospect = f.prospect(json!({})).await.unwrap();
    for (fields, field, key) in cases {
        let want = Err(invalid(field, key));
        assert_eq!(f.prospect(fields.clone()).await, want, "create {fields}");
        assert_eq!(f.update(&prospect, fields).await, want, "update");
    }
    assert_eq!(f.svc.client_get(prospect.id).await.unwrap(), prospect);
}

#[tokio::test]
async fn failures_come_in_the_order_of_the_table() {
    let f = Fixture::seeded().await;
    let prospect = f.prospect(json!({})).await.unwrap();
    let area = f.value(RefList::PracticeArea, "Droit fiscal").await.id;
    let source = f.add_value(RefList::ProspectSource, "Ancienne", None).await;
    f.refs().deactivate(source, false).await.unwrap();
    let (converted, lost) = (f.status("Converti").await, f.status("Perdu").await);
    // Each one has every failure after its own; the next removes it.
    let mut fields = json!({
        "stage": "client", "client_status_id": area, "prospect_status_id": converted,
        "source_id": source, "expected_area_id": source, "lost_reason": "", "first_contact_date": "x",
        "short_code": "-", "billing_name": "x".repeat(201),
        "billing_address": { "line1": "x".repeat(201), "country": "x" },
        "billing_siren": "1", "billing_vat_number": "1",
    });
    for (field, key, fix) in [
        (
            "stage",
            "prospect.convert_required",
            json!({ "stage": null }),
        ),
        (
            "client_status_id",
            "client.status_wrong_stage",
            json!({ "client_status_id": null }),
        ),
        (
            "expected_area_id",
            "ref.wrong_list",
            json!({ "expected_area_id": area }),
        ),
        ("source_id", "ref.inactive", json!({ "source_id": null })),
        (
            "prospect_status_id",
            "prospect.convert_required",
            json!({ "prospect_status_id": lost }),
        ),
        (
            "lost_reason",
            "prospect.lost_reason_required",
            json!({ "lost_reason": "x".repeat(501) }),
        ),
        (
            "lost_reason",
            "client.too_long",
            json!({ "lost_reason": "x".repeat(500) }),
        ),
        (
            "first_contact_date",
            "client.first_contact_date_invalid",
            json!({ "first_contact_date": null }),
        ),
        (
            "short_code",
            "client.short_code_invalid",
            json!({ "short_code": null }),
        ),
        (
            "billing_name",
            "client.too_long",
            json!({ "billing_name": null }),
        ),
        (
            "billing_address.line1",
            "client.too_long",
            json!({ "billing_address": { "line1": "x", "country": "x" } }),
        ),
        (
            "billing_address.country",
            "client.country_invalid",
            json!({ "billing_address": null }),
        ),
        (
            "billing_siren",
            "client.siren_invalid",
            json!({ "billing_siren": OTHER_SIREN }),
        ),
        (
            "billing_vat_number",
            "client.vat_number_invalid",
            json!({ "billing_vat_number": VAT }),
        ),
        (
            "billing_vat_number",
            "client.vat_siren_mismatch",
            json!({ "billing_vat_number": null }),
        ),
    ] {
        let got = f.update(&prospect, fields.clone()).await;
        assert_eq!(got, Err(invalid(field, key)));
        fields = with(fields, fix);
    }
    f.update(&prospect, fields).await.unwrap();
}

#[tokio::test]
async fn fields_are_normalised_and_cleared() {
    let f = Fixture::seeded().await;
    let source = f.value(RefList::ProspectSource, "Site web").await.id;
    let area = f.value(RefList::PracticeArea, "Droit fiscal").await.id;
    let full = json!({
        "source_id": source, "expected_area_id": format!(" {area} "), "first_contact_date": " 2026-01-31 ",
        "short_code": " dupont26 ", "is_professional": true, "billing_name": " Cabinet Dupont ",
        "billing_address": { "line1": " Rue A ", "line2": " ", "city": "Genève", "country": " ch " },
        "billing_siren": "732 829\u{a0}320", "billing_vat_number": "fr 44 732829320",
    });
    let client = f.prospect(full.clone()).await.unwrap();
    assert_eq!(client.source.as_ref().unwrap().label, "Site web");
    assert_eq!(client.expected_area.as_ref().unwrap().id, area);
    assert_eq!(client.expected_area.as_ref().unwrap().semantic, None);
    assert_eq!(client.short_code.as_deref(), Some("DUPONT26"));
    assert_eq!(client.billing_name.as_deref(), Some("Cabinet Dupont"));
    let address = BillingAddress {
        line1: Some("Rue A".into()),
        city: Some("Genève".into()),
        country: Some("CH".into()),
        ..BillingAddress::default()
    };
    assert_eq!(client.billing_address, Some(address));
    assert_eq!(client.billing_siren.as_deref(), Some(SIREN));
    assert_eq!(client.billing_vat_number.as_deref(), Some(VAT));

    // Typed again, or nothing: no write.
    let writes = f.log().await.len();
    f.at("2026-12-01T00:00:00.000Z");
    let same_stage = with(
        full,
        json!({ "stage": "prospect", "lost_reason": "ignored" }),
    );
    for patch in [json!({}), same_stage] {
        assert_eq!(f.update(&client, patch).await.unwrap(), client);
    }
    assert_eq!(f.log().await.len(), writes);

    let cleared = f
        .update(
            &client,
            json!({
                "source_id": "", "expected_area_id": " ", "first_contact_date": "", "short_code": "",
                "billing_name": "", "billing_address": { "country": "CH" }, "billing_siren": "",
                "billing_vat_number": "",
            }),
        )
        .await
        .unwrap();
    assert_eq!((&cleared.source, &cleared.expected_area), (&None, &None));
    assert_eq!(
        (&cleared.short_code, cleared.first_contact_date),
        (&None, None)
    );
    assert_eq!(
        (&cleared.billing_name, &cleared.billing_address),
        (&None, &None)
    );
    assert_eq!(
        (cleared.billing_siren, cleared.billing_vat_number),
        (None, None)
    );
    assert!(cleared.is_professional, "left out: kept");
    assert_eq!(cleared.updated_at, f.ctx.clock().now());

    let french = json!({ "billing_address": { "postal_code": "69001" } });
    let french = f
        .update(&f.svc.client_get(client.id).await.unwrap(), french)
        .await;
    assert_eq!(
        french.unwrap().billing_address.unwrap().country.as_deref(),
        Some("FR")
    );
}

#[tokio::test]
async fn list_values() {
    let f = Fixture::seeded().await;
    let prospect = f.prospect(json!({})).await.unwrap();
    let client = f.client(json!({})).await.unwrap();
    let activity = f.refs().list(RefList::Activity).await.unwrap()[0].id;
    for (record, field, list, semantic) in [
        (
            &prospect,
            "prospect_status_id",
            RefList::ProspectStatus,
            Some(RefSemantic::Open),
        ),
        (
            &client,
            "client_status_id",
            RefList::ClientStatus,
            Some(RefSemantic::Active),
        ),
        (&prospect, "source_id", RefList::ProspectSource, None),
        (&client, "expected_area_id", RefList::PracticeArea, None),
    ] {
        let record = &f.svc.client_get(record.id).await.unwrap();
        let refused = f.update(record, json!({ field: activity })).await;
        assert_eq!(refused, Err(invalid(field, "ref.wrong_list")));
        let unknown = f.update(record, json!({ field: Id::new() })).await;
        assert_eq!(unknown, Err(NO_VALUE));

        let used = f.add_value(list, "Utilisée", semantic).await;
        let set = f.update(record, json!({ field: used })).await.unwrap();
        f.refs().deactivate(used, false).await.unwrap();

        // Kept where it is, and shown as inactive.
        let kept = json!({ field: used, "billing_name": field });
        let kept = f.update(&set, kept).await.unwrap();
        let tags = [
            &kept.prospect_status,
            &kept.client_status,
            &kept.source,
            &kept.expected_area,
        ];
        let tag = tags.into_iter().flatten().find(|t| t.id == used).unwrap();
        assert!(!tag.active, "{field}");

        // Not assigned to another record.
        let other = match record.stage {
            ClientStage::Prospect => f.prospect(json!({})).await,
            ClientStage::Client => f.client(json!({})).await,
        };
        let refused = f.update(&other.unwrap(), json!({ field: used })).await;
        assert_eq!(refused, Err(invalid(field, "ref.inactive")));
    }
    for field in ["source_id", "expected_area_id"] {
        assert_eq!(f.prospect(json!({ field: "x" })).await, Err(NO_VALUE));
    }
}

// --- stages and statuses ------------------------------------------------------------------------------------------

#[tokio::test]
async fn an_update_never_changes_the_stage() {
    let f = Fixture::seeded().await;
    let prospect = f.prospect(json!({})).await.unwrap();
    let client = f.client(json!({})).await.unwrap();
    let was_prospect = f.prospect(json!({})).await.unwrap();
    let converted = f
        .svc
        .prospect_convert(was_prospect.id, None, None)
        .await
        .unwrap();
    let (open, active) = (
        f.status("Contacté").await,
        f.value(RefList::ClientStatus, "Inactif").await.id,
    );
    for (record, fields, field, key) in [
        (
            &client,
            json!({ "stage": "prospect" }),
            "stage",
            "client.cannot_revert_to_prospect",
        ),
        (
            &prospect,
            json!({ "stage": "client" }),
            "stage",
            "prospect.convert_required",
        ),
        (
            &prospect,
            json!({ "client_status_id": active }),
            "client_status_id",
            "client.status_wrong_stage",
        ),
        (
            &client,
            json!({ "prospect_status_id": open }),
            "prospect_status_id",
            "client.status_wrong_stage",
        ),
        (
            &converted,
            json!({ "prospect_status_id": open }),
            "prospect_status_id",
            "client.status_wrong_stage",
        ),
    ] {
        let got = f.update(record, fields).await;
        assert_eq!(got, Err(invalid(field, key)));
    }
    // The record sent back as it is.
    let same = json!({
        "stage": "client", "prospect_status_id": converted.prospect_status.as_ref().unwrap().id,
        "client_status_id": converted.client_status.as_ref().unwrap().id,
    });
    assert_eq!(f.update(&converted, same).await.unwrap(), converted);
    // At the creation too.
    let wrong = f.prospect(json!({ "client_status_id": active })).await;
    assert_eq!(
        wrong,
        Err(invalid("client_status_id", "client.status_wrong_stage"))
    );
    let wrong = f.client(json!({ "prospect_status_id": open })).await;
    assert_eq!(
        wrong,
        Err(invalid("prospect_status_id", "client.status_wrong_stage"))
    );
}

/// The rules read the semantics: the values are renamed, `open`, `converted` and `lost` have two values each.
#[tokio::test]
async fn status_transitions_by_semantic() {
    use RefSemantic::{Converted, Lost, Open};
    let f = Fixture::seeded().await;
    let list = RefList::ProspectStatus;
    for (i, value) in f.refs().list(list).await.unwrap().iter().enumerate() {
        let patch = RefPatch {
            label: Some(format!("Statut {i}")),
            ..RefPatch::default()
        };
        f.refs().update(value.id, &patch).await.unwrap();
    }
    let open_2 = f.add_value(list, "Autre a", Some(Open)).await;
    let converted_2 = f.add_value(list, "Autre b", Some(Converted)).await;
    let lost_2 = f.add_value(list, "Autre c", Some(Lost)).await;
    let values = f.refs().list(list).await.unwrap();
    let first = |semantic| {
        let mut values = values.iter();
        values.find(|v| v.semantic == Some(semantic)).unwrap().id
    };
    let (open_1, converted_1, lost_1) = (first(Open), first(Converted), first(Lost));
    let required = || Err(invalid("lost_reason", "prospect.lost_reason_required"));
    let convert = || Err(invalid("prospect_status_id", "prospect.convert_required"));

    // (from, its reason, to, the reason sent, the reason stored or the refusal)
    let ok = |reason: Option<&str>| Ok(reason.map(str::to_owned));
    let cases = [
        (open_1, None, open_2, None, ok(None)),
        (open_1, None, open_2, Some("ignored"), ok(None)),
        (
            open_1,
            None,
            lost_1,
            Some(" Trop cher "),
            ok(Some("Trop cher")),
        ),
        (
            open_1,
            None,
            lost_2,
            Some("Trop cher"),
            ok(Some("Trop cher")),
        ),
        (open_1, None, lost_1, None, required()),
        (open_1, None, lost_2, Some("  "), required()),
        (open_1, None, converted_1, None, convert()),
        (open_1, None, converted_2, Some("x"), convert()),
        (lost_1, Some("Parti"), lost_2, None, ok(Some("Parti"))),
        (
            lost_1,
            Some("Parti"),
            lost_2,
            Some("Autre"),
            ok(Some("Autre")),
        ),
        (
            lost_1,
            Some("Parti"),
            lost_1,
            Some("Autre"),
            ok(Some("Autre")),
        ),
        (lost_1, Some("Parti"), lost_1, Some(""), required()),
        (lost_1, Some("Parti"), open_2, None, ok(None)),
        (lost_1, Some("Parti"), open_1, Some("ignored"), ok(None)),
        (lost_1, Some("Parti"), converted_2, None, convert()),
    ];
    for (i, (from, reason, to, sent, want)) in cases.into_iter().enumerate() {
        let start = json!({ "prospect_status_id": from, "lost_reason": reason });
        let before = f.prospect(start).await.unwrap();
        let patch = json!({ "prospect_status_id": to, "lost_reason": sent });
        let got = f.update(&before, patch.clone()).await;
        let after = f.svc.client_get(before.id).await.unwrap();
        match want {
            Ok(reason) => {
                assert_eq!(got.as_ref(), Ok(&after), "{i}");
                assert_eq!(after.prospect_status.unwrap().id, to, "{i}");
                assert_eq!(after.lost_reason, reason, "{i}");
                // A creation has the same rules, but no stored reason to keep.
                let created = f.prospect(patch).await.map(|c| c.lost_reason);
                let is_kept = sent.is_none() && reason.is_some();
                assert_eq!(
                    created,
                    if is_kept { required() } else { Ok(reason) },
                    "{i}"
                );
            }
            Err(e) => {
                assert_eq!(got, Err(e), "{i}");
                assert_eq!(after, before, "{i}");
            }
        }
    }
}

#[tokio::test]
async fn default_statuses_follow_the_semantics() {
    use RefSemantic::{Converted, Open};
    let f = Fixture::seeded().await;
    let list = RefList::ProspectStatus;
    let converted_2 = f.add_value(list, "Signé", Some(Converted)).await;
    let open_2 = f.add_value(list, "Rappeler", Some(Open)).await;
    let status = |c: Client| c.prospect_status.unwrap().label;
    let convert = async |c: Client| status(f.svc.prospect_convert(c.id, None, None).await.unwrap());

    // An `open` default, not the first one.
    f.make_default(open_2).await;
    let prospect = f.prospect(json!({})).await.unwrap();
    assert_eq!(status(prospect.clone()), "Rappeler");
    assert_eq!(convert(prospect).await, "Converti", "the first by position");

    // Neither `open` nor `converted`.
    f.make_default(f.status("Perdu").await).await;
    let prospect = f.prospect(json!({})).await.unwrap();
    assert_eq!(status(prospect.clone()), "Nouveau");
    assert_eq!(prospect.lost_reason, None);

    // A `converted` one, not the first; the first `open` one is inactive.
    f.make_default(converted_2).await;
    f.refs()
        .deactivate(f.status("Nouveau").await, false)
        .await
        .unwrap();
    let other = f.prospect(json!({})).await.unwrap();
    assert_eq!(status(other), "Contacté");
    assert_eq!(convert(prospect).await, "Signé", "the default");

    // The first `converted` one is inactive.
    f.make_default(open_2).await;
    f.refs()
        .deactivate(f.status("Converti").await, false)
        .await
        .unwrap();
    let prospect = f.prospect(json!({})).await.unwrap();
    assert_eq!(convert(prospect).await, "Signé");
}

// --- a new contact ------------------------------------------------------------------------------------------------

/// A record of a new person or company, `key`, with `contact`; `fields` are the client's.
fn on_new(key: &str, contact: &Value, fields: Value) -> Value {
    with(json!({ key: contact, "stage": "prospect" }), fields)
}

#[tokio::test]
async fn a_record_has_exactly_one_contact() {
    let f = Fixture::seeded().await;
    let contacts = [
        json!({ "person_id": f.person("Jeanne", "Dupont").await.id }),
        json!({ "company_id": f.company(json!({})).await.id }),
        json!({ "new_person": { "last_name": "Durand" } }),
        json!({ "new_company": { "name": "Bravo" } }),
    ];
    let before = f.dump().await;
    for mask in 0_usize..16 {
        if mask.count_ones() == 1 {
            continue;
        }
        let input = (0..4)
            .filter(|i| mask & (1 << i) != 0)
            .fold(json!({ "stage": "prospect" }), |input, i| {
                with(input, contacts[i].clone())
            });
        assert_eq!(
            f.create(input).await,
            Err(invalid("person_id", "client.contact_required")),
            "{mask:04b}"
        );
    }
    assert_eq!(f.dump().await, before);
}

#[tokio::test]
async fn a_new_contact_is_created_with_its_record() {
    let f = Fixture::seeded().await;
    let points = json!([
        { "kind": "email", "value": "jeanne@Example.fr", "is_primary": true },
        { "kind": "phone", "value": "01 23 45 67 89" },
    ]);
    let person = json!({
        "civility": "madame", "first_name": " Jeanne ", "last_name": "Dupont", "contact_points": points,
    });
    let company = json!({ "name": "ACME", "siren": "732 829 320", "vat_number": VAT, "contact_points": points });
    for stage in ["prospect", "client"] {
        let skip = f.log().await.len();
        let fields = json!({ "stage": stage, "billing_name": "Cabinet" });
        let client = f
            .create(on_new("new_person", &person, fields.clone()))
            .await
            .unwrap();
        assert_eq!(json!(client.stage), stage);
        assert_eq!(client.contact.kind, ContactKind::Person);
        assert_eq!(client.contact.display_name, "Jeanne Dupont");
        assert!(!client.is_professional);
        assert_eq!(f.svc.client_get(client.id).await.unwrap(), client);
        // The same person as `person_create` gives, but for the ids.
        let stored = f.svc.person_get(client.contact.id).await.unwrap();
        assert_eq!(stored.contact_points, client.contact_points);
        assert_eq!(stored.client.as_ref().unwrap().id, client.id);
        let alone = serde_json::from_value(person.clone()).unwrap();
        let alone = f.svc.person_create(alone).await.unwrap();
        let same = Person {
            id: stored.id,
            contact_points: stored.contact_points.clone(),
            client: stored.client.clone(),
            ..alone.clone()
        };
        assert_eq!(stored, same);
        assert_eq!(
            values(&stored.contact_points),
            values(&alone.contact_points)
        );
        assert_eq!(
            f.logged(skip).await[..4],
            [
                "person create",
                "contact_point create",
                "contact_point create",
                "client create"
            ]
        );

        let skip = f.log().await.len();
        let client = f
            .create(on_new("new_company", &company, fields))
            .await
            .unwrap();
        assert_eq!(client.contact.kind, ContactKind::Company);
        assert!(client.is_professional);
        assert_eq!(client.billing.siren.as_deref(), Some(SIREN));
        assert_eq!(client.billing_siren, None, "read from the company");
        let stored = f.svc.company_get(client.contact.id).await.unwrap();
        assert_eq!(stored.siren.as_deref(), Some(SIREN));
        assert_eq!(stored.contact_points, client.contact_points);
        assert_eq!(
            f.logged(skip).await,
            [
                "company create",
                "contact_point create",
                "contact_point create",
                "client create"
            ]
        );
    }
}

#[tokio::test]
async fn the_errors_of_a_new_contact_name_its_field() {
    let f = Fixture::seeded().await;
    let before = f.dump().await;
    let email = |value: &str| json!({ "kind": "email", "value": value });
    let many = vec![json!({ "kind": "other", "value": "x" }); 51];
    for (key, contact, field, error) in [
        (
            "new_person",
            json!({ "last_name": " " }),
            "new_person.last_name",
            "person.last_name_required",
        ),
        (
            "new_person",
            json!({ "last_name": "D", "birth_date": "2999-01-01" }),
            "new_person.birth_date",
            "person.birth_date_future",
        ),
        (
            "new_person",
            json!({ "last_name": "D", "contact_points": [email("x")] }),
            "new_person.contact_points.0.value",
            "contact_point.email_invalid",
        ),
        (
            "new_person",
            json!({ "last_name": "D", "notes": { "a": 1 } }),
            "new_person.notes",
            "rich_text.invalid_json",
        ),
        // Refused before any path is made of an index.
        (
            "new_person",
            json!({ "last_name": "D", "contact_points": many }),
            "new_person.contact_points",
            "contact_point.too_many",
        ),
        (
            "new_company",
            json!({ "name": "" }),
            "new_company.name",
            "company.name_required",
        ),
        (
            "new_company",
            json!({ "name": "A", "siren": "123" }),
            "new_company.siren",
            "company.siren_invalid",
        ),
        (
            "new_company",
            json!({ "name": "A", "contact_points": [email("a@b.fr"), email("")] }),
            "new_company.contact_points.1.value",
            "contact_point.value_required",
        ),
    ] {
        // The unknown source would be refused too: the contact comes first.
        let input = on_new(key, &contact, json!({ "source_id": Id::new() }));
        assert_eq!(f.create(input).await, Err(invalid(field, error)));
    }
    for (key, contact) in [
        ("new_person", json!({ "last_name": "D" })),
        ("new_company", json!({ "name": "A" })),
    ] {
        let point = json!({ "id": Id::new(), "kind": "email", "value": "a@b.fr" });
        let contact = with(contact, json!({ "contact_points": [point] }));
        assert_eq!(
            f.create(on_new(key, &contact, json!({}))).await,
            Err(CoreError::NotFound {
                entity: "contact_point"
            })
        );
    }
    assert_eq!(f.dump().await, before);
}

#[tokio::test]
async fn a_refused_record_leaves_no_new_contact() {
    let f = Fixture::seeded().await;
    f.prospect(json!({ "short_code": "DUP" })).await.unwrap();
    let before = f.dump().await;
    let point = json!([{ "kind": "email", "value": "contact@acme.fr" }]);
    let company = |extra: Value| {
        let base = json!({ "name": "ACME", "contact_points": point });
        on_new(
            "new_company",
            &with(base, extra),
            json!({ "stage": "client" }),
        )
    };
    let full = || company(json!({ "siren": SIREN, "vat_number": VAT }));
    for (input, error) in [
        (
            company(json!({})),
            invalid("billing_siren", "client.professional_requires_siren"),
        ),
        (
            company(json!({ "siren": SIREN })),
            invalid("billing_vat_number", "client.professional_requires_vat"),
        ),
        (
            with(
                company(json!({ "siren": OTHER_SIREN })),
                json!({ "billing_vat_number": VAT }),
            ),
            invalid("billing_vat_number", "client.vat_siren_mismatch"),
        ),
        (with(full(), json!({ "source_id": Id::new() })), NO_VALUE),
        (
            with(full(), json!({ "short_code": "dup" })),
            conflict("client.short_code_taken"),
        ),
    ] {
        assert_eq!(f.create(input).await, Err(error));
        assert_eq!(f.dump().await, before, "{error}");
    }
    f.create(full()).await.unwrap();
}

#[test]
fn a_creation_shows_nothing_of_its_new_contact() {
    for contact in [
        json!({ "new_person": { "last_name": "Dupont" } }),
        json!({ "new_company": { "name": "Dupont" } }),
    ] {
        let input = with(json!({ "stage": "prospect" }), contact);
        let input: ClientCreate = serde_json::from_value(input).unwrap();
        assert_eq!(format!("{input:?}"), "ClientCreate { stage: Prospect, .. }");
    }
}

// --- conversion ---------------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_conversion_keeps_everything_else() {
    let f = Fixture::seeded().await;
    let source = f.value(RefList::ProspectSource, "Site web").await.id;
    let area = f.value(RefList::PracticeArea, "Droit fiscal").await.id;
    let prospect = f
        .prospect(json!({
            "prospect_status_id": f.status("Perdu").await, "lost_reason": "Trop cher", "source_id": source,
            "expected_area_id": area, "first_contact_date": "2026-01-31", "short_code": "DUP",
            "is_professional": true, "billing_name": "Cabinet", "billing_address": { "city": "Lyon" },
            "billing_siren": SIREN, "billing_vat_number": VAT,
        }))
        .await
        .unwrap();
    f.at("2026-12-01T10:00:00.000Z");
    let now = f.ctx.clock().now();
    let client = f
        .svc
        .prospect_convert(prospect.id, None, None)
        .await
        .unwrap();
    let want = Client {
        stage: ClientStage::Client,
        prospect_status: client.prospect_status.clone(),
        client_status: client.client_status.clone(),
        lost_reason: None,
        converted_at: Some(now),
        updated_at: now,
        ..prospect.clone()
    };
    assert_eq!(client, want);
    assert_eq!(client.prospect_status.as_ref().unwrap().label, "Converti");
    assert_eq!(client.client_status.as_ref().unwrap().label, "Actif");
    assert_eq!(f.svc.client_get(prospect.id).await.unwrap(), client);

    let log = f.log().await;
    let converts: Vec<_> = log.iter().filter(|l| l.what == "client convert").collect();
    assert_eq!(converts.len(), 1);
    let (before, after) = (converts[0].before.as_ref(), converts[0].after.as_ref());
    let (before, after) = (before.unwrap(), after.unwrap());
    assert_eq!(
        (&before["stage"], &after["stage"]),
        (&json!("prospect"), &json!("client"))
    );
    assert_eq!(before["lost_reason"], "Trop cher");
    assert_eq!(after["lost_reason"], Value::Null);
    assert_eq!(after["converted_at"], json!(now));
    assert_eq!(before.get("short_code"), None, "unchanged");

    let again = f.svc.prospect_convert(prospect.id, None, None).await;
    assert_eq!(again, Err(conflict("client.already_converted")));
    assert_eq!(f.log().await.len(), log.len());
    assert_eq!(
        f.svc.prospect_convert(Id::new(), None, None).await,
        Err(NO_CLIENT)
    );
}

#[tokio::test]
async fn a_refused_conversion_writes_nothing() {
    let f = Fixture::seeded().await;
    let company = f.company(json!({})).await;
    let prospect = f
        .create(json!({ "company_id": company.id, "stage": "prospect" }))
        .await
        .unwrap();
    let steps = [
        (
            json!({ "billing_siren": SIREN }),
            "billing_siren",
            "client.professional_requires_siren",
        ),
        (
            json!({ "billing_vat_number": VAT }),
            "billing_vat_number",
            "client.professional_requires_vat",
        ),
    ];
    let mut current = prospect;
    for (fix, field, key) in steps {
        let before = f.dump().await;
        let refused = f.svc.prospect_convert(current.id, None, None).await;
        assert_eq!(refused, Err(invalid(field, key)));
        assert_eq!(f.dump().await, before);
        assert_eq!(f.svc.client_get(current.id).await.unwrap(), current);
        current = f.update(&current, fix).await.unwrap();
    }
    f.svc
        .prospect_convert(current.id, None, None)
        .await
        .unwrap();

    // The company's VAT number moved after the prospect got a SIREN of its own.
    let company = f.company(json!({})).await;
    let prospect = f
        .create(
            json!({ "company_id": company.id, "stage": "prospect", "billing_siren": OTHER_SIREN }),
        )
        .await
        .unwrap();
    let vat = serde_json::from_value(json!({ "vat_number": VAT })).unwrap();
    f.svc
        .company_update(company.id, &vat, company.updated_at)
        .await
        .unwrap();
    assert_eq!(
        f.svc.prospect_convert(prospect.id, None, None).await,
        Err(invalid("billing_vat_number", "client.vat_siren_mismatch"))
    );
}

#[tokio::test]
async fn a_conversion_records_the_chosen_status() {
    let f = Fixture::seeded().await;
    let list = RefList::ProspectStatus;
    let signed = f
        .add_value(list, "Signé", Some(RefSemantic::Converted))
        .await;
    let first = f.status("Converti").await;
    for (wanted, recorded) in [(Some(signed), signed), (Some(first), first), (None, first)] {
        let prospect = f.prospect(json!({})).await.unwrap();
        let client = f
            .svc
            .prospect_convert(prospect.id, wanted, None)
            .await
            .unwrap();
        assert_eq!(client.stage, ClientStage::Client);
        assert_eq!(client.prospect_status.as_ref().unwrap().id, recorded);
        assert_eq!(f.svc.client_get(client.id).await.unwrap(), client);
    }
}

#[tokio::test]
async fn a_conversion_checks_its_status_in_order() {
    let f = Fixture::seeded().await;
    let add = async |list, label: &str, semantic| {
        let id = f.add_value(list, label, semantic).await;
        f.refs().deactivate(id, false).await.unwrap();
        id
    };
    let list = RefList::ProspectStatus;
    let old_converted = add(list, "Ancien", Some(RefSemantic::Converted)).await;
    let old_source = add(RefList::ProspectSource, "Minitel", None).await;
    // Its status is deactivated afterwards. As a professional without a SIREN, it cannot be converted either.
    let old_open = f.add_value(list, "Rappel", Some(RefSemantic::Open)).await;
    let prospect = f
        .prospect(json!({ "prospect_status_id": old_open, "is_professional": true }))
        .await
        .unwrap();
    f.refs().deactivate(old_open, false).await.unwrap();
    let client = f.client(json!({})).await.unwrap();

    let refused = |key| invalid("prospect_status_id", key);
    let unknown = Id::new();
    let before = f.dump().await;
    for (id, status, error) in [
        (Id::new(), unknown, NO_CLIENT),
        (client.id, unknown, conflict("client.already_converted")),
        (prospect.id, unknown, NO_VALUE),
        (prospect.id, old_source, refused("ref.wrong_list")),
        (prospect.id, old_converted, refused("ref.inactive")),
        (prospect.id, old_open, refused("ref.inactive")),
        (
            prospect.id,
            f.status("Contacté").await,
            refused("prospect.status_not_converted"),
        ),
        (
            prospect.id,
            f.status("Perdu").await,
            refused("prospect.status_not_converted"),
        ),
        (
            prospect.id,
            f.status("Converti").await,
            invalid("billing_siren", "client.professional_requires_siren"),
        ),
    ] {
        let done = f.svc.prospect_convert(id, Some(status), None).await;
        assert_eq!(done, Err(error));
        assert_eq!(f.dump().await, before, "{error}");
    }
    assert_eq!(
        f.svc.client_get(prospect.id).await.unwrap().stage,
        ClientStage::Prospect
    );
}

#[tokio::test]
async fn a_conversion_can_expect_a_version() {
    let f = Fixture::seeded().await;
    let read = f.prospect(json!({})).await.unwrap();
    let lost = json!({ "prospect_status_id": f.status("Perdu").await, "lost_reason": "Trop cher" });
    f.at("2026-12-01T10:00:00.000Z");
    let current = f.update(&read, lost).await.unwrap();

    let before = f.dump().await;
    // The version comes before the status.
    for status in [None, Some(Id::new()), Some(f.status("Contacté").await)] {
        let done = f
            .svc
            .prospect_convert(read.id, status, Some(read.updated_at))
            .await;
        assert_eq!(done, Err(STALE));
    }
    assert_eq!(f.dump().await, before);

    let client = f
        .svc
        .prospect_convert(read.id, None, Some(current.updated_at))
        .await
        .unwrap();
    assert_eq!(client.stage, ClientStage::Client);
    // The stage comes before the version.
    let again = f
        .svc
        .prospect_convert(read.id, None, Some(read.updated_at))
        .await;
    assert_eq!(again, Err(conflict("client.already_converted")));
}

#[tokio::test]
async fn a_list_row_names_a_person_by_last_name() {
    let f = Fixture::seeded().await;
    for contact in [
        json!({ "new_person": { "first_name": "Jeanne", "last_name": "Dupont" } }),
        json!({ "new_person": { "last_name": "Martin" } }),
        json!({ "new_company": { "name": "ACME" } }),
    ] {
        let input = with(json!({ "stage": "prospect" }), contact);
        f.create(input).await.unwrap();
    }
    let rows = f
        .svc
        .client_list(&ClientListFilter::default())
        .await
        .unwrap()
        .rows;
    let names: Vec<_> = rows
        .iter()
        .map(|r| (r.list_name.as_str(), r.display_name.as_str()))
        .collect();
    assert_eq!(
        names,
        [
            ("ACME", "ACME"),
            ("Dupont Jeanne", "Jeanne Dupont"),
            ("Martin", "Martin")
        ]
    );
    let shown = format!("{rows:?}");
    assert!(
        ["ACME", "Dupont", "Martin"]
            .iter()
            .all(|n| !shown.contains(n))
    );
}

// --- billing ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn each_billing_field_has_its_sources() {
    let f = Fixture::seeded().await;
    let address =
        |city: &str, extra: Value| with(json!({ "kind": "address", "city": city }), extra);
    let registered = json!({ "label": "siege social" });
    let primary = json!({ "is_primary": true });
    let (first, seat, main) = (
        address("Lyon", json!({})),
        address("Paris", registered),
        address("Nice", primary),
    );
    // A primary point of another kind is no address.
    let email = json!({ "kind": "email", "value": "a@b.fr", "is_primary": true });

    for (points, on_company, on_person) in [
        (vec![&email], None, None),
        (vec![&email, &first], Some("Lyon"), Some("Lyon")),
        (vec![&first, &seat], Some("Paris"), Some("Lyon")),
        (vec![&first, &seat, &main], Some("Nice"), Some("Nice")),
    ] {
        let company = f
            .company(json!({ "siren": SIREN, "vat_number": VAT, "contact_points": points }))
            .await;
        let person =
            json!({ "first_name": "Jeanne", "last_name": "Dupont", "contact_points": points });
        let person = serde_json::from_value(person).unwrap();
        let person = f.svc.person_create(person).await.unwrap();
        let of_company = f
            .create(json!({ "company_id": company.id, "stage": "client" }))
            .await
            .unwrap();
        let of_person = f
            .create(json!({ "person_id": person.id, "stage": "client" }))
            .await
            .unwrap();
        for (client, name, city, siren, vat) in [
            (&of_company, "ACME", on_company, Some(SIREN), Some(VAT)),
            (&of_person, "Jeanne Dupont", on_person, None, None),
        ] {
            let billing = &client.billing;
            assert_eq!(billing.name, name);
            let got = billing.address.as_ref();
            assert_eq!(got.and_then(|a| a.city.as_deref()), city);
            assert_eq!(got.and_then(|a| a.country.as_deref()), city.map(|_| "FR"));
            assert_eq!(billing.siren.as_deref(), siren);
            assert_eq!(billing.vat_number.as_deref(), vat);
            assert_eq!(client.billing_address, None, "nothing is copied");
            assert_eq!(
                (&client.billing_name, &client.billing_siren),
                (&None, &None)
            );
            assert_eq!(client.contact_points.len(), points.len());
        }

        // Its own values win, the address as a whole.
        let own = json!({
            "billing_name": "Holding", "billing_address": { "postal_code": "75001" }, "billing_siren": SIREN,
            "billing_vat_number": VAT,
        });
        for client in [of_company, of_person] {
            let client = f.update(&client, own.clone()).await.unwrap();
            assert_eq!(client.billing.name, "Holding");
            assert_eq!(client.billing.address, client.billing_address);
            let address = client.billing.address.as_ref().unwrap();
            assert_eq!(address.postal_code.as_deref(), Some("75001"));
            assert_eq!(address.city, None);
            assert_eq!(client.billing.siren.as_deref(), Some(SIREN));
            assert_eq!(client.billing.vat_number.as_deref(), Some(VAT));
            let id = client.id;
            let profile = f
                .ctx
                .read(|c| Box::pin(billing_profile(c, id)))
                .await
                .unwrap();
            assert_eq!(profile, client.billing);
        }
    }
    let unknown = f
        .ctx
        .read(|c| Box::pin(billing_profile(c, Id::new())))
        .await;
    assert_eq!(unknown, Err(NO_CLIENT));
}

#[tokio::test]
async fn what_a_professional_client_needs() {
    let f = Fixture::seeded().await;
    let no_siren = invalid("billing_siren", "client.professional_requires_siren");
    let no_vat = invalid("billing_vat_number", "client.professional_requires_vat");
    let abroad = json!({ "city": "Berlin", "country": "DE" });
    let french = json!({ "city": "Lyon" });
    for (fields, want) in [
        (json!({}), Err(no_siren)),
        (json!({ "billing_vat_number": VAT }), Err(no_siren)),
        (json!({ "billing_siren": SIREN }), Err(no_vat)),
        (
            json!({ "billing_siren": SIREN, "billing_vat_number": VAT }),
            Ok(()),
        ),
        (json!({ "billing_address": french }), Err(no_siren)),
        // A foreign VAT number is one.
        (
            json!({ "billing_siren": SIREN, "billing_vat_number": "DE123456789" }),
            Ok(()),
        ),
        (json!({ "billing_address": abroad }), Ok(())),
        (json!({ "is_professional": false }), Ok(())),
    ] {
        let professional = with(json!({ "is_professional": true }), fields);
        let got = f.client(professional.clone()).await;
        assert_eq!(got.map(|_| ()), want, "client {professional}");
        let got = f.prospect(professional).await;
        assert_eq!(got.map(|_| ()), Ok(()), "nothing is asked of a prospect");
    }
    // By an update of the profile.
    let client = f.client(json!({})).await.unwrap();
    let got = f.update(&client, json!({ "is_professional": true })).await;
    assert_eq!(got, Err(no_siren));
    let client = f
        .client(json!({ "is_professional": true, "billing_address": abroad }))
        .await
        .unwrap();
    let got = f
        .update(&client, json!({ "billing_address": french }))
        .await;
    assert_eq!(got, Err(no_siren));
    let got = f.update(&client, json!({ "billing_address": {} })).await;
    assert_eq!(got, Err(no_siren), "without an address, France");
}

#[tokio::test]
async fn a_company_that_loses_its_siren_blocks_only_its_billing() {
    let f = Fixture::seeded().await;
    let company = f
        .company(json!({ "siren": SIREN, "vat_number": VAT }))
        .await;
    let client = f
        .create(json!({ "company_id": company.id, "stage": "client" }))
        .await
        .unwrap();
    let patch = serde_json::from_value(json!({ "siren": "" })).unwrap();
    let edited = f
        .svc
        .company_update(company.id, &patch, company.updated_at)
        .await
        .unwrap();
    assert_eq!(edited.siren, None);
    let seen = f.svc.client_get(client.id).await.unwrap();
    assert_eq!(seen.billing.siren, None);
    assert_eq!(seen.updated_at, client.updated_at, "another version");

    let status = f.value(RefList::ClientStatus, "Inactif").await.id;
    let client = f
        .update(
            &client,
            json!({ "client_status_id": status, "short_code": "AC" }),
        )
        .await
        .unwrap();
    let got = f
        .update(&client, json!({ "billing_name": "Holding" }))
        .await;
    assert_eq!(
        got,
        Err(invalid(
            "billing_siren",
            "client.professional_requires_siren"
        ))
    );
    f.svc.client_archive(client.id).await.unwrap();
}

// --- versions, archive, links -------------------------------------------------------------------------------------

#[tokio::test]
async fn a_stale_version_writes_nothing() {
    let f = Fixture::seeded().await;
    let first = f.prospect(json!({})).await.unwrap();
    let second = f
        .update(&first, json!({ "short_code": "A" }))
        .await
        .unwrap();
    assert!(second.updated_at > first.updated_at, "same millisecond");
    let got = f.update(&first, json!({ "short_code": "B" })).await;
    assert_eq!(got, Err(STALE));
    assert_eq!(f.svc.client_get(first.id).await.unwrap(), second);
    let unknown = f
        .svc
        .client_update(Id::new(), &ClientPatch::default(), T0)
        .await;
    assert_eq!(unknown, Err(NO_CLIENT));
    assert_eq!(f.svc.client_get(Id::new()).await, Err(NO_CLIENT));
}

#[tokio::test]
async fn archive_and_restore() {
    let f = Fixture::seeded().await;
    let client = f.client(json!({})).await.unwrap();
    let skip = f.log().await.len();
    let archived = f.svc.client_archive(client.id).await.unwrap();
    assert_eq!(archived.archived_at, Some(T0));
    assert_eq!(archived.contact.archived_at, None, "the person stays");
    assert!(archived.updated_at > client.updated_at);
    assert_eq!(f.svc.client_archive(client.id).await.unwrap(), archived);
    let restored = f.svc.client_restore(client.id).await.unwrap();
    assert_eq!(restored.archived_at, None);
    assert_eq!(f.svc.client_restore(client.id).await.unwrap(), restored);
    assert_eq!(f.logged(skip).await, ["client archive", "client restore"]);
    for done in [
        f.svc.client_archive(Id::new()).await,
        f.svc.client_restore(Id::new()).await,
    ] {
        assert_eq!(done, Err(NO_CLIENT));
    }
}

#[tokio::test]
async fn contacts_show_their_client() {
    let f = Fixture::seeded().await;
    let person = f.person("Jeanne", "Dupont").await;
    let company = f
        .company(json!({ "siren": SIREN, "vat_number": VAT }))
        .await;
    assert_eq!((&person.client, &company.client), (&None, &None));

    let prospect = f
        .create(json!({ "person_id": person.id, "stage": "prospect" }))
        .await
        .unwrap();
    let client = f
        .create(json!({ "company_id": company.id, "stage": "client" }))
        .await
        .unwrap();
    let client = f.svc.client_archive(client.id).await.unwrap();

    let person_now = f.svc.person_get(person.id).await.unwrap();
    let link = person_now.client.clone().unwrap();
    assert_eq!((link.id, link.stage), (prospect.id, ClientStage::Prospect));
    assert_eq!(Some(link.status), prospect.prospect_status);
    assert_eq!(link.archived_at, None);
    assert_eq!(person_now.updated_at, person.updated_at);

    let company_now = f.svc.company_get(company.id).await.unwrap();
    let link = company_now.client.clone().unwrap();
    assert_eq!((link.id, link.stage), (client.id, ClientStage::Client));
    assert_eq!(Some(link.status), client.client_status);
    assert_eq!(link.archived_at, client.archived_at);
    assert_eq!(company_now.updated_at, company.updated_at);
}

// --- list ---------------------------------------------------------------------------------------------------------

/// Élodie Zola (prospect, « Nouveau »), Marc Adam (prospect, « Contacté »), Mélo SARL (client, « Actif »), and an
/// archived prospect, Paul Old.
async fn four(f: &Fixture) -> [Client; 4] {
    let area = f.value(RefList::PracticeArea, "Droit fiscal").await.id;
    let source = f.value(RefList::ProspectSource, "Site web").await.id;
    let contacted = f.status("Contacté").await;
    let company = f.company(json!({ "name": "Mélo SARL" })).await;
    let mut all = Vec::new();
    for (first, last, fields) in [
        ("Élodie", "Zola", json!({ "expected_area_id": area })),
        (
            "Marc",
            "Adam",
            json!({ "prospect_status_id": contacted, "source_id": source }),
        ),
        ("Paul", "Old", json!({})),
    ] {
        let person = f.person(first, last).await.id;
        let base = json!({ "person_id": person, "stage": "prospect" });
        all.push(f.create(with(base, fields)).await.unwrap());
    }
    let client = json!({ "company_id": company.id, "stage": "client", "is_professional": false });
    let client = f.create(client).await.unwrap();
    let [elodie, marc, paul]: [Client; 3] = all.try_into().unwrap();
    let old = f.svc.client_archive(paul.id).await.unwrap();
    [elodie, marc, client, old]
}

#[tokio::test]
async fn list_filters_sorts_and_pages() {
    let f = Fixture::seeded().await;
    let [elodie, marc, melo, _] = four(&f).await;
    let (e, m, s, o) = ("Élodie Zola", "Marc Adam", "Mélo SARL", "Paul Old");
    let nouveau = f.status("Nouveau").await;
    let active = f.value(RefList::ClientStatus, "Actif").await.id;
    let area = elodie.expected_area.as_ref().unwrap().id;
    for (filter, want) in [
        (json!({}), vec![m, s, e]),
        (json!({ "archived": "include" }), vec![m, s, o, e]),
        (json!({ "archived": "only" }), vec![o]),
        (json!({ "stage": "prospect" }), vec![m, e]),
        (json!({ "stage": "client" }), vec![s]),
        (json!({ "query": "elodie" }), vec![e]),
        (json!({ "query": " ZOLA élo " }), vec![e]),
        (json!({ "query": "elo" }), vec![s, e]),
        (json!({ "query": "elo adam" }), vec![]),
        (json!({ "status_ids": [nouveau, active] }), vec![s, e]),
        (json!({ "semantics": ["open"] }), vec![m, e]),
        (json!({ "semantics": ["active", "lost"] }), vec![s]),
        (json!({ "expected_area_ids": [area] }), vec![e]),
        (
            json!({ "expected_area_ids": [area], "stage": "client" }),
            vec![],
        ),
        (json!({ "direction": "desc" }), vec![e, s, m]),
        (json!({ "sort": "status" }), vec![e, m, s]),
        (
            json!({ "sort": "status", "direction": "desc" }),
            vec![s, m, e],
        ),
        (json!({ "sort": "last_activity" }), vec![m, s, e]),
        (json!({ "offset": 1, "limit": 1 }), vec![s]),
    ] {
        assert_eq!(f.names(filter.clone()).await, want, "{filter}");
    }

    let page = ClientListFilter {
        limit: 1,
        ..ClientListFilter::default()
    };
    let page = f.svc.client_list(&page).await.unwrap();
    assert_eq!((page.total, page.rows.len()), (3, 1));
    let row = &page.rows[0];
    assert_eq!((row.id, row.updated_at), (marc.id, marc.updated_at));
    assert_eq!(Some(&row.status), marc.prospect_status.as_ref());
    assert_eq!((&row.source, &row.expected_area), (&marc.source, &None));
    assert_eq!(row.first_contact_date, marc.first_contact_date);
    assert_eq!((row.last_activity, row.archived_at), (None, None));
    let filter = json!({ "stage": "client" });
    let page = f
        .svc
        .client_list(&serde_json::from_value(filter).unwrap())
        .await;
    let row = &page.unwrap().rows[0];
    assert_eq!((row.id, row.kind), (melo.id, ContactKind::Company));

    let list = async |query: usize, limit| {
        let filter = ClientListFilter {
            query: Some("é".repeat(query)),
            limit,
            ..ClientListFilter::default()
        };
        f.svc.client_list(&filter).await.map(|page| page.total)
    };
    assert_eq!(
        list(201, 100).await,
        Err(invalid("query", "client.too_long"))
    );
    assert_eq!(list(200, 500).await, Ok(0));
    for limit in [0, 501] {
        assert_eq!(
            list(0, limit).await,
            Err(invalid("limit", "client.limit_invalid"))
        );
    }
}

#[tokio::test]
async fn last_activity_is_a_local_date() {
    static SOURCES: &[&str] = &[
        "SELECT h.at FROM activity AS h WHERE h.client_id = cl.id AND h.kind = 'instant'",
        "SELECT max(h.at) FROM activity AS h WHERE h.client_id = cl.id AND h.kind = 'date'",
    ];
    let f = Fixture::seeded().await;
    let [elodie, marc, melo, _] = four(&f).await;
    f.exec(
        "CREATE TABLE activity (client_id TEXT, kind TEXT, at TEXT)",
        &[],
    )
    .await;
    for (client, kind, at) in [
        // 00:30 in Paris on 2 July.
        (&elodie, "instant", "2026-07-01T22:30:00.000Z"),
        (&elodie, "date", "2026-06-30"),
        (&marc, "date", "2026-08-01"),
        (&marc, "date", "2026-05-01"),
    ] {
        f.exec(
            "INSERT INTO activity (client_id, kind, at) VALUES (?, ?, ?)",
            &[&client.id.to_string(), kind, at],
        )
        .await;
    }
    let svc = ContactService::with_activity_sources(f.ctx.clone(), SOURCES);
    for (direction, want) in [
        (
            SortDirection::Asc,
            [
                (elodie.id, Some("2026-07-02")),
                (marc.id, Some("2026-08-01")),
                (melo.id, None),
            ],
        ),
        (
            SortDirection::Desc,
            [
                (marc.id, Some("2026-08-01")),
                (elodie.id, Some("2026-07-02")),
                (melo.id, None),
            ],
        ),
    ] {
        let filter = ClientListFilter {
            sort: ClientSort::LastActivity,
            direction,
            ..ClientListFilter::default()
        };
        let page = svc.client_list(&filter).await.unwrap();
        let got: Vec<(Id, Option<String>)> = page
            .rows
            .iter()
            .map(|r| (r.id, r.last_activity.map(|d| d.to_string())))
            .collect();
        assert_eq!(got, want.map(|(id, date)| (id, date.map(str::to_owned))));
    }

    f.exec("UPDATE activity SET at = 'hier'", &[]).await;
    let bad = svc.client_list(&ClientListFilter::default()).await;
    assert_eq!(bad, Err(CoreError::Internal), "a bug in a source");
}

// --- hard delete --------------------------------------------------------------------------------------------------

#[tokio::test]
async fn delete_leaves_no_value_behind_but_the_contact() {
    let f = Fixture::seeded().await;
    let client = f
        .client(json!({
            "short_code": "SECRET", "billing_name": "SECRET",
            "billing_address": { "line1": "SECRET", "city": "SECRET" }, "billing_siren": SIREN,
        }))
        .await
        .unwrap();
    let client = f
        .update(&client, json!({ "short_code": "SECRET2" }))
        .await
        .unwrap();
    assert!(f.dump().await.contains("SECRET"));
    f.svc.client_delete(client.id).await.unwrap();

    let dump = f.dump().await;
    assert!(!dump.contains("SECRET") && !dump.contains(SIREN), "{dump}");
    assert_eq!(f.svc.client_get(client.id).await, Err(NO_CLIENT));
    assert_eq!(f.svc.client_delete(client.id).await, Err(NO_CLIENT));
    let person = f.svc.person_get(client.contact.id).await.unwrap();
    assert_eq!(person.client, None);

    let id = client.id.to_string();
    let log = f.log().await;
    let rows: Vec<_> = log.iter().filter(|l| l.id == id).collect();
    let what: Vec<_> = rows.iter().map(|l| l.what.as_str()).collect();
    assert_eq!(what, ["client create", "client update", "client delete"]);
    assert!(rows.iter().all(|l| l.before.is_none() && l.after.is_none()));

    // Free to start again, or to go.
    f.create(json!({ "person_id": person.id, "stage": "prospect" }))
        .await
        .unwrap();
}

#[tokio::test]
async fn linked_data_refuses_the_delete() {
    let f = Fixture::seeded().await;
    let client = f.client(json!({})).await.unwrap();
    f.exec(
        "INSERT INTO holder (id, client_id) VALUES ('h', ?)",
        &[&client.id.to_string()],
    )
    .await;
    let before = f.dump().await;
    let linked = Err(conflict("client.has_linked_data"));
    assert_eq!(f.svc.client_delete(client.id).await, linked);
    // Not registered: the foreign key alone refuses, with the same error.
    let unregistered = ContactService::new(f.ctx.clone());
    assert_eq!(unregistered.client_delete(client.id).await, linked);
    assert_eq!(f.dump().await, before);

    // The record itself holds its contact.
    let refused = unregistered.person_delete(client.contact.id).await;
    assert_eq!(refused, Err(conflict("person.has_linked_data")));
    f.exec("DELETE FROM holder", &[]).await;
    f.svc.client_delete(client.id).await.unwrap();
    unregistered.person_delete(client.contact.id).await.unwrap();

    let company = f.company(json!({})).await;
    f.create(json!({ "company_id": company.id, "stage": "prospect" }))
        .await
        .unwrap();
    let refused = unregistered.company_delete(company.id).await;
    assert_eq!(refused, Err(conflict("company.has_linked_data")));
}

#[tokio::test]
async fn only_the_app_hard_deletes() {
    let f = Fixture::seeded().await;
    let client = f.client(json!({})).await.unwrap();
    let mcp = ContactService::new(f.ctx.with_actor(Actor::mcp()));
    let denied = CoreError::PermissionDenied { resource: "client" };
    assert_eq!(mcp.client_delete(client.id).await, Err(denied));
    mcp.client_archive(client.id).await.unwrap();
}

// --- privacy ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let f = Fixture::seeded().await;
    let lost = f.status("Perdu").await;
    f.refs()
        .update(
            lost,
            &RefPatch {
                label: Some("SECRET".into()),
                ..RefPatch::default()
            },
        )
        .await
        .unwrap();
    let person = f.person("SECRET", "SECRET").await.id;
    let fields = json!({
        "person_id": person, "stage": "prospect", "prospect_status_id": lost, "lost_reason": "SECRET",
        "first_contact_date": "1987-06-05", "short_code": "SECRET", "billing_name": "SECRET",
        "billing_address": { "line1": "SECRET", "line2": "SECRET", "postal_code": "SECRET", "city": "SECRET" },
        "billing_siren": SIREN, "billing_vat_number": VAT,
    });
    let create: ClientCreate = serde_json::from_value(fields.clone()).unwrap();
    let patch = ClientPatch::from(create.clone());
    let filter = ClientListFilter {
        query: Some("SECRET".into()),
        ..ClientListFilter::default()
    };
    let mut shown = format!("{create:?} {patch:?} {filter:?}");
    let client = f.svc.client_create(create).await.unwrap();
    let page = f.svc.client_list(&filter).await.unwrap();
    assert_eq!(page.total, 1);
    let person = f.svc.person_get(person).await.unwrap();
    shown += &format!(
        "{client:?} {page:?} {:?} {:?} {:?} {:?} {:?}",
        client.contact,
        client.billing,
        client.billing_address,
        client.prospect_status,
        person.client
    );

    f.person("Autre", "Personne").await;
    let mut errors = vec![f.create(fields).await.unwrap_err()];
    errors.push(
        f.prospect(json!({ "short_code": "SECRET" }))
            .await
            .unwrap_err(),
    );
    for bad in [
        json!({ "source_id": "SECRET" }),
        json!({ "lost_reason": "SECRET".repeat(100) }),
        json!({ "first_contact_date": "SECRET" }),
        json!({ "short_code": "SECRET-" }),
        json!({ "billing_name": "SECRET".repeat(100) }),
        json!({ "billing_address": { "city": "SECRET", "country": "SECRET" } }),
        json!({ "billing_siren": "SECRET" }),
        json!({ "billing_siren": OTHER_SIREN }),
        json!({ "billing_vat_number": "SECRET-" }),
    ] {
        errors.push(f.update(&client, bad).await.unwrap_err());
    }
    for error in errors {
        shown += &format!(" {error} {error:?}");
    }
    for value in ["SECRET", SIREN, OTHER_SIREN, "1987"] {
        assert!(!shown.contains(value), "{value}: {shown}");
    }
    assert!(shown.contains(&client.id.to_string()));
}
