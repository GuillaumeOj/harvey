//! The mutation pipeline, end to end, on a test-only `widget_counter` table (spec #34 §11, cases 1–10).
//!
//! The table comes from a test migration appended to the production ones; nothing here ships.

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use harvey_core::migrate::testing::migrated_to;
use harvey_core::{
    Action, Actor, Change, CoreError, Ctx, EntityKey, FakeClock, Id, SEEDED_USER_ID, Source,
    UtcInstant, ensure_version, redact_change_log,
};
use harvey_db::{DataDir, MIGRATIONS, MaintenanceGuard, MaintenanceOp, Migration};
use serde_json::{Value, json};
use sqlx::{Row, SqliteConnection};

const ENTITY: &str = "widget_counter";
const RICH_TEXT: &[&str] = &["note"];
const SECRET: &str = "Jeanne Dupont";
const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);

const WIDGET_SQL: &str = "
CREATE TABLE widget_counter (
    id TEXT NOT NULL PRIMARY KEY,
    label TEXT NOT NULL UNIQUE,
    owner_id TEXT NULL REFERENCES user (id),
    value INTEGER NOT NULL,
    note_json TEXT NULL,
    note_text TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_widget_counter_note_json CHECK (note_json IS NULL OR JSON_VALID(note_json))
) STRICT;
";

/// One row of `widget_counter`.
#[derive(Debug, Clone, PartialEq)]
struct Widget {
    id: Id,
    label: String,
    value: i64,
    note_json: Option<Value>,
    note_text: Option<String>,
    updated_at: UtcInstant,
}

impl Widget {
    fn to_json(&self) -> Value {
        json!({
            "id": self.id.to_string(),
            "label": self.label,
            "value": self.value,
            "note_json": self.note_json,
            "note_text": self.note_text,
            "updated_at": self.updated_at.to_string(),
        })
    }

    /// What an app-sourced creation logs: the row without `note_text` (and `note_json` elided when set).
    fn as_logged_by_app(&self) -> Value {
        let mut v = self.to_json();
        v.as_object_mut().unwrap().remove("note_text");
        v
    }
}

async fn load(conn: &mut SqliteConnection, id: Id) -> Result<Widget, CoreError> {
    let row = sqlx::query(
        "SELECT label, value, note_json, note_text, updated_at FROM widget_counter WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(conn)
    .await?
    .ok_or(CoreError::NotFound { entity: ENTITY })?;
    let note: Option<String> = row.get("note_json");
    Ok(Widget {
        id,
        label: row.get("label"),
        value: row.get("value"),
        note_json: note.map(|n| serde_json::from_str(&n).unwrap()),
        note_text: row.get("note_text"),
        updated_at: row.get("updated_at"),
    })
}

/// The smallest service that exercises every rule of the pipeline.
struct WidgetCounterService {
    ctx: Ctx,
}

impl WidgetCounterService {
    async fn create(&self, label: Option<&str>, owner: Option<&str>) -> Result<Widget, CoreError> {
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let id = Id::new();
                    let (now, user) = (tx.now(), tx.actor().user_id);
                    sqlx::query(
                        "INSERT INTO widget_counter \
                     (id, label, owner_id, value, created_at, updated_at, created_by, updated_by) \
                     VALUES (?, ?, ?, 0, ?, ?, ?, ?)",
                    )
                    .bind(id)
                    .bind(label)
                    .bind(owner)
                    .bind(now)
                    .bind(now)
                    .bind(user)
                    .bind(user)
                    .execute(tx.conn())
                    .await?;
                    let widget = load(tx.conn(), id).await?;
                    tx.record(Change::create(ENTITY, id, widget.to_json()).rich_text(RICH_TEXT))
                        .await?;
                    Ok(widget)
                })
            })
            .await
    }

    async fn increment(
        &self,
        id: Id,
        expected_updated_at: UtcInstant,
    ) -> Result<Widget, CoreError> {
        self.ctx
            .write(|tx| Box::pin(async move {
                let before = load(tx.conn(), id).await?;
                ensure_version(before.updated_at, expected_updated_at)?;
                let updated_at = tx.touch(before.updated_at);
                let user = tx.actor().user_id;
                sqlx::query(
                    "UPDATE widget_counter SET value = value + 1, updated_at = ?, updated_by = ? WHERE id = ?",
                )
                .bind(updated_at)
                .bind(user)
                .bind(id)
                .execute(tx.conn())
                .await?;
                let after = load(tx.conn(), id).await?;
                tx.record(
                    Change::update(ENTITY, id, before.to_json(), after.to_json()).rich_text(RICH_TEXT),
                )
                .await?;
                Ok(after)
            }))
            .await
    }

    async fn set_note(&self, id: Id, doc: &Value, text: &str) -> Result<Widget, CoreError> {
        self.ctx
            .write(|tx| Box::pin(async move {
                let before = load(tx.conn(), id).await?;
                let updated_at = tx.touch(before.updated_at);
                sqlx::query(
                    "UPDATE widget_counter SET note_json = ?, note_text = ?, updated_at = ? WHERE id = ?",
                )
                .bind(doc.to_string())
                .bind(text)
                .bind(updated_at)
                .bind(id)
                .execute(tx.conn())
                .await?;
                let after = load(tx.conn(), id).await?;
                tx.record(
                    Change::update(ENTITY, id, before.to_json(), after.to_json()).rich_text(RICH_TEXT),
                )
                .await?;
                Ok(after)
            }))
            .await
    }

    /// FR-08: the row goes, its history keeps who/what/when but loses the data. Returns the redacted row count.
    async fn hard_delete(&self, id: Id) -> Result<u64, CoreError> {
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    load(tx.conn(), id).await?;
                    sqlx::query("DELETE FROM widget_counter WHERE id = ?")
                        .bind(id)
                        .execute(tx.conn())
                        .await?;
                    let redacted = redact_change_log(tx, ENTITY, id).await?;
                    tx.record(Change::hard_delete(ENTITY, id)).await?;
                    Ok(redacted)
                })
            })
            .await
    }
}

/// One `change_log` row, as stored.
#[derive(Debug)]
struct LogRow {
    entity: String,
    entity_id: String,
    action: String,
    source: String,
    user_id: String,
    at: UtcInstant,
    before: Option<Value>,
    after: Option<Value>,
}

struct Fixture {
    _tmp: tempfile::TempDir,
    clock: FakeClock,
    svc: WidgetCounterService,
}

impl Fixture {
    async fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let version = MIGRATIONS.last().unwrap().version + 1;
        let mut migrations: Vec<Migration<'_>> = MIGRATIONS.to_vec();
        migrations.push(Migration {
            version,
            name: "widget_counter",
            sql: WIDGET_SQL,
        });
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let db = Arc::new(migrated_to(dir, version, &migrations).await.unwrap());
        let clock = FakeClock::new(T0);
        let ctx = Ctx::new(db, Arc::new(clock.clone()), Actor::app());
        Self {
            _tmp: tmp,
            clock,
            svc: WidgetCounterService { ctx },
        }
    }

    fn ctx(&self) -> &Ctx {
        &self.svc.ctx
    }

    fn as_actor(&self, actor: Actor) -> WidgetCounterService {
        WidgetCounterService {
            ctx: self.ctx().with_actor(actor),
        }
    }

    async fn log(&self) -> Vec<LogRow> {
        self.ctx()
            .read(|c| Box::pin(async move {
                let rows = sqlx::query(
                    "SELECT entity, entity_id, action, source, user_id, at, before_json, after_json \
                     FROM change_log ORDER BY id",
                )
                .fetch_all(c)
                .await?;
                Ok(rows
                    .iter()
                    .map(|r| {
                        let json = |col: &str| {
                            r.get::<Option<String>, _>(col)
                                .map(|t| serde_json::from_str(&t).unwrap())
                        };
                        LogRow {
                            entity: r.get("entity"),
                            entity_id: r.get("entity_id"),
                            action: r.get("action"),
                            source: r.get("source"),
                            user_id: r.get("user_id"),
                            at: r.get("at"),
                            before: json("before_json"),
                            after: json("after_json"),
                        }
                    })
                    .collect())
            }))
            .await
            .unwrap()
    }

    async fn widgets(&self) -> i64 {
        self.ctx()
            .read(|c| {
                Box::pin(async move {
                    Ok(sqlx::query("SELECT count(*) FROM widget_counter")
                        .fetch_one(c)
                        .await?
                        .get(0))
                })
            })
            .await
            .unwrap()
    }

    async fn get(&self, id: Id) -> Result<Widget, CoreError> {
        self.ctx()
            .read(|c| Box::pin(async move { load(c, id).await }))
            .await
    }
}

/// Case 1: the data change and its log row commit together, and a read after commit sees both.
#[tokio::test]
async fn data_and_log_commit_together() {
    let f = Fixture::new().await;
    let w = f.svc.create(Some("first"), None).await.unwrap();
    assert_eq!(f.get(w.id).await.unwrap(), w);
    let log = f.log().await;
    assert_eq!(log.len(), 1);
    let row = &log[0];
    assert_eq!(
        (row.entity.as_str(), row.action.as_str()),
        (ENTITY, "create")
    );
    assert_eq!(row.entity_id, w.id.to_string());
    assert_eq!(row.before, None);
    assert_eq!(row.after, Some(w.as_logged_by_app()));
}

/// Case 2: an error after the data change rolls both back.
#[tokio::test]
async fn closure_error_rolls_back_data_and_log() {
    let f = Fixture::new().await;
    let err = f
        .ctx()
        .write(|tx| {
            Box::pin(async move {
                let now = tx.now();
                let id = Id::new();
                sqlx::query(
                    "INSERT INTO widget_counter \
                 (id, label, value, created_at, updated_at, created_by, updated_by) \
                 VALUES (?, 'x', 0, ?, ?, ?, ?)",
                )
                .bind(id)
                .bind(now)
                .bind(now)
                .bind(SEEDED_USER_ID)
                .bind(SEEDED_USER_ID)
                .execute(tx.conn())
                .await?;
                tx.record(Change::create(ENTITY, id, json!({ "id": id.to_string() })))
                    .await?;
                Err::<(), _>(CoreError::Validation {
                    field: "widget_counter.value",
                    key: "validation.too_big",
                })
            })
        })
        .await
        .unwrap_err();
    assert_eq!(
        err,
        CoreError::Validation {
            field: "widget_counter.value",
            key: "validation.too_big"
        }
    );
    assert_eq!(f.widgets().await, 0);
    assert!(f.log().await.is_empty());
}

/// Case 3: source, user and instant come from the actor and the clock; `updated_at` is the log's `at`.
#[tokio::test]
async fn actor_and_clock_are_recorded() {
    let f = Fixture::new().await;
    let w = f
        .as_actor(Actor::widget())
        .create(Some("w"), None)
        .await
        .unwrap();
    let later = UtcInstant::from_millisecond_unchecked(T0.as_millisecond() + 60_000);
    f.clock.set(later);
    let w2 = f
        .as_actor(Actor::mcp())
        .increment(w.id, w.updated_at)
        .await
        .unwrap();
    let log = f.log().await;
    assert_eq!(w.updated_at, T0);
    assert_eq!(w2.updated_at, later);
    for (row, (source, at)) in log.iter().zip([("widget", T0), ("mcp", later)]) {
        assert_eq!(row.source, source);
        assert_eq!(row.user_id, SEEDED_USER_ID.to_string());
        assert_eq!(row.at, at);
    }
    assert_eq!(f.ctx().actor().source, Source::App);
}

/// Case 4: `Ok` without a `record` is a bug, caught in tests.
#[tokio::test]
#[should_panic(expected = "without recording a change")]
async fn ok_without_record_panics() {
    let f = Fixture::new().await;
    f.ctx()
        .write(|_tx| Box::pin(async move { Ok(()) }))
        .await
        .unwrap();
}

/// Case 5: under a frozen clock, every update still moves `updated_at` forward.
#[tokio::test]
async fn touch_strictly_increases_under_a_frozen_clock() {
    let f = Fixture::new().await;
    let mut w = f.svc.create(Some("w"), None).await.unwrap();
    let mut seen = vec![w.updated_at];
    for _ in 0..5 {
        w = f.svc.increment(w.id, w.updated_at).await.unwrap();
        seen.push(w.updated_at);
    }
    assert!(seen.windows(2).all(|p| p[0] < p[1]), "{seen:?}");
    assert_eq!(w.value, 5);
    // Each log row's `at` is the transaction's instant (the frozen clock), not the touched value.
    assert!(f.log().await.iter().all(|r| r.at == T0));
}

/// Case 6: a stale `updated_at` is a conflict, and nothing is written.
#[tokio::test]
async fn stale_version_conflicts_and_writes_nothing() {
    let f = Fixture::new().await;
    let w = f.svc.create(Some("w"), None).await.unwrap();
    let w1 = f.svc.increment(w.id, w.updated_at).await.unwrap();
    let err = f.svc.increment(w.id, w.updated_at).await.unwrap_err();
    assert_eq!(
        err,
        CoreError::Conflict {
            key: "conflict.stale"
        }
    );
    assert_eq!(f.get(w.id).await.unwrap(), w1);
    assert_eq!(f.log().await.len(), 2);
    assert_eq!(
        f.svc.increment(Id::new(), T0).await.unwrap_err(),
        CoreError::NotFound { entity: ENTITY }
    );
}

/// Case 7: a hard delete redacts the history of that one row only.
#[tokio::test]
async fn redaction_is_scoped_to_one_entity_and_id() {
    let f = Fixture::new().await;
    let a = f.svc.create(Some("a"), None).await.unwrap();
    let a = f.svc.increment(a.id, a.updated_at).await.unwrap();
    let b = f.svc.create(Some("b"), None).await.unwrap();
    // Another entity whose id has the same text as `a`.
    f.ctx()
        .write(|tx| {
            Box::pin(async move {
                tx.record(
                    Change::create("other_thing", a.id, json!({ "id": a.id.to_string() }))
                        .with_action(Action::custom("convert")),
                )
                .await
            })
        })
        .await
        .unwrap();

    assert_eq!(f.svc.hard_delete(a.id).await.unwrap(), 2);
    assert_eq!(
        f.get(a.id).await.unwrap_err(),
        CoreError::NotFound { entity: ENTITY }
    );
    assert_eq!(f.get(b.id).await.unwrap(), b);

    let log = f.log().await;
    let a_text = a.id.to_string();
    let a_rows: Vec<&LogRow> = log
        .iter()
        .filter(|r| r.entity == ENTITY && r.entity_id == a_text)
        .collect();
    assert_eq!(
        a_rows.iter().map(|r| r.action.as_str()).collect::<Vec<_>>(),
        ["create", "update", "delete"]
    );
    assert!(
        a_rows
            .iter()
            .all(|r| r.before.is_none() && r.after.is_none())
    );
    assert!(a_rows.iter().all(|r| r.source == "app" && r.at == T0));
    let b_row = log
        .iter()
        .find(|r| r.entity_id == b.id.to_string())
        .unwrap();
    assert_eq!(b_row.after, Some(b.as_logged_by_app()));
    let other = log.iter().find(|r| r.entity == "other_thing").unwrap();
    assert_eq!(
        (other.entity_id.as_str(), other.action.as_str()),
        (a_text.as_str(), "convert")
    );
    assert!(other.after.is_some());
}

/// Case 8: rich text is logged in full for MCP only; the app logs that it changed.
#[tokio::test]
async fn rich_text_policy_depends_on_the_source() {
    let f = Fixture::new().await;
    let w = f.svc.create(Some("w"), None).await.unwrap();
    let doc = json!({ "type": "doc", "content": [{ "text": SECRET }] });

    let w1 = f.svc.set_note(w.id, &doc, SECRET).await.unwrap();
    let w2 = f
        .as_actor(Actor::mcp())
        .set_note(w.id, &json!({ "type": "doc", "content": [] }), "")
        .await
        .unwrap();
    let w3 = f.svc.set_note(w.id, &doc, SECRET).await.unwrap();

    let log = f.log().await;
    let (app, mcp) = (&log[1], &log[2]);
    assert_eq!(app.source, "app");
    assert_eq!(
        app.after,
        Some(json!({
            "id": w.id.to_string(),
            "note_json": { "changed": true },
            "updated_at": w1.updated_at.to_string(),
        }))
    );
    // Before the first note there was none: `null` carries no data and stays.
    assert_eq!(app.before.as_ref().unwrap()["note_json"], Value::Null);
    assert!(app.before.as_ref().unwrap().get("note_text").is_none());

    assert_eq!(mcp.source, "mcp");
    assert_eq!(mcp.before.as_ref().unwrap()["note_json"], doc);
    assert_eq!(mcp.before.as_ref().unwrap()["note_text"], SECRET);
    assert_eq!(
        mcp.after.as_ref().unwrap()["note_json"],
        w2.note_json.unwrap()
    );

    let again = &log[3];
    assert_eq!(
        again.before.as_ref().unwrap()["note_json"],
        json!({ "changed": true })
    );
    assert_eq!(
        again.after.as_ref().unwrap()["updated_at"],
        w3.updated_at.to_string()
    );
    let app_rows = [app, again].map(|r| format!("{:?} {:?}", r.before, r.after));
    assert!(
        app_rows.iter().all(|t| !t.contains("Jeanne")),
        "{app_rows:?}"
    );
}

/// Case 9: a busy error inside the closure re-runs it; any other error comes back unchanged.
#[tokio::test]
async fn busy_retries_and_other_errors_pass_through() {
    let f = Fixture::new().await;
    let runs = &AtomicU32::new(0);
    let id = f
        .ctx()
        .write(|tx| {
            Box::pin(async move {
                let id = Id::new();
                tx.record(Change::create(ENTITY, id, json!({ "id": id.to_string() })))
                    .await?;
                if runs.fetch_add(1, Ordering::SeqCst) == 0 {
                    // What `?` gives for SQLITE_BUSY raised by a statement.
                    return Err(harvey_db::DbError::Sqlite {
                        code: 5,
                        constraint: None,
                    }
                    .into());
                }
                Ok(id)
            })
        })
        .await
        .unwrap();
    assert_eq!(runs.load(Ordering::SeqCst), 2);
    let log = f.log().await;
    assert_eq!(log.len(), 1, "the first attempt's record was rolled back");
    assert_eq!(log[0].entity_id, id.to_string());

    // A busy COMMIT re-runs the closure too.
    f.ctx().db().inject_commit_busy(1);
    let w = f.svc.create(Some("w"), None).await.unwrap();
    assert_eq!(f.get(w.id).await.unwrap(), w);
    assert_eq!(f.log().await.len(), 2);

    // Busy for good: `Storage`, after the retries.
    let runs = &AtomicU32::new(0);
    let err = f
        .ctx()
        .write(|_tx| {
            Box::pin(async move {
                runs.fetch_add(1, Ordering::SeqCst);
                Err::<(), _>(CoreError::Storage)
            })
        })
        .await
        .unwrap_err();
    assert_eq!(err, CoreError::Storage);
    assert_eq!(runs.load(Ordering::SeqCst), 4);

    for e in [
        CoreError::Validation {
            field: "widget_counter.value",
            key: "validation.range",
        },
        CoreError::NotFound { entity: ENTITY },
        CoreError::PermissionDenied { resource: ENTITY },
        CoreError::Internal,
    ] {
        let runs = &AtomicU32::new(0);
        let got = f
            .ctx()
            .write(|_tx| {
                Box::pin(async move {
                    runs.fetch_add(1, Ordering::SeqCst);
                    Err::<(), _>(e)
                })
            })
            .await
            .unwrap_err();
        assert_eq!(got, e);
        assert_eq!(runs.load(Ordering::SeqCst), 1);
        assert_eq!(
            f.ctx()
                .read(|_c| Box::pin(async move { Err::<(), _>(e) }))
                .await
                .unwrap_err(),
            e
        );
    }
}

/// A SQLite error that means "the file cannot be used" (FULL, IOERR, CORRUPT, CANTOPEN) is not busy: the closure
/// runs once, whatever the mapped error is.
#[tokio::test]
async fn unusable_file_codes_are_not_retried() {
    let f = Fixture::new().await;
    for code in [13, 10, 11, 14, 778] {
        let runs = &AtomicU32::new(0);
        let err = f
            .ctx()
            .write(|_tx| {
                Box::pin(async move {
                    runs.fetch_add(1, Ordering::SeqCst);
                    Err::<(), _>(
                        harvey_db::DbError::Sqlite {
                            code,
                            constraint: None,
                        }
                        .into(),
                    )
                })
            })
            .await
            .unwrap_err();
        assert_eq!(err, CoreError::Internal, "code {code}");
        assert_eq!(runs.load(Ordering::SeqCst), 1, "code {code}");
    }
}

/// Case 10: real UNIQUE / NOT NULL / FK violations map through `From<DbError>`, never showing the value.
#[tokio::test]
async fn constraint_violations_map_without_values() {
    let f = Fixture::new().await;
    f.svc.create(Some(SECRET), None).await.unwrap();
    let cases = [
        (
            f.svc.create(Some(SECRET), None).await.unwrap_err(),
            CoreError::Conflict {
                key: "conflict.unique.widget_counter.label",
            },
        ),
        (
            f.svc.create(None, None).await.unwrap_err(),
            CoreError::Validation {
                field: "widget_counter.label",
                key: "validation.required",
            },
        ),
        (
            f.svc.create(Some("x"), Some(SECRET)).await.unwrap_err(),
            CoreError::Validation {
                field: "foreign_key",
                key: "validation.reference_missing",
            },
        ),
    ];
    for (got, want) in cases {
        assert_eq!(got, want);
        let shown = format!("{got} {got:?}");
        assert!(
            !shown.contains("Jeanne") && !shown.contains("Dupont"),
            "{shown}"
        );
    }
    assert_eq!(f.widgets().await, 1);
    assert_eq!(f.log().await.len(), 1);
}

/// `record` refuses malformed names and sides; the transaction then rolls back.
#[tokio::test]
async fn record_validates_its_input() {
    let f = Fixture::new().await;
    let id = Id::new();
    let invalid = |field| {
        Err(CoreError::Validation {
            field,
            key: "validation.json_object",
        })
    };
    let cases = [
        (
            Change::create("Widget", id, json!({})),
            Err(CoreError::Validation {
                field: "change_log.entity",
                key: "validation.name",
            }),
        ),
        (
            Change::create(ENTITY, id, json!({})).with_action(Action::custom("x")),
            Ok(()),
        ),
        (
            Change::create(ENTITY, id, json!([1])),
            invalid("change_log.after_json"),
        ),
        (
            Change::delete(ENTITY, id, json!("x")),
            invalid("change_log.before_json"),
        ),
        (
            Change::update(ENTITY, id, json!(1), json!({})),
            invalid("change_log.before_json"),
        ),
    ];
    for (change, want) in &cases {
        let got = f
            .ctx()
            .write(|tx| Box::pin(async move { tx.record(change.clone()).await }))
            .await;
        assert_eq!(&got, want);
    }
    let err = f
        .ctx()
        .write(|tx| {
            Box::pin(async move {
                redact_change_log(tx, "Bad-Name", id).await?;
                tx.record(Change::hard_delete(ENTITY, id)).await
            })
        })
        .await
        .unwrap_err();
    assert_eq!(
        err,
        CoreError::Validation {
            field: "change_log.entity",
            key: "validation.name"
        }
    );
    assert_eq!(f.log().await.len(), 1);
}

fn assert_send<T: Send>(_: &T) {}

/// `Ctx::write` and `Ctx::read` futures are `Send` even when the closure borrows the caller's data, so a service
/// call runs in `tokio::spawn` (a Tauri command, an rmcp handler). A compile-time proof; the asserts check the data.
#[tokio::test]
async fn ctx_futures_are_send_and_closures_may_borrow() {
    let f = Fixture::new().await;
    let ctx = f.ctx().clone();
    let task = tokio::spawn(async move {
        let label = String::from(SECRET);
        let doc = json!({ "type": "doc", "content": [] });
        let (label, doc) = (&label, &doc);
        let fut = ctx.write(|tx| {
            Box::pin(async move {
                let (id, now, user) = (Id::new(), tx.now(), tx.actor().user_id);
                sqlx::query(
                    "INSERT INTO widget_counter \
                     (id, label, value, note_json, created_at, updated_at, created_by, updated_by) \
                     VALUES (?, ?, 0, ?, ?, ?, ?, ?)",
                )
                .bind(id)
                .bind(label)
                .bind(doc.to_string())
                .bind(now)
                .bind(now)
                .bind(user)
                .bind(user)
                .execute(tx.conn())
                .await?;
                tx.record(Change::create(ENTITY, id, json!({ "id": id.to_string() })))
                    .await?;
                Ok(id)
            })
        });
        assert_send(&fut);
        let id = fut.await?;
        let fut = ctx.read(|c| Box::pin(async move { load(c, id).await }));
        assert_send(&fut);
        let w = fut.await?;
        Ok::<_, CoreError>((w.label == *label, w.note_json.as_ref() == Some(doc)))
    });
    assert_eq!(task.await.unwrap(), Ok((true, true)));
    assert_eq!(f.log().await.len(), 1);
}

/// A change keyed by text (a setting) is logged and redacted like one keyed by an id.
#[tokio::test]
async fn text_entity_keys_are_logged_and_redacted() {
    let f = Fixture::new().await;
    let key = EntityKey::text("invoice.default_rate").unwrap();
    let key = &key;
    f.ctx()
        .write(|tx| {
            Box::pin(async move {
                tx.record(Change::update(
                    "setting",
                    key.clone(),
                    json!({ "value": 1 }),
                    json!({ "value": 2 }),
                ))
                .await
            })
        })
        .await
        .unwrap();
    let log = f.log().await;
    assert_eq!(
        (log[0].entity.as_str(), log[0].entity_id.as_str()),
        ("setting", "invoice.default_rate")
    );
    assert_eq!(log[0].after, Some(json!({ "value": 2 })));
    let redacted = f
        .ctx()
        .write(|tx| {
            Box::pin(async move {
                let n = redact_change_log(tx, "setting", key.clone()).await?;
                tx.record(Change::hard_delete("setting", key.clone()))
                    .await?;
                Ok(n)
            })
        })
        .await
        .unwrap();
    assert_eq!(redacted, 1);
    assert!(
        f.log()
            .await
            .iter()
            .all(|r| r.before.is_none() && r.after.is_none())
    );
}

/// #65: a caller that checked for maintenance before the lock was taken cannot commit during the operation. The state
/// is read inside the transaction, and the closure does not run.
#[tokio::test]
async fn a_write_is_refused_until_the_maintenance_ends() {
    let f = Fixture::new().await;
    for op in [MaintenanceOp::Migration, MaintenanceOp::Restore] {
        let clock = Arc::new(f.clock.clone());
        let guard = MaintenanceGuard::acquire(f.ctx().db(), op, clock)
            .await
            .unwrap();
        for actor in [Actor::app(), Actor::mcp(), Actor::widget()] {
            let runs = &AtomicU32::new(0);
            let refused = f
                .as_actor(actor)
                .ctx
                .write(|_tx| {
                    Box::pin(async move {
                        runs.fetch_add(1, Ordering::SeqCst);
                        Ok(())
                    })
                })
                .await;
            assert_eq!(refused, Err(CoreError::Maintenance));
            assert_eq!(runs.load(Ordering::SeqCst), 0);
        }
        guard.finish().await.unwrap();
        f.svc.create(Some(op.name()), None).await.unwrap();
    }
    assert_eq!(f.widgets().await, 2);
    assert_eq!(f.log().await.len(), 2);
}
