//! `ContactService::find_duplicates` on a temporary database (#60): the rules of `api-contract.md`.

mod common;

use std::time::Instant;

use ContactPointKind::{Email, Phone};
use common::contacts::{Fixture, point};
use harvey_core::contacts::{
    ContactPointInput, ContactPointKind, DuplicateCandidate, DuplicateDraft,
};
use harvey_core::{Id, SEEDED_USER_ID};
use serde_json::{Value, json};

/// A draft as the client sends it.
fn draft(value: Value) -> DuplicateDraft {
    serde_json::from_value(value).unwrap()
}

/// The email and phone points of a stored record.
fn points(emails: &[&str], phones: &[&str]) -> Vec<ContactPointInput> {
    let emails = emails.iter().map(|v| point(Email, v));
    emails
        .chain(phones.iter().map(|v| point(Phone, v)))
        .collect()
}

impl Fixture {
    async fn person(&self, first: &str, last: &str, emails: &[&str], phones: &[&str]) -> Id {
        let input = json!({ "first_name": first, "last_name": last });
        let mut input: harvey_core::contacts::PersonCreate = serde_json::from_value(input).unwrap();
        input.contact_points = points(emails, phones);
        self.svc.person_create(input).await.unwrap().id
    }

    async fn company(
        &self,
        name: &str,
        siren: Option<&str>,
        siret: Option<&str>,
        emails: &[&str],
    ) -> Id {
        let input = json!({ "name": name, "siren": siren, "siret": siret });
        let mut input: harvey_core::contacts::CompanyCreate =
            serde_json::from_value(input).unwrap();
        input.contact_points = points(emails, &[]);
        self.svc.company_create(input).await.unwrap().id
    }

    async fn find(&self, value: Value) -> Vec<DuplicateCandidate> {
        self.svc.find_duplicates(&draft(value)).await.unwrap()
    }

    /// What a candidate list says, without the ids: `name criterion+criterion`, `(archived)` when it is.
    async fn found(&self, value: Value) -> Vec<String> {
        self.find(value)
            .await
            .into_iter()
            .map(|c| {
                let criteria: Vec<String> = c
                    .criteria
                    .iter()
                    .map(|c| {
                        serde_json::to_value(c)
                            .unwrap()
                            .as_str()
                            .unwrap()
                            .to_owned()
                    })
                    .collect();
                let archived = if c.archived { " (archived)" } else { "" };
                format!("{} {}{archived}", c.display_name, criteria.join("+"))
            })
            .collect()
    }
}

fn person_draft(first: &str, last: &str, emails: &[&str], phones: &[&str]) -> Value {
    json!({ "kind": "person", "first_name": first, "last_name": last, "emails": emails, "phones": phones })
}

fn company_draft(name: &str, emails: &[&str]) -> Value {
    json!({ "kind": "company", "name": name, "emails": emails })
}

#[tokio::test]
async fn a_person_needs_the_same_name_and_a_shared_email_or_phone() {
    let f = Fixture::new().await;
    f.person(
        "Jean-Pierre",
        "Lefèvre",
        &["jp@cabinet.fr", "Perso@Mail.FR"],
        &["06 12 34 56 78"],
    )
    .await;
    f.company("Jean-Pierre Lefèvre", None, None, &["jp@cabinet.fr"])
        .await;

    let name = "Jean-Pierre Lefèvre";
    for (first, last, emails, phones, criteria) in [
        (
            "jean pierre",
            "LEFEVRE",
            &["jp@cabinet.fr"][..],
            &[][..],
            Some("email"),
        ),
        (
            "Lefèvre",
            "Jean Pierre",
            &["JP@Cabinet.FR"],
            &[],
            Some("email"),
        ),
        (
            "",
            "  lefevre  pierre jean ",
            &[" jp@cabinet.fr "],
            &[],
            Some("email"),
        ),
        // A secondary email.
        (
            "Jean-Pierre",
            "Lefèvre",
            &["perso@mail.fr"],
            &[],
            Some("email"),
        ),
        (
            "Jean-Pierre",
            "Lefèvre",
            &[],
            &["+33 6 12 34 56 78"],
            Some("phone"),
        ),
        (
            "Jean-Pierre",
            "Lefèvre",
            &[],
            &["0033 6 12 34 56 78"],
            Some("phone"),
        ),
        (
            "Jean-Pierre",
            "Lefèvre",
            &[],
            &["+33 (0)6 12.34.56.78"],
            Some("phone"),
        ),
        (
            "Jean-Pierre",
            "Lefèvre",
            &["jp@cabinet.fr"],
            &["0612345678"],
            Some("email+phone"),
        ),
        (
            "Jean-Pierre",
            "Lefèvre",
            &["other@cabinet.fr"],
            &["0612345679"],
            None,
        ),
        // Homonyms without a shared contact, a shared contact with another name, one word missing.
        ("Jean-Pierre", "Lefèvre", &[], &[], None),
        (
            "Jeanne",
            "Lefèvre",
            &["jp@cabinet.fr"],
            &["0612345678"],
            None,
        ),
        ("", "Lefèvre", &["jp@cabinet.fr"], &[], None),
    ] {
        let want: Vec<String> = criteria
            .map(|c| format!("{name} {c}"))
            .into_iter()
            .collect();
        let value = person_draft(first, last, emails, phones);
        assert_eq!(f.found(value.clone()).await, want, "{value}");
    }
}

#[tokio::test]
async fn a_company_is_found_by_its_siren_or_by_its_name_and_a_contact() {
    let f = Fixture::new().await;
    f.company("SCI Les Tilleuls", None, None, &["sci@tilleuls.fr"])
        .await;
    f.company("Alpha", Some("732829320"), None, &["a@alpha.fr"])
        .await;
    f.company("Bravo", None, Some("35600000000048"), &[]).await;

    let tilleuls = "SCI Les Tilleuls email";
    for (name, emails, want) in [
        ("Les Tilleuls", &["sci@tilleuls.fr"][..], Some(tilleuls)),
        ("les-tilleuls S.C.I.", &["SCI@Tilleuls.fr"], Some(tilleuls)),
        (
            "SARL Les Tilleuls SAS",
            &["sci@tilleuls.fr"],
            Some(tilleuls),
        ),
        ("Les Tilleuls", &[], None),
        ("Les Tilleuls", &["other@tilleuls.fr"], None),
        ("Les Chênes", &["sci@tilleuls.fr"], None),
        // A name that is only a legal form is not the empty name.
        ("SCI", &["sci@tilleuls.fr"], None),
    ] {
        let want: Vec<&str> = want.into_iter().collect();
        assert_eq!(f.found(company_draft(name, emails)).await, want, "{name}");
    }

    for (siren, siret, want) in [
        // SIREN against SIREN, SIRET against SIREN.
        (Some("732 829 320"), None, Some("Alpha siren")),
        (None, Some("732 829 320 00074"), Some("Alpha siren")),
        // SIREN against SIRET, SIRET against SIRET of another establishment.
        (Some("356000000"), None, Some("Bravo siren")),
        (None, Some("35600000000001"), Some("Bravo siren")),
        // Incomplete or another number.
        (Some("73282932"), Some("7328293200007"), None),
        (Some("000000000"), None, None),
    ] {
        let want: Vec<&str> = want.into_iter().collect();
        // Another name, or none yet.
        for name in ["Zulu", ""] {
            let value = json!({ "kind": "company", "name": name, "siren": siren, "siret": siret });
            assert_eq!(f.found(value.clone()).await, want, "{value}");
        }
    }

    // Every criterion that matches is listed, in order.
    let value = json!({
        "kind": "company", "name": "Zulu", "siren": "732829320", "emails": ["a@alpha.fr"],
    });
    assert_eq!(f.found(value).await, ["Alpha siren+email"]);
}

#[tokio::test]
async fn a_company_named_by_its_legal_form_only_is_still_compared() {
    let f = Fixture::new().await;
    f.company("S.A.S.", None, None, &["x@y.fr"]).await;
    assert_eq!(
        f.found(company_draft("sas", &["x@y.fr"])).await,
        ["S.A.S. email"]
    );
    assert!(f.found(company_draft("SARL", &["x@y.fr"])).await.is_empty());
}

#[tokio::test]
async fn a_blank_name_is_not_the_same_as_a_name_without_words() {
    let f = Fixture::new().await;
    f.company(".", None, None, &["x@y.fr"]).await;
    let value =
        json!({ "kind": "company", "name": "", "siren": "732829320", "emails": ["x@y.fr"] });
    assert!(f.found(value).await.is_empty());
}

#[tokio::test]
async fn candidates_are_ordered_capped_and_leave_out_the_excluded_record() {
    let f = Fixture::new().await;
    let email = ["a@b.fr"];
    let phone = ["0612345678"];
    let person = async |first: &str, last: &str, phones: &[&str], archived: bool| {
        let id = f.person(first, last, &email, phones).await;
        if archived {
            f.svc.person_archive(id).await.unwrap();
        }
        id
    };
    person("Ana", "Zoé", &phone, true).await;
    person("zoé", "Ana", &[], false).await;
    let excluded = person("Ana", "Zoe", &phone, false).await;
    let first = person("Ana", "Zoe", &[], false).await;
    let second = person("Ana", "Zoe", &[], false).await;
    person("Ana", "Zoé", &phone, false).await;

    let mut value = person_draft("Ana", "Zoe", &email, &phone);
    // Live before archived, then the most criteria, then the name, then the id; five at most.
    let all = f.find(value.clone()).await;
    assert_eq!(all.len(), 5);
    assert_eq!(all[0].id, excluded);
    assert_eq!(all[2].id, first);
    assert_eq!(all[3].id, second);
    assert!(all.iter().all(|c| !c.archived));

    value["exclude_id"] = json!(excluded.to_string());
    assert_eq!(
        f.found(value).await,
        [
            "Ana Zoé email+phone",
            "Ana Zoe email",
            "Ana Zoe email",
            "zoé Ana email",
            "Ana Zoé email+phone (archived)",
        ]
    );
}

#[tokio::test]
async fn an_incomplete_draft_gives_nothing_and_does_not_read_the_database() {
    let f = Fixture::new().await;
    f.person("Jean", "Dupont", &["j@d.fr"], &["0612345678"])
        .await;
    f.ctx.db().close().await;

    let fifty_one: Vec<String> = (0..50)
        .map(|_| "bad".to_owned())
        .chain(["j@d.fr".to_owned()])
        .collect();
    for value in [
        json!({ "kind": "person", "last_name": "" }),
        person_draft("", "Dupont", &[], &[]),
        person_draft("", "Dupont", &["", " ", "jean@"], &["+", "abc"]),
        person_draft(" ", " - ", &["j@d.fr"], &["0612345678"]),
        json!({ "kind": "person", "last_name": "Dupont", "emails": fifty_one }),
        json!({ "kind": "company", "name": "" }),
        company_draft("Acme", &[]),
        company_draft("", &["j@d.fr"]),
        json!({ "kind": "company", "name": "Acme", "siren": "732829", "siret": "73282932000" }),
    ] {
        assert_eq!(f.find(value.clone()).await, [], "{value}");
    }
    // One that can match does read.
    let complete = draft(person_draft("Jean", "Dupont", &["j@d.fr"], &[]));
    assert!(f.svc.find_duplicates(&complete).await.is_err());
}

#[tokio::test]
async fn the_check_writes_nothing_and_its_types_show_no_value() {
    let f = Fixture::new().await;
    let id = f
        .person("Secretfirst", "Secretlast", &["secret@mail.fr"], &[])
        .await;
    let logged = f.log().await.len();
    let person = draft(person_draft(
        "Secretfirst",
        "Secretlast",
        &["secret@mail.fr"],
        &["0612345678"],
    ));
    let company = draft(json!({
        "kind": "company", "name": "Secretco", "siren": "732829320", "siret": "73282932000074",
        "emails": ["secret@mail.fr"],
    }));
    let found = f.svc.find_duplicates(&person).await.unwrap();
    assert_eq!(
        serde_json::to_value(&found).unwrap(),
        json!([{
            "kind": "person", "id": id.to_string(), "display_name": "Secretfirst Secretlast",
            "criteria": ["email"], "archived": false,
        }])
    );
    assert_eq!(f.log().await.len(), logged);

    let text = format!("{person:?} {company:?} {found:?}");
    for value in ["ecret", "mail.fr", "0612345678", "732829320"] {
        assert!(!text.contains(value), "{value} in {text}");
    }
    assert!(text.contains(&id.to_string()), "{text}");
}

/// 5 000 persons and 2 000 companies, each with an email and a phone.
const DATASET: &[&str] = &[
    "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) \
     INSERT INTO person (id, first_name, last_name, search_name, created_at, updated_at, created_by, updated_by) \
     SELECT printf('01900000-0000-7000-8000-%012d', i), 'Jean', 'Dupont' || (i % 500), 'jean dupont', \
     '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?1, ?1 FROM n",
    "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) \
     INSERT INTO company (id, name, siren, siret, search_name, created_at, updated_at, created_by, updated_by) \
     SELECT printf('01900000-0000-7000-9000-%012d', i), 'SAS Société ' || i, printf('%09d', i), \
     printf('%09d00001', i), 'sas societe', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?1, ?1 FROM n",
    "INSERT INTO contact_point (id, person_id, company_id, kind, value, value_key, is_primary, position, \
     created_at, updated_at, created_by, updated_by) \
     SELECT o.id || k.kind, o.person_id, o.company_id, k.kind, k.prefix || o.n || k.suffix, \
     k.prefix || o.n || k.suffix, 0, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?1, ?1 \
     FROM (SELECT id, id AS person_id, NULL AS company_id, '1' || CAST(substr(id, 25) AS INTEGER) AS n FROM person \
           UNION ALL SELECT id, NULL, id, '2' || CAST(substr(id, 25) AS INTEGER) FROM company) AS o \
     JOIN (SELECT 'email' AS kind, '' AS prefix, '@cabinet.fr' AS suffix \
           UNION ALL SELECT 'phone', '06', '') AS k",
];

/// The time is printed, never asserted: `cargo test -p harvey-core --test duplicates large -- --nocapture`. The query
/// plans are asserted in `harvey_db::repos::duplicate`. The worst case gives every record the same email and phone, a
/// switchboard, so that all their names are read and compared.
#[tokio::test]
async fn a_large_dataset_is_checked() {
    let f = Fixture::new().await;
    let user = SEEDED_USER_ID.to_string();
    for sql in DATASET {
        f.exec(sql, &[&user]).await;
    }
    let measure = async |label: &str, value: Value, expected: usize| {
        let started = Instant::now();
        let found = f.find(value).await;
        println!("find_duplicates, {label}: {:?}", started.elapsed());
        assert_eq!(found.len(), expected, "{label}");
    };
    let company = |email: &str, phone: &str| {
        json!({ "kind": "company", "name": "Société 7", "siren": "000000007",
                "emails": [email], "phones": [phone] })
    };
    let person = person_draft("Jean", "Dupont7", &["17@cabinet.fr"], &["0617"]);
    measure("person", person, 1).await;
    measure("company", company("27@cabinet.fr", "0627"), 1).await;

    f.exec(
        "UPDATE contact_point SET value_key = iif(kind = 'email', 'all@cabinet.fr', '0100000000') WHERE ?1 <> ''",
        &[&user],
    )
    .await;
    let person = person_draft("Jean", "Dupont7", &["all@cabinet.fr"], &["01 00 00 00 00"]);
    measure("person, shared points", person, 5).await;
    let value = company("all@cabinet.fr", "0100000000");
    measure("company, shared points", value, 1).await;
}
