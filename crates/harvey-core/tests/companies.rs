//! The company part of `ContactService` on a temporary database (#55): the rules of `api-contract.md`, the registered
//! address, the search, and the hard delete. What contact points do on any owner is tested in `contacts.rs`.

mod common;

use std::sync::Arc;

use ContactPointKind::{Address, Email, Other, Phone};
use common::T0;
use common::contacts::{
    Fixture, Log, NO_POINT, STALE, invalid, mention_doc, point, primaries, primary, sent_back,
    text_doc, values,
};
use harvey_core::contacts::{
    ArchivedFilter, Company, CompanyCreate, CompanyListFilter, CompanyMentionSource, CompanyPatch,
    CompanySort, ContactPointInput, ContactPointKind, ContactService, PersonCreate,
};
use harvey_core::richtext::{
    DELETED_MENTION_LABEL, MentionEntity, MentionRegistry, MentionResolver, MentionTarget,
    Resolution, RichTextDocument,
};
use harvey_core::settings::SortDirection;
use harvey_core::{Actor, CoreError, Id, UtcInstant};
use serde_json::{Value, json};

const SIREN: &str = "732829320";
const SIRET: &str = "73282932000074";
const VAT: &str = "FR44732829320";

const LINKED: CoreError = CoreError::Conflict {
    key: "company.has_linked_data",
};
const NO_COMPANY: CoreError = CoreError::NotFound { entity: "company" };

impl Fixture {
    async fn create(&self, fields: Value) -> Result<Company, CoreError> {
        self.svc
            .company_create(serde_json::from_value(fields).unwrap())
            .await
    }

    async fn update(&self, company: &Company, fields: Value) -> Result<Company, CoreError> {
        let patch: CompanyPatch = serde_json::from_value(fields).unwrap();
        self.patch(company, patch).await
    }

    async fn patch(&self, company: &Company, patch: CompanyPatch) -> Result<Company, CoreError> {
        self.svc
            .company_update(company.id, &patch, company.updated_at)
            .await
    }

    async fn set_points(
        &self,
        company: &Company,
        points: Vec<ContactPointInput>,
    ) -> Result<Company, CoreError> {
        let patch = CompanyPatch {
            contact_points: Some(points),
            ..CompanyPatch::default()
        };
        self.patch(company, patch).await
    }

    /// The names a search finds.
    async fn search(&self, query: &str) -> Vec<String> {
        let filter = CompanyListFilter {
            query: Some(query.into()),
            ..CompanyListFilter::default()
        };
        self.names(&filter).await
    }

    async fn names(&self, filter: &CompanyListFilter) -> Vec<String> {
        let page = self.svc.company_list(filter).await.unwrap();
        page.rows.into_iter().map(|r| r.name).collect()
    }
}

fn new_company(name: &str) -> CompanyCreate {
    serde_json::from_value(json!({ "name": name })).unwrap()
}

fn labelled(kind: ContactPointKind, value: &str, label: &str) -> ContactPointInput {
    ContactPointInput {
        label: Some(label.into()),
        ..point(kind, value)
    }
}

// --- validation ---------------------------------------------------------------------------------------------------

#[tokio::test]
async fn refused_fields() {
    let f = Fixture::new().await;
    let long = |n: usize| "é".repeat(n);
    let refused = [
        (json!({ "name": "" }), "name", "company.name_required"),
        (
            json!({ "name": " \u{a0}" }),
            "name",
            "company.name_required",
        ),
        (json!({ "name": long(201) }), "name", "company.too_long"),
        (
            json!({ "legal_form": long(101) }),
            "legal_form",
            "company.too_long",
        ),
        // SIREN: Luhn, length, digits.
        (
            json!({ "siren": "732829321" }),
            "siren",
            "company.siren_invalid",
        ),
        (
            json!({ "siren": "73282932" }),
            "siren",
            "company.siren_invalid",
        ),
        (
            json!({ "siren": "73282932A" }),
            "siren",
            "company.siren_invalid",
        ),
        // SIRET: Luhn, length, La Poste's digit sum.
        (
            json!({ "siret": "73282932000075" }),
            "siret",
            "company.siret_invalid",
        ),
        (json!({ "siret": SIREN }), "siret", "company.siret_invalid"),
        (
            json!({ "siret": "35600000000002" }),
            "siret",
            "company.siret_invalid",
        ),
        (
            json!({ "siren": "356000000", "siret": SIRET }),
            "siret",
            "company.siret_siren_mismatch",
        ),
        // VAT: French form and key, other formats.
        (
            json!({ "vat_number": "FR45732829320" }),
            "vat_number",
            "company.vat_number_invalid",
        ),
        (
            json!({ "vat_number": "FR123" }),
            "vat_number",
            "company.vat_number_invalid",
        ),
        (
            json!({ "vat_number": "DE1" }),
            "vat_number",
            "company.vat_number_invalid",
        ),
        (
            json!({ "vat_number": "DE1234567890123" }),
            "vat_number",
            "company.vat_number_invalid",
        ),
        (
            json!({ "vat_number": SIREN }),
            "vat_number",
            "company.vat_number_invalid",
        ),
        (
            json!({ "vat_number": "DE-123456789" }),
            "vat_number",
            "company.vat_number_invalid",
        ),
        (
            json!({ "siren": "356000000", "vat_number": VAT }),
            "vat_number",
            "company.vat_siren_mismatch",
        ),
        (
            json!({ "notes": { "a": 1 } }),
            "notes",
            "rich_text.invalid_json",
        ),
        (
            json!({ "contact_points": [{ "kind": "email", "value": "x" }] }),
            "contact_points.0.value",
            "contact_point.email_invalid",
        ),
        // The first failure in the order of the table.
        (
            json!({
                "contact_points": [{ "kind": "email" }], "notes": 1, "website": "x", "vat_number": "x", "siret": "x",
                "siren": "x", "legal_form": long(101),
            }),
            "legal_form",
            "company.too_long",
        ),
        (
            json!({ "vat_number": "x", "siret": "x", "siren": "x" }),
            "siren",
            "company.siren_invalid",
        ),
        (
            json!({ "vat_number": "x", "siret": SIRET, "siren": "356000000" }),
            "siret",
            "company.siret_siren_mismatch",
        ),
        (
            json!({ "website": "x", "vat_number": "x" }),
            "vat_number",
            "company.vat_number_invalid",
        ),
        (
            json!({ "notes": 1, "website": "x" }),
            "website",
            "company.website_invalid",
        ),
        (
            json!({ "contact_points": [{ "kind": "email" }], "notes": 1 }),
            "notes",
            "rich_text.invalid_json",
        ),
    ];
    let too_long = format!("https://a.fr/{}", "a".repeat(2036));
    let websites = [
        "http://exemple.fr",
        "www.exemple.fr",
        "mailto:a@b.fr",
        "tel:17",
        "harvey://company/1",
        "javascript:alert(1)",
        "https://",
        "https://a b.fr",
        &too_long,
    ]
    .map(|website| {
        (
            json!({ "website": website }),
            "website",
            "company.website_invalid",
        )
    });
    let company = f.svc.company_create(new_company("ACME")).await.unwrap();
    for (fields, field, key) in refused.into_iter().chain(websites) {
        let error = Err(invalid(field, key));
        assert_eq!(f.update(&company, fields.clone()).await, error, "{fields}");
        let mut create = json!({ "name": "ACME" });
        create
            .as_object_mut()
            .unwrap()
            .extend(fields.as_object().unwrap().clone());
        assert_eq!(f.create(create).await, error, "{fields}");
    }
    assert_eq!(f.logged(0).await, ["company create"], "nothing was written");
}

#[tokio::test]
async fn accepted_fields_are_normalised() {
    let f = Fixture::new().await;
    let long = |n: usize| "é".repeat(n);
    let longest = format!("https://a.fr/{}", "a".repeat(2035));
    for (field, sent, stored) in [
        ("name", " Société  Générale ", Some("Société  Générale")),
        ("name", &long(200), Some(long(200).as_str())),
        ("legal_form", " SAS ", Some("SAS")),
        ("legal_form", &long(100), Some(long(100).as_str())),
        ("legal_form", " ", None),
        ("siren", " 732 829\u{a0}320 ", Some(SIREN)),
        ("siren", "\u{202f}", None),
        ("siret", "732 829 320\u{202f}00074", Some(SIRET)),
        // La Poste: the digit sum, and the head office that follows Luhn.
        ("siret", "356 000 000 00001", Some("35600000000001")),
        ("siret", "356 000 000 00048", Some("35600000000048")),
        ("vat_number", "fr 44 732 829 320", Some(VAT)),
        ("vat_number", "de 123456789", Some("DE123456789")),
        ("vat_number", "NL123456789B01", Some("NL123456789B01")),
        ("vat_number", "", None),
        (
            "website",
            " https://exemple.fr/a ",
            Some("https://exemple.fr/a"),
        ),
        ("website", &longest, Some(longest.as_str())),
        ("website", "", None),
    ] {
        let mut fields = json!({ "name": "ACME" });
        fields[field] = json!(sent);
        let company = f.create(fields).await.unwrap();
        let shown = serde_json::to_value(&company).unwrap();
        assert_eq!(shown[field], json!(stored), "{field} {sent:?}");
    }
}

#[tokio::test]
async fn a_change_is_checked_against_the_stored_fields() {
    let f = Fixture::new().await;
    let siret = f
        .create(json!({ "name": "A", "siren": SIREN, "siret": SIRET }))
        .await
        .unwrap();
    let other = json!({ "siren": "356000000" });
    let refused = Err(invalid("siret", "company.siret_siren_mismatch"));
    assert_eq!(f.update(&siret, other.clone()).await, refused);

    let vat = f
        .create(json!({ "name": "B", "vat_number": VAT }))
        .await
        .unwrap();
    assert_eq!(vat.siren, None, "nothing is guessed");
    let refused = Err(invalid("vat_number", "company.vat_siren_mismatch"));
    assert_eq!(f.update(&vat, other.clone()).await, refused);

    // Together they go through, and so does a foreign number, which has no SIREN.
    let both = json!({ "siren": "356000000", "vat_number": "FR39356000000" });
    assert!(f.update(&vat, both).await.is_ok());
    let cleared = json!({ "siren": "356000000", "siret": "", "vat_number": "DE123456789" });
    let siret = f.update(&siret, cleared).await.unwrap();
    assert_eq!(siret.siret, None);
}

// --- create, read, update -----------------------------------------------------------------------------------------

#[tokio::test]
async fn create_then_get() {
    let f = Fixture::new().await;
    let company = f
        .create(json!({
            "name": "ACME", "legal_form": "SAS", "siren": SIREN, "siret": SIRET, "vat_number": VAT,
            "website": "https://acme.fr", "notes": text_doc("bonjour"),
            "contact_points": [{ "kind": "email", "value": "e@d.fr", "is_primary": true }],
        }))
        .await
        .unwrap();
    assert_eq!((company.created_at, company.updated_at), (T0, T0));
    assert_eq!(
        company
            .notes
            .as_ref()
            .unwrap()
            .to_rich_text()
            .unwrap()
            .text(),
        "bonjour"
    );
    assert_eq!(primaries(&company.contact_points), ["e@d.fr"]);
    assert_eq!(f.svc.company_get(company.id).await.unwrap(), company);

    assert_eq!(
        f.logged(0).await,
        ["company create", "contact_point create"]
    );
    let log = f.log().await;
    let after = log[0].after.as_ref().unwrap();
    assert_eq!(after["siren"], json!(SIREN));
    assert_eq!(
        after["notes_json"],
        json!({ "changed": true }),
        "the notes are elided"
    );
    assert!(after.get("notes_text").is_none());
    let point = log[1].after.as_ref().unwrap();
    assert_eq!(point["company_id"], json!(company.id));

    assert_eq!(f.svc.company_get(Id::new()).await, Err(NO_COMPANY));
    let foreign = CompanyCreate {
        contact_points: sent_back(&company.contact_points),
        ..new_company("Autre")
    };
    assert_eq!(f.svc.company_create(foreign).await, Err(NO_POINT));
}

#[tokio::test]
async fn update_sets_clears_and_keeps() {
    let f = Fixture::new().await;
    let company = f
        .create(json!({
            "name": "ACME", "legal_form": "SAS", "siren": SIREN, "website": "https://acme.fr",
            "notes": text_doc("bonjour"), "contact_points": [{ "kind": "other", "value": "x" }],
        }))
        .await
        .unwrap();
    f.clock
        .set(UtcInstant::from_millisecond_unchecked(1_780_000_001_000));
    let patch = json!({ "name": "Élan", "website": "", "notes": [], "siret": SIRET });
    let after = f.update(&company, patch).await.unwrap();
    assert_eq!((after.name.as_str(), &after.website), ("Élan", &None));
    assert_eq!(after.notes, None);
    assert_eq!(after.siret.as_deref(), Some(SIRET));
    assert_eq!(after.legal_form, company.legal_form, "left out: kept");
    assert_eq!(after.siren, company.siren);
    assert_eq!(after.contact_points, company.contact_points);
    assert_eq!(after.updated_at, f.ctx.clock().now());
    assert_eq!(after.created_at, company.created_at);
    assert_eq!(f.logged(2).await, ["company update"]);
    assert_eq!(f.search("elan").await, ["Élan"]);
    assert!(f.search("acme").await.is_empty(), "the search name follows");
}

#[tokio::test]
async fn a_stale_version_writes_nothing() {
    let f = Fixture::new().await;
    let first = f.svc.company_create(new_company("ACME")).await.unwrap();
    // Same millisecond: the version still moves, by a change of the points alone.
    let second = f
        .set_points(&first, vec![point(Email, "a@b.fr")])
        .await
        .unwrap();
    assert!(second.updated_at > first.updated_at);
    assert_eq!(f.update(&first, json!({ "name": "B" })).await, Err(STALE));
    assert_eq!(f.set_points(&first, vec![]).await, Err(STALE));
    assert_eq!(f.svc.company_get(first.id).await.unwrap(), second);
    let unknown = f
        .svc
        .company_update(Id::new(), &CompanyPatch::default(), T0)
        .await;
    assert_eq!(unknown, Err(NO_COMPANY));
}

#[tokio::test]
async fn archive_and_restore() {
    let f = Fixture::new().await;
    let company = f.svc.company_create(new_company("ACME")).await.unwrap();
    let archived = f.svc.company_archive(company.id).await.unwrap();
    assert_eq!(archived.archived_at, Some(T0));
    assert!(archived.updated_at > company.updated_at);
    assert_eq!(f.svc.company_archive(company.id).await.unwrap(), archived);
    let restored = f.svc.company_restore(company.id).await.unwrap();
    assert_eq!(restored.archived_at, None);
    assert_eq!(f.svc.company_restore(company.id).await.unwrap(), restored);
    assert_eq!(
        f.logged(1).await,
        ["company archive", "company restore"],
        "the repeated calls wrote nothing"
    );
    for done in [
        f.svc.company_archive(Id::new()).await,
        f.svc.company_restore(Id::new()).await,
    ] {
        assert_eq!(done, Err(NO_COMPANY));
    }
}

// --- nested contact points ----------------------------------------------------------------------------------------

#[tokio::test]
async fn points_are_added_changed_removed_and_reordered() {
    let f = Fixture::new().await;
    let company = CompanyCreate {
        contact_points: vec![
            primary(Email, "a@b.fr"),
            point(Phone, "17"),
            point(Address, "Rue A"),
        ],
        ..new_company("ACME")
    };
    let company = f.svc.company_create(company).await.unwrap();
    let skip = f.log().await.len();

    let mut points = sent_back(&company.contact_points);
    points.remove(1);
    points.rotate_right(1);
    points.push(primary(Email, "c@d.fr"));
    let after = f.set_points(&company, points).await.unwrap();
    assert_eq!(values(&after.contact_points), ["Rue A", "a@b.fr", "c@d.fr"]);
    assert_eq!(primaries(&after.contact_points), ["c@d.fr"]);
    assert_eq!(
        f.logged(skip).await,
        [
            "company update",
            "contact_point delete",
            "contact_point update",
            "contact_point update",
            "contact_point create"
        ]
    );

    // A person's point is not the company's.
    let person = PersonCreate {
        contact_points: vec![point(Email, "a@b.fr")],
        ..serde_json::from_value(json!({ "last_name": "Dupont" })).unwrap()
    };
    let person = f.svc.person_create(person).await.unwrap();
    let theirs = sent_back(&person.contact_points);
    assert_eq!(f.set_points(&after, theirs).await, Err(NO_POINT));
}

#[tokio::test]
async fn the_registered_address_has_one_label() {
    let f = Fixture::new().await;
    let variants = [
        "Siège social",
        "siège social",
        " SIEGE  SOCIAL ",
        "Sie\u{300}ge\u{a0}social",
    ];
    let mut points: Vec<ContactPointInput> = variants
        .iter()
        .map(|label| labelled(Address, "Rue A", label))
        .collect();
    // Not another label, nor another kind.
    points.push(labelled(Address, "Rue B", "Siège social 2"));
    points.push(labelled(Phone, "17", "siege social"));
    let labels = |points: &[harvey_core::contacts::ContactPoint]| -> Vec<String> {
        points.iter().map(|p| p.label.clone().unwrap()).collect()
    };
    let company = CompanyCreate {
        contact_points: points.clone(),
        ..new_company("ACME")
    };
    let company = f.svc.company_create(company).await.unwrap();
    let mut want = vec!["Siège social"; 4];
    want.extend(["Siège social 2", "siege social"]);
    assert_eq!(labels(&company.contact_points), want);

    // The label as the user typed it is the stored one: nothing to write.
    let writes = f.log().await.len();
    let mut again = sent_back(&company.contact_points);
    for (point, label) in again.iter_mut().zip(variants) {
        point.label = Some(label.into());
    }
    assert_eq!(f.set_points(&company, again).await.unwrap(), company);
    assert_eq!(f.log().await.len(), writes);

    // A person's label stays as typed.
    let person = PersonCreate {
        contact_points: points.split_off(1),
        ..serde_json::from_value(json!({ "last_name": "Dupont" })).unwrap()
    };
    let person = f.svc.person_create(person).await.unwrap();
    assert_eq!(
        labels(&person.contact_points)[..2],
        ["siège social", "SIEGE  SOCIAL"]
    );
}

#[tokio::test]
async fn a_no_op_writes_and_logs_nothing() {
    let f = Fixture::new().await;
    let company = f
        .create(json!({
            "name": "ACME", "siren": SIREN, "siret": SIRET, "vat_number": VAT, "notes": text_doc("bonjour"),
            "contact_points": [{ "kind": "address", "city": "Lyon", "label": "siege social" }],
        }))
        .await
        .unwrap();
    f.clock
        .set(UtcInstant::from_millisecond_unchecked(1_780_000_001_000));
    let same = CompanyPatch {
        name: Some(" ACME ".into()),
        legal_form: Some(String::new()),
        siren: Some("732 829 320".into()),
        siret: Some("732 829 320 00074".into()),
        vat_number: Some("fr 44 732829320".into()),
        notes: company.notes.clone(),
        contact_points: Some(sent_back(&company.contact_points)),
        ..CompanyPatch::default()
    };
    for patch in [CompanyPatch::default(), same] {
        assert_eq!(f.patch(&company, patch).await.unwrap(), company);
    }
    assert_eq!(f.log().await.len(), 2);
}

// --- list ---------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn search() {
    let f = Fixture::new().await;
    for fields in [
        json!({
            "name": "Société Générale", "siren": SIREN, "siret": SIRET,
            "contact_points": [
                { "kind": "email", "value": "Contact@SG-exemple.fr" },
                { "kind": "phone", "value": "+33 6 12 34 56 78" },
            ],
        }),
        // A SIRET alone.
        json!({ "name": "La Poste 73", "siret": "35600000000048" }),
        json!({ "name": "Lecœur" }),
    ] {
        f.create(fields).await.unwrap();
    }
    let (sg, poste, lecoeur) = ("Société Générale", "La Poste 73", "Lecœur");
    for (query, want) in [
        ("societe generale", vec![sg]),
        ("GÉNÉRALE soc", vec![sg]),
        ("lecoeur", vec![lecoeur]),
        ("sg-exemple", vec![sg]),
        ("generale contact@", vec![sg]),
        // The SIREN or the SIRET: a part, spaces anywhere, with a word of the name.
        ("732829320", vec![sg]),
        ("829", vec![sg]),
        ("732 829 320", vec![sg]),
        ("73 28 29", vec![sg]),
        ("8 2 9", vec![sg]),
        ("\u{a0}732\u{202f}829 ", vec![sg]),
        ("732 829 320 00074", vec![sg]),
        ("35600000000048", vec![poste]),
        ("generale 829", vec![sg]),
        ("poste 829", vec![]),
        // Too short for an identifier: the name only.
        ("73", vec![poste]),
        ("7 3", vec![poste]),
        ("35", vec![]),
        ("generale 82", vec![]),
        // The phone.
        ("06 12 34", vec![sg]),
        ("+33 6 12", vec![sg]),
        ("%", vec![]),
        ("  ", vec![poste, lecoeur, sg]),
    ] {
        assert_eq!(f.search(query).await, want, "{query:?}");
    }
}

#[tokio::test]
async fn list_filters_sorts_and_pages() {
    let f = Fixture::new().await;
    let mut ids = Vec::new();
    for (i, (name, form)) in [("Élan", "SAS"), ("Adam", "sarl"), ("Zola", "SCI")]
        .into_iter()
        .enumerate()
    {
        let at = i64::try_from(i).unwrap() * 1000;
        f.clock.set(UtcInstant::from_millisecond_unchecked(
            T0.as_millisecond() + at,
        ));
        let company = f
            .create(json!({
                "name": name, "legal_form": form, "siren": SIREN,
                "contact_points": [
                    { "kind": "address", "city": "Lyon", "is_primary": true },
                    { "kind": "address", "city": "Paris", "label": "siege social" },
                    { "kind": "email", "value": "x@b.fr" },
                    { "kind": "email", "value": "y@b.fr", "is_primary": true },
                    { "kind": "phone", "value": "17" },
                ],
            }))
            .await
            .unwrap();
        ids.push(company.id);
    }
    f.clock.set(UtcInstant::from_millisecond_unchecked(
        T0.as_millisecond() + 5000,
    ));
    f.svc.company_archive(ids[0]).await.unwrap();

    let all = CompanyListFilter {
        archived: ArchivedFilter::Include,
        ..CompanyListFilter::default()
    };
    let only = CompanyListFilter {
        archived: ArchivedFilter::Only,
        ..all.clone()
    };
    assert_eq!(
        f.names(&CompanyListFilter::default()).await,
        ["Adam", "Zola"]
    );
    assert_eq!(f.names(&all).await, ["Adam", "Élan", "Zola"]);
    assert_eq!(f.names(&only).await, ["Élan"]);

    for (forms, want) in [
        (vec!["SARL"], vec!["Adam"]),
        (vec!["sas", "SCI"], vec!["Élan", "Zola"]),
        (vec!["SA"], vec![]),
        (vec!["", " \u{a0} "], vec!["Adam", "Élan", "Zola"]),
        (vec!["", " SARL "], vec!["Adam"]),
    ] {
        let filter = CompanyListFilter {
            legal_forms: forms.into_iter().map(str::to_owned).collect(),
            ..all.clone()
        };
        assert_eq!(f.names(&filter).await, want);
    }

    for (sort, direction, want) in [
        (
            CompanySort::Name,
            SortDirection::Desc,
            ["Zola", "Élan", "Adam"],
        ),
        (
            CompanySort::Created,
            SortDirection::Asc,
            ["Élan", "Adam", "Zola"],
        ),
        (
            CompanySort::Updated,
            SortDirection::Asc,
            ["Adam", "Zola", "Élan"],
        ),
    ] {
        let filter = CompanyListFilter {
            sort,
            direction,
            ..all.clone()
        };
        assert_eq!(f.names(&filter).await, want, "{sort:?}");
    }

    let page = CompanyListFilter {
        offset: 1,
        limit: 1,
        ..all.clone()
    };
    let page = f.svc.company_list(&page).await.unwrap();
    assert_eq!((page.total, page.rows.len()), (3, 1));
    let row = &page.rows[0];
    assert_eq!((row.id, row.name.as_str()), (ids[0], "Élan"));
    assert_eq!(row.legal_form.as_deref(), Some("SAS"));
    assert_eq!(row.siren.as_deref(), Some(SIREN));
    assert_eq!(row.city.as_deref(), Some("Paris"), "the registered address");
    assert_eq!(row.email.as_deref(), Some("y@b.fr"));
    assert_eq!(row.phone.as_deref(), Some("17"));
    assert!(row.archived_at.is_some());

    for limit in [0, 501] {
        let filter = CompanyListFilter {
            limit,
            ..all.clone()
        };
        let refused = Err(invalid("limit", "company.limit_invalid"));
        assert_eq!(f.svc.company_list(&filter).await, refused);
    }
    let query = |n: usize| CompanyListFilter {
        query: Some(format!(" {} ", "é".repeat(n))),
        limit: 500,
        ..all.clone()
    };
    let refused = Err(invalid("query", "company.too_long"));
    assert_eq!(f.svc.company_list(&query(201)).await, refused);
    assert_eq!(f.svc.company_list(&query(200)).await.unwrap().total, 0);
}

// --- mentions -----------------------------------------------------------------------------------------------------

#[tokio::test]
async fn mentions_show_the_current_name() {
    let f = Fixture::new().await;
    let company = f.svc.company_create(new_company("ACME")).await.unwrap();
    let target = |id| MentionTarget {
        entity: MentionEntity::Company,
        id,
    };
    let (known, unknown) = (target(company.id), target(Id::new()));
    let mut registry = MentionRegistry::default();
    registry.register(Arc::new(CompanyMentionSource));
    let present = |label: &str, archived| Resolution::Present {
        label: label.into(),
        archived,
    };

    let company = f.update(&company, json!({ "name": "Élan" })).await.unwrap();
    for archived in [false, true] {
        if archived {
            f.svc.company_archive(company.id).await.unwrap();
        }
        let resolved = registry.resolve(&f.ctx, &[known, unknown]).await.unwrap();
        assert_eq!(resolved, [present("Élan", archived), Resolution::Deleted]);
    }
}

// --- hard delete --------------------------------------------------------------------------------------------------

#[tokio::test]
async fn delete_leaves_no_value_behind() {
    let f = Fixture::new().await;
    let company = f
        .create(json!({
            "name": "SECRETname", "legal_form": "SECRETform", "siren": SIREN, "siret": SIRET, "vat_number": VAT,
            "website": "https://SECRET.fr", "notes": text_doc("SECRETnotes"),
            "contact_points": [
                { "kind": "email", "value": "SECRETold@b.fr" },
                { "kind": "address", "address_line1": "SECRETstreet", "city": "SECRETcity", "label": "SECRETlabel" },
            ],
        }))
        .await
        .unwrap();
    // The email is changed, then removed: its diffs stay behind until the delete.
    let mut points = sent_back(&company.contact_points);
    points[0].value = Some("SECRETnew@b.fr".into());
    let company = f.set_points(&company, points).await.unwrap();
    let removed = company.contact_points[0].id;
    let rest = sent_back(&company.contact_points).split_off(1);
    let company = f.set_points(&company, rest).await.unwrap();

    // Another company and a person mention it.
    let mention = mention_doc("company", company.id, "SECRETname");
    let other = f
        .create(json!({ "name": "Autre", "notes": mention }))
        .await
        .unwrap();
    let person: PersonCreate =
        serde_json::from_value(json!({ "last_name": "Dupont", "notes": mention })).unwrap();
    let person = f.svc.person_create(person).await.unwrap();
    let skip = f.log().await.len();
    assert!(f.dump().await.contains("SECRET"));

    f.svc.company_delete(company.id).await.unwrap();

    let dump = f.dump().await;
    for value in ["SECRET", "secret", SIREN] {
        assert!(!dump.contains(value), "{value}: {dump}");
    }
    assert_eq!(f.svc.company_get(company.id).await, Err(NO_COMPANY));

    let deleted = format!("Voir @{DELETED_MENTION_LABEL}");
    let text = |notes: Option<RichTextDocument>| -> String {
        let notes = notes.unwrap().to_rich_text().unwrap();
        notes.text().into()
    };
    let other_after = f.svc.company_get(other.id).await.unwrap();
    assert!(other_after.updated_at > other.updated_at);
    assert_eq!(text(other_after.notes), deleted);
    assert_eq!(
        text(f.svc.person_get(person.id).await.unwrap().notes),
        deleted
    );

    let mut logged = f.logged(skip).await;
    logged[..2].sort();
    assert_eq!(
        logged,
        [
            "company update",
            "person update",
            "contact_point delete",
            "company delete"
        ]
    );
    // Every row of the company and of its points, the removed one included, is empty but still there.
    let gone = [company.id, removed, company.contact_points[0].id].map(|id| id.to_string());
    let log = f.log().await;
    let rows: Vec<&Log> = log.iter().filter(|l| gone.contains(&l.id)).collect();
    assert_eq!(rows.len(), 3 + 1 + 3 + 2 + 1);
    assert!(rows.iter().all(|l| l.before.is_none() && l.after.is_none()));

    assert_eq!(f.svc.company_delete(company.id).await, Err(NO_COMPANY));
}

#[tokio::test]
async fn linked_data_refuses_the_delete() {
    let f = Fixture::new().await;
    let company = CompanyCreate {
        contact_points: vec![point(Other, "x")],
        notes: Some(text_doc("bonjour")),
        ..new_company("ACME")
    };
    let company = f.svc.company_create(company).await.unwrap();
    let mention = mention_doc("company", company.id, "ACME");
    f.create(json!({ "name": "Autre", "notes": mention }))
        .await
        .unwrap();
    f.exec(
        "INSERT INTO holder (id, company_id) VALUES ('h', ?)",
        &[&company.id.to_string()],
    )
    .await;
    let before = f.dump().await;
    assert_eq!(f.svc.company_delete(company.id).await, Err(LINKED));
    // A column nobody registered: the foreign key refuses, with the same error, and everything rolls back.
    let unregistered = ContactService::new(f.ctx.clone());
    assert_eq!(unregistered.company_delete(company.id).await, Err(LINKED));
    assert_eq!(f.dump().await, before);

    f.exec("UPDATE holder SET company_id = NULL", &[]).await;
    f.svc.company_delete(company.id).await.unwrap();
}

#[tokio::test]
async fn only_the_app_hard_deletes() {
    let f = Fixture::new().await;
    let company = f.svc.company_create(new_company("ACME")).await.unwrap();
    let mcp = ContactService::new(f.ctx.with_actor(Actor::mcp()));
    let denied = CoreError::PermissionDenied {
        resource: "company",
    };
    assert_eq!(mcp.company_delete(company.id).await, Err(denied));
    assert!(
        mcp.company_archive(company.id).await.is_ok(),
        "the rest is open"
    );
}

// --- privacy ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let f = Fixture::new().await;
    let fields = json!({
        "name": "SECRET", "legal_form": "SECRET", "siren": SIREN, "siret": SIRET, "vat_number": VAT,
        "website": "https://SECRET.fr", "notes": text_doc("SECRET"),
        "contact_points": [
            { "kind": "email", "value": "SECRET@b.fr", "label": "SECRET" },
            { "kind": "address", "address_line1": "SECRET", "city": "SECRET" },
        ],
    });
    let create: CompanyCreate = serde_json::from_value(fields.clone()).unwrap();
    let patch: CompanyPatch = serde_json::from_value(fields).unwrap();
    let filter = CompanyListFilter {
        query: Some("SECRET".into()),
        legal_forms: vec!["SECRET".into()],
        ..CompanyListFilter::default()
    };
    let mut shown = format!("{create:?} {patch:?} {filter:?}");
    let company = f.svc.company_create(create).await.unwrap();
    let page = f.svc.company_list(&filter).await.unwrap();
    assert_eq!(page.total, 1);
    shown += &format!("{company:?} {page:?}");

    for bad in [
        json!({ "siren": "SECRET" }),
        json!({ "siret": "SECRET" }),
        json!({ "siren": "356000000" }),
        json!({ "vat_number": "SECRET-" }),
        json!({ "website": "http://SECRET.fr" }),
        json!({ "notes": "SECRET" }),
        json!({ "contact_points": [{ "kind": "email", "value": "SECRET" }] }),
    ] {
        let error = f.update(&company, bad).await.unwrap_err();
        shown += &format!("{error} {error:?}");
    }
    for value in ["SECRET", SIREN, "356000000"] {
        assert!(!shown.contains(value), "{value}: {shown}");
    }
    assert!(shown.contains(&company.id.to_string()));
}
