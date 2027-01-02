//! What the person tests (`contacts.rs`), the company tests (`companies.rs`), the client tests (`client_service.rs`),
//! the matter tests (`matters.rs`) and the note tests (`notes.rs`) share: the database, the lists, the audit rows, the
//! contact points.

use ContactPointKind::Address;
use harvey_core::contacts::{
    Client, ClientArchiveOptions, ContactPoint, ContactPointInput, ContactPointKind, ContactService,
};
use harvey_core::linked_data::LinkedData;
use harvey_core::reference::{
    RefColor, RefCreate, RefList, RefPatch, RefSemantic, RefValue, ReferenceService,
};
use harvey_core::richtext::RichTextDocument;
use harvey_core::{CoreError, Ctx, FakeClock, Id};
use serde_json::{Value, json};
use sqlx::AssertSqlSafe;

use super::{migrated_with, ref_value};

const HOLDER_SQL: &str = "CREATE TABLE holder (id TEXT NOT NULL PRIMARY KEY, \
    person_id TEXT NULL REFERENCES person (id) ON DELETE RESTRICT, \
    company_id TEXT NULL REFERENCES company (id) ON DELETE RESTRICT, \
    client_id TEXT NULL REFERENCES client (id) ON DELETE RESTRICT) STRICT;";

static LINKS: &[LinkedData] = &[
    LinkedData {
        target: "person",
        table: "holder",
        column: "person_id",
    },
    LinkedData {
        target: "company",
        table: "holder",
        column: "company_id",
    },
    LinkedData {
        target: "client",
        table: "holder",
        column: "client_id",
    },
];

pub struct Fixture {
    _tmp: tempfile::TempDir,
    pub clock: FakeClock,
    pub ctx: Ctx,
    pub svc: ContactService,
}

impl Fixture {
    /// The latest schema plus `holder`, whose three columns are registered as linked data.
    pub async fn new() -> Self {
        let (tmp, clock, ctx) = migrated_with("holder", HOLDER_SQL).await;
        let svc = ContactService::with_links(ctx.clone(), LINKS);
        Self {
            _tmp: tmp,
            clock,
            ctx,
            svc,
        }
    }

    /// [`Fixture::new`] with the French lists.
    pub async fn seeded() -> Self {
        let f = Self::new().await;
        f.refs().seed_defaults_if_empty().await.unwrap();
        f
    }

    pub fn refs(&self) -> ReferenceService {
        ReferenceService::new(self.ctx.clone())
    }

    pub async fn value(&self, list: RefList, label: &str) -> RefValue {
        ref_value(&self.refs(), list, label).await
    }

    pub async fn add_value(&self, list: RefList, label: &str, semantic: Option<RefSemantic>) -> Id {
        let input = RefCreate {
            list,
            label: label.into(),
            color: RefColor::Pin,
            semantic,
            code: None,
        };
        self.refs().create(&input).await.unwrap().id
    }

    pub async fn make_default(&self, id: Id) {
        let patch = RefPatch {
            is_default: Some(true),
            ..RefPatch::default()
        };
        self.refs().update(id, &patch).await.unwrap();
    }

    /// Archives the client `id`, not its matters.
    pub async fn archive_client(&self, id: Id) -> Result<Client, CoreError> {
        let options = ClientArchiveOptions::default();
        self.svc.client_archive(id, options).await.map(|a| a.client)
    }

    /// Runs `sql` with `binds`, behind the service's back.
    pub async fn exec(&self, sql: &'static str, binds: &[&str]) {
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

    pub async fn log(&self) -> Vec<Log> {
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
    pub async fn logged(&self, skip: usize) -> Vec<String> {
        self.log()
            .await
            .into_iter()
            .skip(skip)
            .map(|l| l.what)
            .collect()
    }

    /// The `action source` of the rows of `entity`.
    pub async fn sources(&self, entity: &'static str) -> Vec<String> {
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let sql = "SELECT action || ' ' || source FROM change_log WHERE entity = ? ORDER BY id";
                    Ok(sqlx::query_scalar(sql).bind(entity).fetch_all(c).await?)
                })
            })
            .await
            .unwrap()
    }

    /// Every text of every table, one string.
    pub async fn dump(&self) -> String {
        let mut out = String::new();
        for (table, columns) in [
            (
                "person",
                "concat_ws('|', id, first_name, last_name, birth_date, birth_place, nationality, profession, \
                 notes_json, notes_text, search_name)",
            ),
            (
                "company",
                "concat_ws('|', id, name, legal_form, siren, siret, vat_number, website, notes_json, notes_text, \
                 search_name)",
            ),
            (
                "contact_point",
                "concat_ws('|', id, person_id, company_id, label, value, value_key, address_line1, city)",
            ),
            (
                "client",
                "concat_ws('|', id, stage, lost_reason, short_code, billing_name, billing_address_line1, \
                 billing_address_line2, billing_postal_code, billing_city, billing_siren, billing_vat_number)",
            ),
            (
                "matter_party",
                "concat_ws('|', id, matter_id, person_id, company_id, free_name, role_id, court, chamber, case_number, \
                 other_references, notes_json, notes_text, position, updated_at)",
            ),
            (
                "note",
                "concat_ws('|', id, client_id, matter_id, type_id, occurred_at, duration_s, title, body_text, body_json, \
                 updated_at)",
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
}

/// `(entity, entity_id, action, before_json, after_json)`.
type LogRow = (String, String, String, Option<String>, Option<String>);

pub struct Log {
    pub what: String,
    pub id: String,
    pub before: Option<Value>,
    pub after: Option<Value>,
}

impl Log {
    /// The columns an `update` row says changed, sorted, without the version.
    pub fn changed(&self) -> Vec<&str> {
        let after = self.after.as_ref().unwrap().as_object().unwrap();
        let mut columns: Vec<&str> = after
            .keys()
            .map(String::as_str)
            .filter(|key| !matches!(*key, "id" | "updated_at"))
            .collect();
        columns.sort_unstable();
        columns
    }
}

pub fn point(kind: ContactPointKind, value: &str) -> ContactPointInput {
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

pub fn primary(kind: ContactPointKind, value: &str) -> ContactPointInput {
    ContactPointInput {
        is_primary: true,
        ..point(kind, value)
    }
}

/// The stored points as a client sends them back.
pub fn sent_back(points: &[ContactPoint]) -> Vec<ContactPointInput> {
    points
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

pub fn values(points: &[ContactPoint]) -> Vec<&str> {
    points
        .iter()
        .map(|p| {
            p.value
                .as_deref()
                .or(p.address_line1.as_deref())
                .unwrap_or_default()
        })
        .collect()
}

pub fn primaries(points: &[ContactPoint]) -> Vec<&str> {
    let flags = points.iter().map(|p| p.is_primary);
    values(points)
        .into_iter()
        .zip(flags)
        .filter_map(|(value, is_primary)| is_primary.then_some(value))
        .collect()
}

pub fn text_doc(text: &str) -> RichTextDocument {
    RichTextDocument(json!([
        { "type": "paragraph", "content": [{ "type": "text", "text": text }] }
    ]))
}

pub fn mention_doc(entity: &str, id: Id, label: &str) -> RichTextDocument {
    RichTextDocument(json!([{ "type": "paragraph", "content": [
        { "type": "text", "text": "Voir " },
        { "type": "mention", "props": { "entity": entity, "id": id.to_string(), "label": label } }
    ] }]))
}

pub const fn invalid(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

pub const STALE: CoreError = CoreError::Conflict {
    key: "conflict.stale",
};
pub const NO_CLIENT: CoreError = CoreError::NotFound { entity: "client" };
pub const NO_VALUE: CoreError = CoreError::NotFound {
    entity: "ref_value",
};
pub const NO_POINT: CoreError = CoreError::NotFound {
    entity: "contact_point",
};

pub const fn not_found(entity: &'static str) -> CoreError {
    CoreError::NotFound { entity }
}

pub const fn conflict(key: &'static str) -> CoreError {
    CoreError::Conflict { key }
}

/// `base` with the fields of `extra`.
pub fn with(mut base: Value, extra: Value) -> Value {
    let Value::Object(extra) = extra else {
        panic!("not an object")
    };
    base.as_object_mut().unwrap().extend(extra);
    base
}
