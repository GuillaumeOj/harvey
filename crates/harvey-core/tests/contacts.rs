//! `ContactService` on a temporary database (#54): the rules of `api-contract.md`, nested contact points, versions,
//! the search, and the hard delete.

use std::sync::Arc;

use ContactPointKind::{Address, Email, Other, Phone};
use harvey_core::contacts::{
    ArchivedFilter, Civility, CivilityPatch, ContactPointInput, ContactPointKind, ContactService,
    Person, PersonCreate, PersonListFilter, PersonPatch, PersonSort,
};
use harvey_core::linked_data::LinkedData;
use harvey_core::migrate::testing::migrated_to;
use harvey_core::richtext::{DELETED_MENTION_LABEL, RichTextDocument};
use harvey_core::settings::SortDirection;
use harvey_core::{Actor, CoreError, Ctx, FakeClock, Id, UtcInstant};
use harvey_db::{DataDir, MIGRATIONS, Migration};
use serde_json::{Value, json};
use sqlx::AssertSqlSafe;

/// 2026-05-28 in Paris.
const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);

const HOLDER_SQL: &str = "CREATE TABLE holder (id TEXT NOT NULL PRIMARY KEY, \
    person_id TEXT NULL REFERENCES person (id) ON DELETE RESTRICT) STRICT;";

static LINKS: &[LinkedData] = &[LinkedData {
    target: "person",
    table: "holder",
    column: "person_id",
}];

struct Fixture {
    _tmp: tempfile::TempDir,
    clock: FakeClock,
    ctx: Ctx,
    svc: ContactService,
}

impl Fixture {
    /// The latest schema plus `holder`, whose `person_id` is registered as linked data.
    async fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let version = MIGRATIONS.last().unwrap().version + 1;
        let mut migrations: Vec<Migration<'_>> = MIGRATIONS.to_vec();
        migrations.push(Migration {
            version,
            name: "holder",
            sql: HOLDER_SQL,
        });
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let db = Arc::new(migrated_to(dir, version, &migrations).await.unwrap());
        let clock = FakeClock::new(T0);
        let ctx = Ctx::new(db, Arc::new(clock.clone()), Actor::app());
        let svc = ContactService::with_links(ctx.clone(), LINKS);
        Self {
            _tmp: tmp,
            clock,
            ctx,
            svc,
        }
    }

    /// Runs `sql` with `binds`, behind the service's back.
    async fn exec(&self, sql: &'static str, binds: &[&str]) {
        harvey_db::write(self.ctx.db(), |c| {
            Box::pin(async move {
                let mut query = sqlx::query(sql);
                for bind in binds {
                    query = query.bind((*bind).to_owned());
                }
                query.execute(c).await?;
                Ok::<_, CoreError>(())
            })
        })
        .await
        .unwrap();
    }

    async fn log(&self) -> Vec<Log> {
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let rows: Vec<LogRow> =
                        sqlx::query_as(
                            "SELECT entity, entity_id, action, before_json, after_json FROM change_log ORDER BY id",
                        )
                        .fetch_all(c)
                        .await?;
                    Ok(rows)
                })
            })
            .await
            .unwrap()
            .into_iter()
            .map(|(entity, id, action, before, after)| Log {
                what: format!("{entity} {action}"),
                id,
                before: before.map(|b| serde_json::from_str(&b).unwrap()),
                after: after.map(|a| serde_json::from_str(&a).unwrap()),
            })
            .collect()
    }

    /// The `entity action` of the rows after the first `skip`.
    async fn logged(&self, skip: usize) -> Vec<String> {
        self.log()
            .await
            .into_iter()
            .skip(skip)
            .map(|l| l.what)
            .collect()
    }

    /// Every text of every table, one string.
    async fn dump(&self) -> String {
        let mut out = String::new();
        for (table, columns) in [
            (
                "person",
                "concat_ws('|', id, first_name, last_name, birth_date, birth_place, nationality, profession, \
                 notes_json, notes_text, search_name)",
            ),
            (
                "contact_point",
                "concat_ws('|', id, person_id, label, value, value_key, address_line1, city)",
            ),
            (
                "change_log",
                "concat_ws('|', entity, action, before_json, after_json)",
            ),
        ] {
            let sql = format!("SELECT {columns} FROM {table}");
            let rows: Vec<String> = self
                .ctx
                .read(|c| {
                    let sql = sql.clone();
                    Box::pin(async move {
                        Ok(sqlx::query_scalar(AssertSqlSafe(sql)).fetch_all(c).await?)
                    })
                })
                .await
                .unwrap();
            out.push_str(&rows.join("\n"));
            out.push('\n');
        }
        out
    }

    async fn update(&self, person: &Person, patch: PersonPatch) -> Result<Person, CoreError> {
        self.svc
            .person_update(person.id, &patch, person.updated_at)
            .await
    }

    async fn set_points(
        &self,
        person: &Person,
        points: Vec<ContactPointInput>,
    ) -> Result<Person, CoreError> {
        let patch = PersonPatch {
            contact_points: Some(points),
            ..PersonPatch::default()
        };
        self.update(person, patch).await
    }

    /// The last names a search finds.
    async fn search(&self, query: &str) -> Vec<String> {
        let filter = PersonListFilter {
            query: Some(query.into()),
            ..PersonListFilter::default()
        };
        self.names(&filter).await
    }

    async fn names(&self, filter: &PersonListFilter) -> Vec<String> {
        let page = self.svc.person_list(filter).await.unwrap();
        page.rows.into_iter().map(|r| r.last_name).collect()
    }
}

/// `(entity, entity_id, action, before_json, after_json)`.
type LogRow = (String, String, String, Option<String>, Option<String>);

struct Log {
    what: String,
    id: String,
    before: Option<Value>,
    after: Option<Value>,
}

fn new_person(last_name: &str) -> PersonCreate {
    serde_json::from_value(json!({ "last_name": last_name })).unwrap()
}

fn point(kind: ContactPointKind, value: &str) -> ContactPointInput {
    ContactPointInput {
        id: None,
        kind,
        label: None,
        value: (kind != Address).then(|| value.into()),
        address_line1: (kind == Address).then(|| value.into()),
        address_line2: None,
        postal_code: None,
        city: None,
        country: None,
        is_primary: false,
    }
}

fn primary(kind: ContactPointKind, value: &str) -> ContactPointInput {
    ContactPointInput {
        is_primary: true,
        ..point(kind, value)
    }
}

/// The stored points as a client sends them back.
fn sent_back(person: &Person) -> Vec<ContactPointInput> {
    person
        .contact_points
        .iter()
        .map(|p| ContactPointInput {
            id: Some(p.id),
            kind: p.kind,
            label: p.label.clone(),
            value: p.value.clone(),
            address_line1: p.address_line1.clone(),
            address_line2: p.address_line2.clone(),
            postal_code: p.postal_code.clone(),
            city: p.city.clone(),
            country: p.country.clone(),
            is_primary: p.is_primary,
        })
        .collect()
}

fn values(person: &Person) -> Vec<&str> {
    person
        .contact_points
        .iter()
        .map(|p| {
            p.value
                .as_deref()
                .or(p.address_line1.as_deref())
                .unwrap_or_default()
        })
        .collect()
}

fn primaries(person: &Person) -> Vec<&str> {
    let flags = person.contact_points.iter().map(|p| p.is_primary);
    values(person)
        .into_iter()
        .zip(flags)
        .filter_map(|(value, is_primary)| is_primary.then_some(value))
        .collect()
}

fn text_doc(text: &str) -> RichTextDocument {
    RichTextDocument(json!([
        { "type": "paragraph", "content": [{ "type": "text", "text": text }] }
    ]))
}

fn mention_doc(id: Id, label: &str) -> RichTextDocument {
    RichTextDocument(json!([{ "type": "paragraph", "content": [
        { "type": "text", "text": "Voir " },
        { "type": "mention", "props": { "entity": "person", "id": id.to_string(), "label": label } }
    ] }]))
}

fn invalid(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

const STALE: CoreError = CoreError::Conflict {
    key: "conflict.stale",
};
const LINKED: CoreError = CoreError::Conflict {
    key: "person.has_linked_data",
};
const NO_PERSON: CoreError = CoreError::NotFound { entity: "person" };
const NO_POINT: CoreError = CoreError::NotFound {
    entity: "contact_point",
};

// --- validation ---------------------------------------------------------------------------------------------------

#[tokio::test]
async fn person_rules() {
    let f = Fixture::new().await;
    let long = |n: usize| "é".repeat(n);
    let refused = [
        (
            json!({ "last_name": "" }),
            "last_name",
            "person.last_name_required",
        ),
        (
            json!({ "last_name": " \u{a0}" }),
            "last_name",
            "person.last_name_required",
        ),
        (
            json!({ "last_name": long(101) }),
            "last_name",
            "person.too_long",
        ),
        (
            json!({ "first_name": long(101) }),
            "first_name",
            "person.too_long",
        ),
        (
            json!({ "birth_date": "1980-02-30" }),
            "birth_date",
            "person.birth_date_invalid",
        ),
        (
            json!({ "birth_date": "01/02/1980" }),
            "birth_date",
            "person.birth_date_invalid",
        ),
        (
            json!({ "birth_date": "2026-05-29" }),
            "birth_date",
            "person.birth_date_future",
        ),
        (
            json!({ "birth_place": long(201) }),
            "birth_place",
            "person.too_long",
        ),
        (
            json!({ "profession": long(201) }),
            "profession",
            "person.too_long",
        ),
        (
            json!({ "nationality": long(101) }),
            "nationality",
            "person.too_long",
        ),
        (
            json!({ "notes": { "a": 1 } }),
            "notes",
            "rich_text.invalid_json",
        ),
        (
            json!({ "notes": [{ "type": "nope" }] }),
            "notes",
            "rich_text.unsupported_block",
        ),
        // The first failure in the order of the table.
        (
            json!({ "notes": 1, "nationality": long(101), "birth_date": "x", "first_name": long(101) }),
            "first_name",
            "person.too_long",
        ),
        (
            json!({ "notes": 1, "contact_points": [{ "kind": "email" }] }),
            "notes",
            "rich_text.invalid_json",
        ),
    ];
    let person = f.svc.person_create(new_person("Dupont")).await.unwrap();
    for (fields, field, key) in refused {
        let patch: PersonPatch = serde_json::from_value(fields.clone()).unwrap();
        assert_eq!(
            f.update(&person, patch).await,
            Err(invalid(field, key)),
            "{field} {key}"
        );
        let mut create = json!({ "last_name": "Dupont" });
        create
            .as_object_mut()
            .unwrap()
            .extend(fields.as_object().unwrap().clone());
        let create: PersonCreate = serde_json::from_value(create).unwrap();
        assert_eq!(
            f.svc.person_create(create).await,
            Err(invalid(field, key)),
            "{field} {key}"
        );
    }
    assert_eq!(f.logged(0).await, ["person create"], "nothing was written");

    let limits = json!({
        "last_name": format!(" {} ", long(100)), "first_name": long(100), "birth_date": "2026-05-28",
        "birth_place": long(200), "profession": long(200), "nationality": long(100),
    });
    let at_limits = f
        .svc
        .person_create(serde_json::from_value(limits).unwrap())
        .await
        .unwrap();
    assert_eq!(at_limits.last_name, long(100));
    assert_eq!(at_limits.birth_date.unwrap().to_string(), "2026-05-28");
}

#[tokio::test]
async fn today_is_the_local_date() {
    let f = Fixture::new().await;
    // Still 30 June in UTC.
    f.clock.set_local("2026-07-01T00:30:00");
    let born = |date: &str| PersonCreate {
        birth_date: Some(date.into()),
        ..new_person("Dupont")
    };
    assert!(f.svc.person_create(born("2026-07-01")).await.is_ok());
    assert_eq!(
        f.svc.person_create(born("2026-07-02")).await,
        Err(invalid("birth_date", "person.birth_date_future"))
    );
}

#[tokio::test]
async fn contact_point_rules() {
    let f = Fixture::new().await;
    let long = |n: usize| "é".repeat(n);
    let refused = [
        (
            json!({ "kind": "email", "value": "a@b.fr", "label": long(101) }),
            "label",
            "too_long",
        ),
        (json!({ "kind": "email" }), "value", "value_required"),
        (
            json!({ "kind": "phone", "value": " " }),
            "value",
            "value_required",
        ),
        (
            json!({ "kind": "other", "address_line1": "x" }),
            "value",
            "value_required",
        ),
        (
            json!({ "kind": "email", "value": format!("a@{}.fr", long(250)) }),
            "value",
            "too_long",
        ),
        (
            json!({ "kind": "phone", "value": "1".repeat(51) }),
            "value",
            "too_long",
        ),
        (
            json!({ "kind": "other", "value": long(501) }),
            "value",
            "too_long",
        ),
        (
            json!({ "kind": "email", "value": "a b@c.fr" }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "email", "value": "ab.fr" }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "email", "value": "a@b@c.fr" }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "email", "value": "@c.fr" }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "email", "value": format!("{}@c.fr", long(65)) }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "email", "value": "a@c" }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "email", "value": "a@c..fr" }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "email", "value": "a@.fr" }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "email", "value": "a@c.fr." }),
            "value",
            "email_invalid",
        ),
        (
            json!({ "kind": "phone", "value": "aucun" }),
            "value",
            "phone_invalid",
        ),
        (
            json!({ "kind": "address", "value": "x", "address_line2": "y" }),
            "address_line1",
            "address_required",
        ),
        (
            json!({ "kind": "address", "address_line1": long(201) }),
            "address_line1",
            "too_long",
        ),
        (
            json!({ "kind": "address", "city": "x", "address_line2": long(201) }),
            "address_line2",
            "too_long",
        ),
        (
            json!({ "kind": "address", "postal_code": "1".repeat(21) }),
            "postal_code",
            "too_long",
        ),
        (
            json!({ "kind": "address", "city": long(101) }),
            "city",
            "too_long",
        ),
        (
            json!({ "kind": "address", "city": "x", "country": "FRA" }),
            "country",
            "country_invalid",
        ),
        (
            json!({ "kind": "address", "city": "x", "country": "é" }),
            "country",
            "country_invalid",
        ),
    ];
    let person = f.svc.person_create(new_person("Dupont")).await.unwrap();
    for (bad, field, key) in refused {
        // Behind a good point, so the index is the row's.
        let points: Vec<ContactPointInput> =
            serde_json::from_value(json!([{ "kind": "other", "value": "ok" }, bad])).unwrap();
        let Err(CoreError::Validation {
            field: got,
            key: got_key,
        }) = f.set_points(&person, points).await
        else {
            panic!("{field} {key} accepted");
        };
        assert_eq!(got, format!("contact_points.1.{field}"));
        assert_eq!(got_key, format!("contact_point.{key}"));
    }

    let many = vec![point(Other, "x"); 51];
    assert_eq!(
        f.set_points(&person, many).await,
        Err(invalid("contact_points", "contact_point.too_many"))
    );
    let person = f
        .set_points(&person, vec![point(Other, "x"); 50])
        .await
        .unwrap();
    let mut twice = sent_back(&person);
    twice[1].id = twice[0].id;
    assert_eq!(
        f.set_points(&person, twice).await,
        Err(invalid("contact_points", "contact_point.duplicate_id"))
    );
}

#[tokio::test]
async fn contact_points_are_normalised() {
    let f = Fixture::new().await;
    let points = json!([
        { "kind": "email", "value": " Jean.Dupont@Exemple.FR ", "label": " Bureau ", "city": "ignored" },
        { "kind": "phone", "value": " +33 6 12 34 56 78 ", "label": " " },
        { "kind": "address", "city": " Lyon ", "value": "ignored" },
        { "kind": "address", "postal_code": "1000", "country": " be " },
        { "kind": "other", "value": "x", "country": "FR" },
    ]);
    let input: PersonCreate =
        serde_json::from_value(json!({ "last_name": "Dupont", "contact_points": points })).unwrap();
    let person = f.svc.person_create(input).await.unwrap();
    let p = &person.contact_points;
    assert_eq!(p[0].value.as_deref(), Some("Jean.Dupont@exemple.fr"));
    assert_eq!((p[0].label.as_deref(), &p[0].city), (Some("Bureau"), &None));
    assert_eq!(p[1].value.as_deref(), Some("+33 6 12 34 56 78"));
    assert_eq!(p[1].label, None);
    assert_eq!((p[2].city.as_deref(), &p[2].value), (Some("Lyon"), &None));
    assert_eq!(p[2].country.as_deref(), Some("FR"));
    assert_eq!(p[3].country.as_deref(), Some("BE"));
    assert_eq!(p[4].country, None);
}

// --- create, read, update -----------------------------------------------------------------------------------------

#[tokio::test]
async fn create_then_get() {
    let f = Fixture::new().await;
    let input = json!({
        "civility": "madame", "first_name": " Élodie ", "last_name": "Dupont", "birth_date": "1980-02-29",
        "birth_place": "Lyon", "nationality": "française", "profession": "Notaire",
        "notes": text_doc("bonjour"),
        "contact_points": [{ "kind": "email", "value": "e@d.fr", "is_primary": true }],
    });
    let person = f
        .svc
        .person_create(serde_json::from_value(input).unwrap())
        .await
        .unwrap();
    assert_eq!(person.civility, Some(Civility::Madame));
    assert_eq!(person.first_name.as_deref(), Some("Élodie"));
    assert_eq!((person.created_at, person.updated_at), (T0, T0));
    assert_eq!(
        person
            .notes
            .as_ref()
            .unwrap()
            .to_rich_text()
            .unwrap()
            .text(),
        "bonjour"
    );
    assert_eq!(primaries(&person), ["e@d.fr"]);
    assert_eq!(f.svc.person_get(person.id).await.unwrap(), person);

    let log = f.log().await;
    assert_eq!(f.logged(0).await, ["person create", "contact_point create"]);
    let after = log[0].after.as_ref().unwrap();
    assert_eq!(
        after["notes_json"],
        json!({ "changed": true }),
        "the notes are elided"
    );
    assert!(after.get("notes_text").is_none());
    assert_eq!(
        log[1].after.as_ref().unwrap()["person_id"],
        json!(person.id)
    );

    assert_eq!(f.svc.person_get(Id::new()).await, Err(NO_PERSON));
    let foreign = PersonCreate {
        contact_points: sent_back(&person),
        ..new_person("Autre")
    };
    assert_eq!(f.svc.person_create(foreign).await, Err(NO_POINT));
}

#[tokio::test]
async fn update_sets_clears_and_keeps() {
    let f = Fixture::new().await;
    let input = json!({
        "civility": "monsieur", "first_name": "Jean", "last_name": "Dupont", "birth_date": "1980-01-01",
        "profession": "Notaire", "notes": text_doc("bonjour"),
        "contact_points": [{ "kind": "other", "value": "x" }],
    });
    let person = f
        .svc
        .person_create(serde_json::from_value(input).unwrap())
        .await
        .unwrap();
    f.clock
        .set(UtcInstant::from_millisecond_unchecked(1_780_000_001_000));
    let patch = json!({
        "civility": "none", "first_name": "", "birth_date": "", "last_name": "Martin", "notes": [],
    });
    let after = f
        .update(&person, serde_json::from_value(patch).unwrap())
        .await
        .unwrap();
    assert_eq!(
        (after.civility, &after.first_name, after.birth_date),
        (None, &None, None)
    );
    assert_eq!(after.notes, None);
    assert_eq!(after.last_name, "Martin");
    assert_eq!(after.profession, person.profession, "left out: kept");
    assert_eq!(after.contact_points, person.contact_points);
    assert_eq!(after.updated_at, f.ctx.clock().now());
    assert_eq!(after.created_at, person.created_at);
    assert_eq!(f.logged(2).await, ["person update"]);
    assert_eq!(f.search("martin").await, ["Martin"]);
    assert!(
        f.search("dupont").await.is_empty(),
        "the search name follows"
    );

    let monsieur = PersonPatch {
        civility: Some(CivilityPatch::Monsieur),
        ..PersonPatch::default()
    };
    let after = f.update(&after, monsieur).await.unwrap();
    assert_eq!(after.civility, Some(Civility::Monsieur));
}

#[tokio::test]
async fn a_stale_version_writes_nothing() {
    let f = Fixture::new().await;
    let first = f.svc.person_create(new_person("Dupont")).await.unwrap();
    // Same millisecond: the version still moves.
    let second = f
        .set_points(&first, vec![point(Email, "a@b.fr")])
        .await
        .unwrap();
    assert!(second.updated_at > first.updated_at);
    let rename = PersonPatch {
        last_name: Some("Martin".into()),
        ..PersonPatch::default()
    };
    assert_eq!(f.update(&first, rename).await, Err(STALE));
    assert_eq!(f.set_points(&first, vec![]).await, Err(STALE));
    assert_eq!(f.update(&first, PersonPatch::default()).await, Err(STALE));
    assert_eq!(f.svc.person_get(first.id).await.unwrap(), second);
    assert_eq!(
        f.svc
            .person_update(Id::new(), &PersonPatch::default(), T0)
            .await,
        Err(NO_PERSON)
    );
}

#[tokio::test]
async fn a_no_op_writes_and_logs_nothing() {
    let f = Fixture::new().await;
    let input = json!({
        "last_name": "Dupont", "notes": text_doc("bonjour"),
        "contact_points": [
            { "kind": "email", "value": "a@b.fr", "is_primary": true },
            { "kind": "address", "city": "Lyon" },
        ],
    });
    let person = f
        .svc
        .person_create(serde_json::from_value(input).unwrap())
        .await
        .unwrap();
    f.clock
        .set(UtcInstant::from_millisecond_unchecked(1_780_000_001_000));
    let same = PersonPatch {
        last_name: Some(" Dupont ".into()),
        first_name: Some(String::new()),
        notes: person.notes.clone(),
        contact_points: Some(sent_back(&person)),
        ..PersonPatch::default()
    };
    for patch in [PersonPatch::default(), same] {
        assert_eq!(f.update(&person, patch).await.unwrap(), person);
    }
    assert_eq!(f.svc.person_restore(person.id).await.unwrap(), person);
    assert_eq!(f.log().await.len(), 3);
}

#[tokio::test]
async fn archive_and_restore() {
    let f = Fixture::new().await;
    let person = f.svc.person_create(new_person("Dupont")).await.unwrap();
    let archived = f.svc.person_archive(person.id).await.unwrap();
    assert_eq!(archived.archived_at, Some(T0));
    assert!(archived.updated_at > person.updated_at);
    assert_eq!(f.svc.person_archive(person.id).await.unwrap(), archived);
    // An archived person can be edited.
    let edited = f
        .set_points(&archived, vec![point(Phone, "17")])
        .await
        .unwrap();
    assert_eq!(edited.archived_at, Some(T0));
    let restored = f.svc.person_restore(person.id).await.unwrap();
    assert_eq!(restored.archived_at, None);
    assert_eq!(
        f.logged(1).await,
        [
            "person archive",
            "person update",
            "contact_point create",
            "person restore"
        ]
    );
    for done in [
        f.svc.person_archive(Id::new()).await,
        f.svc.person_restore(Id::new()).await,
    ] {
        assert_eq!(done, Err(NO_PERSON));
    }
}

// --- nested contact points ----------------------------------------------------------------------------------------

#[tokio::test]
async fn points_are_added_changed_removed_and_reordered() {
    let f = Fixture::new().await;
    let person = PersonCreate {
        contact_points: vec![
            point(Email, "a@b.fr"),
            point(Phone, "17"),
            point(Address, "Rue A"),
        ],
        ..new_person("Dupont")
    };
    let person = f.svc.person_create(person).await.unwrap();
    let skip = f.log().await.len();

    // `17` goes, the address moves first and changes, a new one comes last, the email only moves.
    let mut points = sent_back(&person);
    let mut address = points.remove(2);
    points.remove(1);
    address.address_line1 = Some("Rue B".into());
    points.insert(0, address);
    points.push(point(Other, "x"));
    let after = f.set_points(&person, points).await.unwrap();
    assert_eq!(values(&after), ["Rue B", "a@b.fr", "x"]);
    assert_eq!(after.contact_points[0].id, person.contact_points[2].id);
    assert_eq!(after.contact_points[1].id, person.contact_points[0].id);
    assert!(
        after.updated_at > person.updated_at,
        "the person's version moves"
    );
    assert_eq!(
        f.logged(skip).await,
        [
            "person update",
            "contact_point delete",
            "contact_point update",
            "contact_point update",
            "contact_point create"
        ]
    );
    let log = f.log().await;
    let deleted = &log[skip + 1];
    assert_eq!(deleted.id, person.contact_points[1].id.to_string());
    assert_eq!(
        deleted.before.as_ref().unwrap()["person_id"],
        json!(person.id)
    );
    let moved = log[skip + 3].after.as_ref().unwrap().as_object().unwrap();
    let columns: Vec<&str> = moved.keys().map(String::as_str).collect();
    assert_eq!(columns, ["id", "position", "updated_at"]);

    let none = f.set_points(&after, vec![]).await.unwrap();
    assert!(none.contact_points.is_empty());
}

#[tokio::test]
async fn an_id_that_is_not_theirs_is_not_found() {
    let f = Fixture::new().await;
    let with_point = |name: &str| PersonCreate {
        contact_points: vec![point(Email, "a@b.fr")],
        ..new_person(name)
    };
    let one = f.svc.person_create(with_point("Un")).await.unwrap();
    let two = f.svc.person_create(with_point("Deux")).await.unwrap();
    assert_eq!(f.set_points(&one, sent_back(&two)).await, Err(NO_POINT));
    let mut unknown = sent_back(&one);
    unknown[0].id = Some(Id::new());
    assert_eq!(f.set_points(&one, unknown).await, Err(NO_POINT));
    assert_eq!(f.svc.person_get(one.id).await.unwrap(), one);
    assert_eq!(f.svc.person_get(two.id).await.unwrap(), two);
}

#[tokio::test]
async fn the_newly_marked_primary_wins() {
    let f = Fixture::new().await;
    let person = PersonCreate {
        contact_points: vec![
            primary(Email, "a@b.fr"),
            point(Email, "c@d.fr"),
            primary(Phone, "17"),
        ],
        ..new_person("Dupont")
    };
    let person = f.svc.person_create(person).await.unwrap();

    // The second email, still behind the first in the list.
    let mut points = sent_back(&person);
    points[1].is_primary = true;
    let person = f.set_points(&person, points).await.unwrap();
    assert_eq!(primaries(&person), ["c@d.fr", "17"]);

    // A new point, then one listed before the old primary.
    let mut points = sent_back(&person);
    points.push(primary(Email, "e@f.fr"));
    let person = f.set_points(&person, points).await.unwrap();
    assert_eq!(primaries(&person), ["17", "e@f.fr"]);
    let mut points = sent_back(&person);
    points[0].is_primary = true;
    let person = f.set_points(&person, points).await.unwrap();
    assert_eq!(primaries(&person), ["a@b.fr", "17"]);

    // The email becomes a phone and takes the flag there: it was not the primary phone.
    let mut points = sent_back(&person);
    points[0].kind = Phone;
    points[0].value = Some("18".into());
    let person = f.set_points(&person, points).await.unwrap();
    assert_eq!(primaries(&person), ["18"]);

    // No primary at all is allowed.
    let mut points = sent_back(&person);
    points[0].is_primary = false;
    let person = f.set_points(&person, points).await.unwrap();
    assert!(primaries(&person).is_empty());
}

#[tokio::test]
async fn two_primaries_can_swap_kinds() {
    let f = Fixture::new().await;
    let person = PersonCreate {
        contact_points: vec![primary(Email, "a@b.fr"), primary(Phone, "17")],
        ..new_person("Dupont")
    };
    let person = f.svc.person_create(person).await.unwrap();
    let mut points = sent_back(&person);
    (points[0].kind, points[0].value) = (Phone, Some("18".into()));
    (points[1].kind, points[1].value) = (Email, Some("c@d.fr".into()));
    let person = f.set_points(&person, points).await.unwrap();
    assert_eq!(primaries(&person), ["18", "c@d.fr"]);
}

#[tokio::test]
async fn an_ambiguous_primary_is_refused() {
    let f = Fixture::new().await;
    let two = PersonCreate {
        contact_points: vec![
            primary(Email, "a@b.fr"),
            primary(Phone, "17"),
            primary(Email, "c@d.fr"),
        ],
        ..new_person("Dupont")
    };
    let refused = invalid(
        "contact_points.2.is_primary",
        "contact_point.multiple_primary",
    );
    assert_eq!(f.svc.person_create(two).await, Err(refused));

    let person = PersonCreate {
        contact_points: vec![
            primary(Email, "a@b.fr"),
            point(Email, "c@d.fr"),
            point(Email, "e@f.fr"),
        ],
        ..new_person("Dupont")
    };
    let person = f.svc.person_create(person).await.unwrap();
    let mut points = sent_back(&person);
    points[1].is_primary = true;
    points[2].is_primary = true;
    let refused = invalid(
        "contact_points.1.is_primary",
        "contact_point.multiple_primary",
    );
    assert_eq!(f.set_points(&person, points).await, Err(refused));
}

// --- list ---------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn search() {
    let f = Fixture::new().await;
    for (first, last, email, phone) in [
        (
            "Élodie",
            "Dupont",
            "elodie@cabinet-durand.fr",
            "+33 6 12 34 56 78",
        ),
        ("Marc", "Lecœur", "Marc.L@exemple.fr", "+32 2 123 45 67"),
    ] {
        let person = PersonCreate {
            first_name: Some(first.into()),
            contact_points: vec![point(Email, email), point(Phone, phone)],
            ..new_person(last)
        };
        f.svc.person_create(person).await.unwrap();
    }
    for (query, want) in [
        ("elodie", vec!["Dupont"]),
        ("ÉLODIE", vec!["Dupont"]),
        ("dupont élo", vec!["Dupont"]),
        ("lecoeur", vec!["Lecœur"]),
        ("LECŒUR", vec!["Lecœur"]),
        ("cabinet-dur", vec!["Dupont"]),
        ("marc.l@EXEMPLE", vec!["Lecœur"]),
        ("marc exemple", vec!["Lecœur"]),
        ("06 12 34", vec!["Dupont"]),
        ("+33 6 12", vec!["Dupont"]),
        ("0033 (0)6.12", vec!["Dupont"]),
        ("+32", vec![]),
        ("+32 2 1", vec!["Lecœur"]),
        ("dupont marc", vec![]),
        ("%", vec![]),
        ("  ", vec!["Dupont", "Lecœur"]),
    ] {
        assert_eq!(f.search(query).await, want, "{query:?}");
    }
}

#[tokio::test]
async fn a_part_of_a_phone_that_starts_with_00_is_found_as_typed() {
    let f = Fixture::new().await;
    for (last, phone) in [("Zéros", "06 12 00 33 45"), ("Autre", "06 98 76 54 31")] {
        let person = PersonCreate {
            contact_points: vec![point(Phone, phone)],
            ..new_person(last)
        };
        f.svc.person_create(person).await.unwrap();
    }
    // Not only `045`, the number that `0033 45` starts when `00` is the international prefix.
    assert_eq!(f.search("00 33 45").await, ["Zéros"]);
    // Not `3`, which is in both.
    assert_eq!(f.search("003").await, ["Zéros"]);
    assert_eq!(f.search("0033 6 98").await, ["Autre"]);
}

#[tokio::test]
async fn list_filters_sorts_and_pages() {
    let f = Fixture::new().await;
    let mut ids = Vec::new();
    for (i, name) in ["Élan", "Adam", "Zola"].into_iter().enumerate() {
        let at = i64::try_from(i).unwrap() * 1000;
        f.clock.set(UtcInstant::from_millisecond_unchecked(
            T0.as_millisecond() + at,
        ));
        let person = PersonCreate {
            contact_points: vec![
                point(Email, "x@b.fr"),
                primary(Email, "y@b.fr"),
                point(Phone, "17"),
            ],
            ..new_person(name)
        };
        ids.push(f.svc.person_create(person).await.unwrap().id);
    }
    f.svc.person_archive(ids[0]).await.unwrap();

    let all = PersonListFilter {
        archived: ArchivedFilter::Include,
        ..PersonListFilter::default()
    };
    let with = |sort, direction| PersonListFilter {
        sort,
        direction,
        ..all.clone()
    };
    assert_eq!(
        f.names(&PersonListFilter::default()).await,
        ["Adam", "Zola"]
    );
    assert_eq!(f.names(&all).await, ["Adam", "Élan", "Zola"]);
    let only = PersonListFilter {
        archived: ArchivedFilter::Only,
        ..all.clone()
    };
    assert_eq!(f.names(&only).await, ["Élan"]);
    assert_eq!(
        f.names(&with(PersonSort::Name, SortDirection::Desc)).await,
        ["Zola", "Élan", "Adam"]
    );
    assert_eq!(
        f.names(&with(PersonSort::Created, SortDirection::Asc))
            .await,
        ["Élan", "Adam", "Zola"]
    );
    // Archived in the same millisecond as Zola's creation: the tie breaks on the id.
    assert_eq!(
        f.names(&with(PersonSort::Updated, SortDirection::Asc))
            .await,
        ["Adam", "Élan", "Zola"]
    );

    let page = PersonListFilter {
        offset: 1,
        limit: 1,
        ..all.clone()
    };
    let page = f.svc.person_list(&page).await.unwrap();
    assert_eq!((page.total, page.rows.len()), (3, 1));
    assert_eq!(page.rows[0].last_name, "Élan");
    assert_eq!(page.rows[0].email.as_deref(), Some("y@b.fr"));
    assert_eq!(page.rows[0].phone.as_deref(), Some("17"));

    for limit in [0, 501] {
        let filter = PersonListFilter {
            limit,
            ..all.clone()
        };
        let refused = Err(invalid("limit", "person.limit_invalid"));
        assert_eq!(f.svc.person_list(&filter).await, refused);
    }
    let query = |n: usize| PersonListFilter {
        query: Some(format!(" {} ", "é".repeat(n))),
        limit: 500,
        ..all.clone()
    };
    let refused = Err(invalid("query", "person.too_long"));
    assert_eq!(f.svc.person_list(&query(201)).await, refused);
    assert_eq!(f.svc.person_list(&query(200)).await.unwrap().total, 0);
}

// --- hard delete --------------------------------------------------------------------------------------------------

#[tokio::test]
async fn delete_leaves_no_value_behind() {
    let f = Fixture::new().await;
    let secret = json!({
        "civility": "madame", "first_name": "SECRETfirst", "last_name": "SECRETlast", "birth_date": "1980-02-29",
        "birth_place": "SECRETplace", "nationality": "SECRETnat", "profession": "SECRETjob",
        "notes": text_doc("SECRETnotes"),
        "contact_points": [
            { "kind": "email", "value": "SECRETold@b.fr" },
            { "kind": "address", "address_line1": "SECRETstreet", "city": "SECRETcity", "label": "SECRETlabel" },
        ],
    });
    let person = f
        .svc
        .person_create(serde_json::from_value(secret).unwrap())
        .await
        .unwrap();
    // The email is changed, then removed: its diffs stay behind until the delete.
    let mut points = sent_back(&person);
    points[0].value = Some("SECRETnew@b.fr".into());
    let person = f.set_points(&person, points).await.unwrap();
    let removed = person.contact_points[0].id;
    let person = f
        .set_points(&person, sent_back(&person).split_off(1))
        .await
        .unwrap();

    // Another person mentions them, and so does a company; a third one has a link, which is not a mention.
    let mentioning = PersonCreate {
        notes: Some(mention_doc(person.id, "SECRETfirst SECRETlast")),
        ..new_person("Autre")
    };
    let other = f.svc.person_create(mentioning).await.unwrap();
    let href = format!("harvey://person/{}", person.id);
    let linking = RichTextDocument(json!([{ "type": "paragraph", "content": [
        { "type": "link", "href": href, "content": [{ "type": "text", "text": "lien" }] }
    ] }]));
    let linking = PersonCreate {
        notes: Some(linking),
        ..new_person("Lien")
    };
    let linking = f.svc.person_create(linking).await.unwrap();
    let notes = mention_doc(person.id, "SECRETlast")
        .to_rich_text()
        .unwrap()
        .to_columns();
    let company = Id::new().to_string();
    let user = harvey_core::SEEDED_USER_ID.to_string();
    let (json, text) = (notes.json.unwrap(), notes.text.unwrap());
    f.exec(
        "INSERT INTO company (id, name, search_name, notes_json, notes_text, created_at, updated_at, created_by, \
         updated_by) VALUES (?1, 'ACME', 'acme', ?2, ?3, ?4, ?4, ?5, ?5)",
        &[&company, &json, &text, &T0.to_string(), &user],
    )
    .await;
    let skip = f.log().await.len();
    assert!(f.dump().await.contains("SECRET"));

    f.svc.person_delete(person.id).await.unwrap();

    let dump = f.dump().await;
    assert!(
        !dump.contains("SECRET") && !dump.contains("secret"),
        "{dump}"
    );
    assert!(!dump.contains("1980-02-29"));
    assert_eq!(f.svc.person_get(person.id).await, Err(NO_PERSON));

    // The mentions read as deleted, and those documents have a new version.
    let after = f.svc.person_get(other.id).await.unwrap();
    let notes = after.notes.unwrap().to_rich_text().unwrap();
    assert_eq!(notes.text(), format!("Voir @{DELETED_MENTION_LABEL}"));
    assert!(after.updated_at > other.updated_at);
    assert_eq!(f.svc.person_get(linking.id).await.unwrap(), linking);
    let company_text: String = f
        .ctx
        .read(|c| {
            Box::pin(async move {
                Ok(sqlx::query_scalar("SELECT notes_text FROM company")
                    .fetch_one(c)
                    .await?)
            })
        })
        .await
        .unwrap();
    assert_eq!(company_text, format!("Voir @{DELETED_MENTION_LABEL}"));

    let log = f.log().await;
    assert_eq!(
        f.logged(skip).await,
        [
            "person update",
            "company update",
            "contact_point delete",
            "person delete"
        ]
    );
    assert_eq!(log[skip].id, other.id.to_string());
    assert_eq!(
        log[skip].after.as_ref().unwrap()["notes_json"],
        json!({ "changed": true })
    );
    // Every row of the person and of their points, the removed one included, is empty but still there.
    let gone = [person.id, removed, person.contact_points[0].id].map(|id| id.to_string());
    let rows: Vec<&Log> = log.iter().filter(|l| gone.contains(&l.id)).collect();
    assert_eq!(rows.len(), 3 + 1 + 3 + 2 + 1);
    assert!(rows.iter().all(|l| l.before.is_none() && l.after.is_none()));

    assert_eq!(f.svc.person_delete(person.id).await, Err(NO_PERSON));
}

#[tokio::test]
async fn linked_data_refuses_the_delete() {
    let f = Fixture::new().await;
    let person = PersonCreate {
        contact_points: vec![point(Email, "a@b.fr")],
        notes: Some(text_doc("bonjour")),
        ..new_person("Dupont")
    };
    let person = f.svc.person_create(person).await.unwrap();
    let mentioning = PersonCreate {
        notes: Some(mention_doc(person.id, "Dupont")),
        ..new_person("Autre")
    };
    f.svc.person_create(mentioning).await.unwrap();
    f.exec(
        "INSERT INTO holder VALUES ('h', ?)",
        &[&person.id.to_string()],
    )
    .await;
    let before = f.dump().await;
    assert_eq!(f.svc.person_delete(person.id).await, Err(LINKED));
    // A column nobody registered: the foreign key refuses, with the same error, and everything rolls back.
    let unregistered = ContactService::new(f.ctx.clone());
    assert_eq!(unregistered.person_delete(person.id).await, Err(LINKED));
    assert_eq!(f.dump().await, before);

    f.exec("UPDATE holder SET person_id = NULL", &[]).await;
    f.svc.person_delete(person.id).await.unwrap();
}

#[tokio::test]
async fn only_the_app_hard_deletes() {
    let f = Fixture::new().await;
    let person = f.svc.person_create(new_person("Dupont")).await.unwrap();
    let mcp = ContactService::new(f.ctx.with_actor(Actor::mcp()));
    let denied = CoreError::PermissionDenied { resource: "person" };
    assert_eq!(mcp.person_delete(person.id).await, Err(denied));
    assert!(
        mcp.person_archive(person.id).await.is_ok(),
        "the rest is open"
    );
}

#[tokio::test]
async fn an_unreadable_document_stops_the_delete() {
    let f = Fixture::new().await;
    let person = f.svc.person_create(new_person("Dupont")).await.unwrap();
    let other = f.svc.person_create(new_person("Autre")).await.unwrap();
    f.exec(
        "UPDATE person SET notes_json = json_object('bad', ?) WHERE id = ?",
        &[&person.id.to_string(), &other.id.to_string()],
    )
    .await;
    assert_eq!(
        f.svc.person_delete(person.id).await,
        Err(CoreError::Internal)
    );
    assert_eq!(f.svc.person_get(other.id).await, Err(CoreError::Internal));
    assert!(f.svc.person_get(person.id).await.is_ok());
}

// --- privacy ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn debug_and_errors_show_no_value() {
    let f = Fixture::new().await;
    let fields = json!({
        "first_name": "SECRET", "last_name": "SECRET", "birth_date": "1980-02-29", "birth_place": "SECRET",
        "nationality": "SECRET", "profession": "SECRET", "notes": text_doc("SECRET"),
        "contact_points": [
            { "kind": "email", "value": "SECRET@b.fr", "label": "SECRET" },
            { "kind": "address", "address_line1": "SECRET", "city": "SECRET" },
        ],
    });
    let create: PersonCreate = serde_json::from_value(fields.clone()).unwrap();
    let patch: PersonPatch = serde_json::from_value(fields).unwrap();
    let filter = PersonListFilter {
        query: Some("SECRET".into()),
        ..PersonListFilter::default()
    };
    let points = create.contact_points.clone();
    let mut shown = format!("{create:?} {patch:?} {filter:?} {points:?}");
    let person = f.svc.person_create(create).await.unwrap();
    let page = f.svc.person_list(&filter).await.unwrap();
    assert_eq!(page.total, 1);
    shown += &format!(
        "{person:?} {page:?} {:?} {:?}",
        person.contact_points, person.notes
    );

    let bad = json!({ "contact_points": [{ "kind": "email", "value": "SECRET" }] });
    let error = f
        .update(&person, serde_json::from_value(bad).unwrap())
        .await
        .unwrap_err();
    shown += &format!("{error} {error:?}");
    let bad = json!({ "birth_date": "SECRET" });
    let error = f
        .update(&person, serde_json::from_value(bad).unwrap())
        .await
        .unwrap_err();
    shown += &format!("{error} {error:?}");
    assert!(
        !shown.contains("SECRET") && !shown.contains("1980"),
        "{shown}"
    );
    assert!(shown.contains(&person.id.to_string()));
}
