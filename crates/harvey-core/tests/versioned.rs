//! `versioned::update_if_unmodified` on a temp database, with a test-only `versioned_card` table (#52).

use std::sync::Arc;

use harvey_core::migrate::testing::migrated_to;
use harvey_core::richtext::RichText;
use harvey_core::{
    Actor, Change, CoreError, Ctx, FakeClock, Id, Patch, SEEDED_USER_ID, UtcInstant,
    update_if_unmodified,
};
use harvey_db::{DataDir, MIGRATIONS, Migration};
use serde_json::json;
use sqlx::Row;

const TABLE: &str = "versioned_card";
const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);

const CARD_SQL: &str = "
CREATE TABLE versioned_card (
    id TEXT NOT NULL PRIMARY KEY,
    title TEXT NOT NULL,
    n INTEGER NULL,
    flag INTEGER NULL,
    seen_at TEXT NULL,
    body_json TEXT NULL,
    body_text TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_versioned_card_body_json CHECK (body_json IS NULL OR JSON_VALID(body_json))
) STRICT;
";

/// One row, as stored.
#[derive(Debug, Clone, PartialEq)]
struct Card {
    title: String,
    n: Option<i64>,
    flag: Option<i64>,
    seen_at: Option<UtcInstant>,
    body_json: Option<String>,
    body_text: Option<String>,
    updated_at: UtcInstant,
    updated_by: String,
}

struct Fixture {
    _tmp: tempfile::TempDir,
    clock: FakeClock,
    ctx: Ctx,
}

impl Fixture {
    async fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let version = MIGRATIONS.last().unwrap().version + 1;
        let mut migrations: Vec<Migration<'_>> = MIGRATIONS.to_vec();
        migrations.push(Migration {
            version,
            name: "versioned_card",
            sql: CARD_SQL,
        });
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let db = Arc::new(migrated_to(dir, version, &migrations).await.unwrap());
        let clock = FakeClock::new(T0);
        let ctx = Ctx::new(db, Arc::new(clock.clone()), Actor::app());
        Self {
            _tmp: tmp,
            clock,
            ctx,
        }
    }

    /// A card created at the clock's instant.
    async fn create(&self, title: &str) -> Id {
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let id = Id::new();
                    let (now, user) = (tx.now(), tx.actor().user_id);
                    sqlx::query(
                        "INSERT INTO versioned_card \
                         (id, title, created_at, updated_at, created_by, updated_by) \
                         VALUES (?, ?, ?, ?, ?, ?)",
                    )
                    .bind(id)
                    .bind(title)
                    .bind(now)
                    .bind(now)
                    .bind(user)
                    .bind(user)
                    .execute(tx.conn())
                    .await?;
                    tx.record(Change::create(TABLE, id, json!({ "id": id.to_string() })))
                        .await?;
                    Ok(id)
                })
            })
            .await
            .unwrap()
    }

    /// The service side of the contract: the helper, then the caller's `Change`.
    async fn update(
        &self,
        table: &'static str,
        id: Id,
        expected: UtcInstant,
        patch: &Patch,
    ) -> Result<UtcInstant, CoreError> {
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let at = update_if_unmodified(tx, table, id, expected, patch).await?;
                    tx.record(Change::update(TABLE, id, json!({}), json!({})))
                        .await?;
                    Ok(at)
                })
            })
            .await
    }

    async fn get(&self, id: Id) -> Option<Card> {
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let row = sqlx::query(
                        "SELECT title, n, flag, seen_at, body_json, body_text, updated_at, updated_by \
                         FROM versioned_card WHERE id = ?",
                    )
                    .bind(id)
                    .fetch_optional(c)
                    .await?;
                    Ok(row.map(|r| Card {
                        title: r.get("title"),
                        n: r.get("n"),
                        flag: r.get("flag"),
                        seen_at: r.get("seen_at"),
                        body_json: r.get("body_json"),
                        body_text: r.get("body_text"),
                        updated_at: r.get("updated_at"),
                        updated_by: r.get("updated_by"),
                    }))
                })
            })
            .await
            .unwrap()
    }
}

fn stale() -> CoreError {
    CoreError::Conflict {
        key: "conflict.stale",
    }
}

fn at(ms: i64) -> UtcInstant {
    UtcInstant::from_millisecond_unchecked(ms)
}

#[tokio::test]
async fn matching_version_updates_and_returns_the_new_one() {
    let f = Fixture::new().await;
    let id = f.create("old").await;
    let later = at(T0.as_millisecond() + 5_000);
    f.clock.set(later);
    let patch = Patch::new()
        .set("title", "new")
        .set("n", 7_i64)
        .set("flag", true)
        .set("seen_at", T0);
    let new = f.update(TABLE, id, T0, &patch).await.unwrap();
    assert_eq!(new, later);
    let card = f.get(id).await.unwrap();
    assert_eq!(
        card,
        Card {
            title: "new".into(),
            n: Some(7),
            flag: Some(1),
            seen_at: Some(T0),
            body_json: None,
            body_text: None,
            updated_at: later,
            updated_by: SEEDED_USER_ID.to_string(),
        }
    );
}

#[tokio::test]
async fn stale_version_conflicts_and_leaves_the_row() {
    let f = Fixture::new().await;
    let id = f.create("old").await;
    let before = f.get(id).await.unwrap();
    for expected in [at(T0.as_millisecond() - 1), at(T0.as_millisecond() + 1)] {
        let err = f
            .update(TABLE, id, expected, &Patch::new().set("title", "lost"))
            .await
            .unwrap_err();
        assert_eq!(err, stale());
    }
    assert_eq!(f.get(id).await.unwrap(), before);
}

#[tokio::test]
async fn missing_row_is_not_found() {
    let f = Fixture::new().await;
    let err = f
        .update(TABLE, Id::new(), T0, &Patch::new().set("title", "x"))
        .await
        .unwrap_err();
    assert_eq!(err, CoreError::NotFound { entity: TABLE });
}

#[tokio::test]
async fn two_writers_with_the_same_version_one_wins() {
    let f = Fixture::new().await;
    let id = f.create("old").await;
    let (a, b) = (
        Patch::new().set("title", "a"),
        Patch::new().set("title", "b"),
    );
    let (ra, rb) = tokio::join!(f.update(TABLE, id, T0, &a), f.update(TABLE, id, T0, &b));
    let card = f.get(id).await.unwrap();
    match (ra, rb) {
        (Ok(v), Err(e)) => {
            assert_eq!((e, card.title.as_str(), card.updated_at), (stale(), "a", v));
        }
        (Err(e), Ok(v)) => {
            assert_eq!((e, card.title.as_str(), card.updated_at), (stale(), "b", v));
        }
        other => panic!("exactly one writer must win: {other:?}"),
    }
}

#[tokio::test]
async fn updates_in_the_same_millisecond_strictly_increase() {
    let f = Fixture::new().await;
    let id = f.create("old").await;
    let mut version = T0;
    for i in 1..=3 {
        let next = f
            .update(TABLE, id, version, &Patch::new().set("n", i))
            .await
            .unwrap();
        assert_eq!(next, at(T0.as_millisecond() + i));
        assert!(next > version);
        version = next;
    }
    // The previous version is now stale.
    let err = f.update(TABLE, id, T0, &Patch::new()).await.unwrap_err();
    assert_eq!(err, stale());
}

#[tokio::test]
async fn empty_patch_bumps_the_version_only() {
    let f = Fixture::new().await;
    let id = f.create("old").await;
    let before = f.get(id).await.unwrap();
    let new = f.update(TABLE, id, T0, &Patch::new()).await.unwrap();
    let after = f.get(id).await.unwrap();
    assert_eq!(
        after,
        Card {
            updated_at: new,
            ..before
        }
    );
    assert!(new > T0);
}

#[tokio::test]
async fn rich_text_sets_both_columns_and_nulls_when_empty() {
    let f = Fixture::new().await;
    let id = f.create("old").await;
    let doc = RichText::from_markdown("Jeanne Dupont **signe**").unwrap();
    let columns = doc.to_columns();
    let v1 = f
        .update(TABLE, id, T0, &Patch::new().rich_text("body", &doc))
        .await
        .unwrap();
    let card = f.get(id).await.unwrap();
    assert!(columns.json.is_some() && columns.text.is_some());
    assert_eq!(
        (card.body_json, card.body_text),
        (columns.json, columns.text)
    );

    let blank = RichText::from_json(r#"[{"type":"paragraph","content":[]}]"#).unwrap();
    f.update(TABLE, id, v1, &Patch::new().rich_text("body", &blank))
        .await
        .unwrap();
    let card = f.get(id).await.unwrap();
    assert_eq!((card.body_json, card.body_text), (None, None));
}

#[tokio::test]
async fn invalid_names_are_refused_before_any_sql() {
    let f = Fixture::new().await;
    let id = f.create("old").await;
    let before = f.get(id).await.unwrap();
    let err = f
        .update("versioned_card; --", id, T0, &Patch::new())
        .await
        .unwrap_err();
    assert_eq!(
        err,
        CoreError::Validation {
            field: "versioned.table",
            key: "validation.name"
        }
    );
    for (patch, key) in [
        (Patch::new().set("Title", "x"), "validation.name"),
        (Patch::new().set("updated_at", T0), "validation.reserved"),
        (
            Patch::new().set("title", "x").set("title", "y"),
            "validation.reserved",
        ),
    ] {
        let err = f.update(TABLE, id, T0, &patch).await.unwrap_err();
        assert_eq!(
            err,
            CoreError::Validation {
                field: "versioned.column",
                key
            }
        );
    }
    assert_eq!(f.get(id).await.unwrap(), before);
}

#[tokio::test]
async fn errors_carry_no_values() {
    let f = Fixture::new().await;
    let id = f.create("old").await;
    let secret = "Jeanne Dupont";
    let patch = Patch::new().set("title", secret);
    let err = f.update(TABLE, id, at(1), &patch).await.unwrap_err();
    for shown in [err.to_string(), format!("{err:?}"), format!("{patch:?}")] {
        assert!(!shown.contains(secret), "{shown}");
    }
}
