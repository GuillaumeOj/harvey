//! The mutation pipeline: one write transaction holds the data change and its `change_log` rows.
//!
//! A service runs its SQL inside [`Repository::write`] (through `Ctx::write`). The closure gets a [`WriteTx`]: the
//! connection, the transaction's instant ([`WriteTx::now`]), the actor, and [`WriteTx::record`], which writes one
//! `change_log` row in the same transaction. A closure that returns `Ok` without recording anything is a bug: it
//! panics in debug builds and tests, and is logged in release.

use std::collections::BTreeSet;
use std::future::Future;

use harvey_db::DbError;
use serde_json::{Map, Value};
use sqlx::SqliteConnection;

use crate::{Actor, Clock, CoreError, Db, Id, Source, UtcInstant};

/// Carries a non-busy `CoreError` of the closure through `harvey_db`, which only knows `DbError`.
const CLOSURE_ERROR: DbError = DbError::Other("core.closure_error");

/// Read and write transactions with `CoreError` closures. Implemented for [`Db`] over `harvey_db::{read, write}`.
pub trait Repository: Send + Sync {
    /// Runs `f` in a read transaction on the reader pool.
    ///
    /// **`f` is pure database work and may run more than once**: a [`CoreError::Storage`] (a busy database) re-runs
    /// it after the next backoff step.
    ///
    /// # Errors
    ///
    /// The error of `f`, unchanged, or the mapped database error.
    fn read<T, F>(&self, f: F) -> impl Future<Output = Result<T, CoreError>>
    where
        F: for<'c> AsyncFnMut(&'c mut SqliteConnection) -> Result<T, CoreError>;

    /// Runs `f` in a `BEGIN IMMEDIATE` transaction, as `actor`, at `clock`'s instant, and commits.
    ///
    /// **`f` is pure database work: no external I/O, no user interaction. It may run more than once**: on a busy
    /// database at `BEGIN`, at `COMMIT`, or inside `f` (a [`CoreError::Storage`] it returns), everything is rolled
    /// back and `f` re-runs with a fresh [`WriteTx`] after the next backoff step. Any other error rolls back and is
    /// returned unchanged.
    ///
    /// # Errors
    ///
    /// The error of `f`, unchanged; [`CoreError::Storage`] once the retries are spent; or the mapped database error.
    ///
    /// # Panics
    ///
    /// In debug builds, when `f` returns `Ok` without calling [`WriteTx::record`].
    fn write<T, F>(
        &self,
        actor: Actor,
        clock: &dyn Clock,
        f: F,
    ) -> impl Future<Output = Result<T, CoreError>>
    where
        F: for<'t, 'c> AsyncFnMut(&'t mut WriteTx<'c>) -> Result<T, CoreError>;
}

impl Repository for Db {
    async fn read<T, F>(&self, mut f: F) -> Result<T, CoreError>
    where
        F: for<'c> AsyncFnMut(&'c mut SqliteConnection) -> Result<T, CoreError>,
    {
        let mut failure = None;
        let result = harvey_db::read(self, async |conn| {
            f(conn).await.map_err(|e| carry(&mut failure, e))
        })
        .await;
        finish(result, failure)
    }

    async fn write<T, F>(&self, actor: Actor, clock: &dyn Clock, mut f: F) -> Result<T, CoreError>
    where
        F: for<'t, 'c> AsyncFnMut(&'t mut WriteTx<'c>) -> Result<T, CoreError>,
    {
        let mut failure = None;
        let result = harvey_db::write(self, async |conn| {
            let mut tx = WriteTx {
                conn,
                now: clock.now(),
                actor,
                records: 0,
            };
            let value = f(&mut tx).await.map_err(|e| carry(&mut failure, e))?;
            debug_assert!(
                tx.records > 0,
                "a write transaction returned Ok without recording a change"
            );
            if tx.records == 0 {
                tracing::error!("a write transaction returned Ok without recording a change");
            }
            Ok(value)
        })
        .await;
        finish(result, failure)
    }
}

/// `Storage` goes back to `harvey_db` as busy, so the attempt is retried; anything else is kept aside and replaced
/// by a non-busy marker, so `harvey_db` rolls back and returns at once.
fn carry(slot: &mut Option<CoreError>, e: CoreError) -> DbError {
    if e == CoreError::Storage {
        *slot = None;
        DbError::Busy
    } else {
        *slot = Some(e);
        CLOSURE_ERROR
    }
}

fn finish<T>(result: Result<T, DbError>, slot: Option<CoreError>) -> Result<T, CoreError> {
    result.map_err(|e| match slot {
        Some(core) if e == CLOSURE_ERROR => core,
        _ => e.into(),
    })
}

/// One attempt of a write transaction. Built by [`Repository::write`]; a retry gets a new one.
#[derive(Debug)]
pub struct WriteTx<'c> {
    conn: &'c mut SqliteConnection,
    now: UtcInstant,
    actor: Actor,
    records: u32,
}

impl WriteTx<'_> {
    /// The connection, inside the transaction.
    pub fn conn(&mut self) -> &mut SqliteConnection {
        self.conn
    }

    /// The transaction's instant, read from the clock once per attempt: every `updated_at` and `change_log.at` it
    /// writes is this one.
    #[must_use]
    pub const fn now(&self) -> UtcInstant {
        self.now
    }

    /// Who the change is attributed to.
    #[must_use]
    pub const fn actor(&self) -> Actor {
        self.actor
    }

    /// The new `updated_at` of a row whose current one is `prev_updated_at`: see [`touch`].
    #[must_use]
    pub fn touch(&self, prev_updated_at: UtcInstant) -> UtcInstant {
        touch(self.now, prev_updated_at)
    }

    /// Writes one `change_log` row in this transaction: the change, the actor's source and user, and
    /// [`now`](Self::now). Rich-text fields are elided for the app and the widget (see [`Change::rich_text`]).
    ///
    /// # Errors
    ///
    /// `Validation` with field `change_log.entity` / `change_log.action` when a name is not `[a-z_]+`, or
    /// `change_log.before_json` / `change_log.after_json` when a side is not a JSON object; a database error.
    pub async fn record(&mut self, change: Change) -> Result<(), CoreError> {
        check_name(change.entity, "change_log.entity")?;
        check_name(change.action.as_str(), "change_log.action")?;
        let source = self.actor.source;
        let before = side(
            change.before,
            change.rich_text,
            source,
            "change_log.before_json",
        )?;
        let after = side(
            change.after,
            change.rich_text,
            source,
            "change_log.after_json",
        )?;
        sqlx::query(
            "INSERT INTO change_log \
             (entity, entity_id, action, source, user_id, at, before_json, after_json) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(change.entity)
        .bind(change.entity_id)
        .bind(change.action.as_str())
        .bind(source.as_str())
        .bind(self.actor.user_id)
        .bind(self.now)
        .bind(before)
        .bind(after)
        .execute(&mut *self.conn)
        .await?;
        self.records += 1;
        Ok(())
    }
}

/// `max(now, prev_updated_at + 1 ms)`: strictly after `prev_updated_at`, even when the clock has not moved (FR-43).
/// At [`UtcInstant::MAX`] it stays there.
#[must_use]
pub fn touch(now: UtcInstant, prev_updated_at: UtcInstant) -> UtcInstant {
    let next = if prev_updated_at < UtcInstant::MAX {
        UtcInstant::from_millisecond_unchecked(prev_updated_at.as_millisecond() + 1)
    } else {
        UtcInstant::MAX
    };
    now.max(next)
}

/// Optimistic concurrency (FR-43): the row's `updated_at` must still be the one the caller read.
///
/// # Errors
///
/// `Conflict { key: "conflict.stale" }` when `current != expected`.
pub fn ensure_version(current: UtcInstant, expected: UtcInstant) -> Result<(), CoreError> {
    if current == expected {
        Ok(())
    } else {
        Err(CoreError::Conflict {
            key: "conflict.stale",
        })
    }
}

/// Hard delete (FR-08): nulls `before_json` and `after_json` on every `change_log` row of `(entity, entity_id)`,
/// keeping who did what and when. Returns the number of rows touched. Not a [`WriteTx::record`]: the caller then
/// records its own [`Change::hard_delete`].
///
/// # Errors
///
/// `Validation { field: "change_log.entity", .. }` for a name that is not `[a-z_]+`; a database error.
pub async fn redact_change_log(
    tx: &mut WriteTx<'_>,
    entity: &'static str,
    entity_id: Id,
) -> Result<u64, CoreError> {
    check_name(entity, "change_log.entity")?;
    let done = sqlx::query(
        "UPDATE change_log SET before_json = NULL, after_json = NULL \
         WHERE entity = ? AND entity_id = ? AND (before_json IS NOT NULL OR after_json IS NOT NULL)",
    )
    .bind(entity)
    .bind(entity_id)
    .execute(tx.conn())
    .await?;
    Ok(done.rows_affected())
}

/// What a `change_log` row says happened. An open set: the constants, or [`Action::custom`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Action(&'static str);

impl Action {
    /// A new row.
    pub const CREATE: Self = Self("create");
    /// A changed row.
    pub const UPDATE: Self = Self("update");
    /// A row archived (soft delete).
    pub const ARCHIVE: Self = Self("archive");
    /// An archived row restored.
    pub const RESTORE: Self = Self("restore");
    /// A row removed.
    pub const DELETE: Self = Self("delete");

    /// A domain action such as `"convert"`.
    ///
    /// # Panics
    ///
    /// When `name` is not `[a-z_]+` (a compile error in a constant).
    #[must_use]
    pub const fn custom(name: &'static str) -> Self {
        assert!(is_name(name), "an action is [a-z_]+");
        Self(name)
    }

    /// The stored text.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        self.0
    }
}

/// One `change_log` row to write. Build it with [`create`](Self::create), [`update`](Self::update),
/// [`delete`](Self::delete) or [`hard_delete`](Self::hard_delete), which apply the before/after policy.
///
/// `Debug` shows the entity, id and action only: the sides hold personal data (NFR-02).
#[derive(Clone, PartialEq)]
pub struct Change {
    /// The table, for example `"matter"`.
    pub entity: &'static str,
    /// The row's id.
    pub entity_id: Id,
    /// What happened.
    pub action: Action,
    /// The row before, as a JSON object keyed by column; `None` for a creation.
    pub before: Option<Value>,
    /// The row after, as a JSON object keyed by column; `None` for a deletion.
    pub after: Option<Value>,
    /// The rich-text fields of the entity, by stem: `"note"` for `note_json` / `note_text`. From the app or the
    /// widget, [`WriteTx::record`] logs `{"note_json": {"changed": true}}` and leaves `note_text` out; from MCP it
    /// logs both in full (FR-165 undo needs them).
    pub rich_text: &'static [&'static str],
}

impl std::fmt::Debug for Change {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Change")
            .field("entity", &self.entity)
            .field("entity_id", &self.entity_id)
            .field("action", &self.action)
            .finish_non_exhaustive()
    }
}

impl Change {
    /// A creation: `before = null`, `after` = every column.
    #[must_use]
    pub const fn create(entity: &'static str, entity_id: Id, after: Value) -> Self {
        Self::new(entity, entity_id, Action::CREATE, None, Some(after))
    }

    /// A change: only the columns that differ, plus `id`, on both sides. `before` and `after` are the whole rows.
    #[must_use]
    pub fn update(entity: &'static str, entity_id: Id, before: Value, after: Value) -> Self {
        let (before, after) = diff(before, after);
        Self::new(entity, entity_id, Action::UPDATE, Some(before), Some(after))
    }

    /// A deletion that keeps its history: `before` = every column, `after = null`.
    #[must_use]
    pub const fn delete(entity: &'static str, entity_id: Id, before: Value) -> Self {
        Self::new(entity, entity_id, Action::DELETE, Some(before), None)
    }

    /// A hard delete (FR-08), recorded after [`redact_change_log`]: no data on either side.
    #[must_use]
    pub const fn hard_delete(entity: &'static str, entity_id: Id) -> Self {
        Self::new(entity, entity_id, Action::DELETE, None, None)
    }

    /// The same change with another action (`archive`, `restore`, a custom one); the sides are kept.
    #[must_use]
    pub const fn with_action(mut self, action: Action) -> Self {
        self.action = action;
        self
    }

    /// Declares the entity's rich-text fields; see [`Change::rich_text`](Self#structfield.rich_text).
    #[must_use]
    pub const fn rich_text(mut self, stems: &'static [&'static str]) -> Self {
        self.rich_text = stems;
        self
    }

    const fn new(
        entity: &'static str,
        entity_id: Id,
        action: Action,
        before: Option<Value>,
        after: Option<Value>,
    ) -> Self {
        Self {
            entity,
            entity_id,
            action,
            before,
            after,
            rich_text: &[],
        }
    }
}

/// The columns that differ between two rows, plus `id`. Non-objects are returned unchanged (and refused by
/// `record`).
fn diff(before: Value, after: Value) -> (Value, Value) {
    let (mut old, mut new) = match (before, after) {
        (Value::Object(old), Value::Object(new)) => (old, new),
        pair => return pair,
    };
    let keys: BTreeSet<String> = old.keys().chain(new.keys()).cloned().collect();
    let (mut b, mut a) = (Map::new(), Map::new());
    for key in keys {
        let (ov, nv) = (old.remove(&key), new.remove(&key));
        if key == "id" || ov != nv {
            b.insert(key.clone(), ov.unwrap_or(Value::Null));
            a.insert(key, nv.unwrap_or(Value::Null));
        }
    }
    (Value::Object(b), Value::Object(a))
}

/// Serializes one side for storage: a JSON object or nothing, rich text elided unless the source is MCP.
fn side(
    value: Option<Value>,
    rich_text: &[&str],
    source: Source,
    field: &'static str,
) -> Result<Option<String>, CoreError> {
    let Some(value) = value else {
        return Ok(None);
    };
    let Value::Object(mut map) = value else {
        return Err(CoreError::Validation {
            field,
            key: "validation.json_object",
        });
    };
    if source != Source::Mcp {
        for stem in rich_text {
            let json = format!("{stem}_json");
            if map.get(&json).is_some_and(|v| !v.is_null()) {
                map.insert(json, serde_json::json!({ "changed": true }));
            }
            map.remove(&format!("{stem}_text"));
        }
    }
    Ok(Some(Value::Object(map).to_string()))
}

const fn is_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    if bytes.is_empty() {
        return false;
    }
    let mut i = 0;
    while i < bytes.len() {
        if !(bytes[i].is_ascii_lowercase() || bytes[i] == b'_') {
            return false;
        }
        i += 1;
    }
    true
}

fn check_name(name: &str, field: &'static str) -> Result<(), CoreError> {
    if is_name(name) {
        Ok(())
    } else {
        Err(CoreError::Validation {
            field,
            key: "validation.name",
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const T: UtcInstant = UtcInstant::from_millisecond_unchecked(1_000);

    fn at(ms: i64) -> UtcInstant {
        UtcInstant::from_millisecond_unchecked(ms)
    }

    #[test]
    fn touch_is_strictly_after_prev() {
        assert_eq!(touch(T, at(1_000)), at(1_001));
        assert_eq!(touch(T, at(5_000)), at(5_001));
        assert_eq!(touch(at(9_000), at(5_000)), at(9_000));
        assert_eq!(touch(T, UtcInstant::MAX), UtcInstant::MAX);
    }

    #[test]
    fn ensure_version_compares_exactly() {
        assert_eq!(ensure_version(T, T), Ok(()));
        assert_eq!(
            ensure_version(T, at(1_001)),
            Err(CoreError::Conflict {
                key: "conflict.stale"
            })
        );
    }

    #[test]
    fn update_keeps_changed_columns_and_id() {
        let c = Change::update(
            "matter",
            Id::new(),
            json!({ "id": "a", "title": "x", "n": 1, "gone": true }),
            json!({ "id": "a", "title": "y", "n": 1, "added": 2 }),
        );
        assert_eq!(c.action, Action::UPDATE);
        assert_eq!(
            c.before,
            Some(json!({ "id": "a", "title": "x", "gone": true, "added": null }))
        );
        assert_eq!(
            c.after,
            Some(json!({ "id": "a", "title": "y", "gone": null, "added": 2 }))
        );
        // Not objects: left for `record` to refuse.
        let odd = Change::update("matter", Id::new(), json!(1), json!([2]));
        assert_eq!((odd.before, odd.after), (Some(json!(1)), Some(json!([2]))));
    }

    #[test]
    fn constructors_set_action_and_sides() {
        let id = Id::new();
        let row = json!({ "id": "a" });
        let create = Change::create("t", id, row.clone());
        assert_eq!(
            (create.action, &create.before, &create.after),
            (Action::CREATE, &None, &Some(row.clone()))
        );
        let delete = Change::delete("t", id, row.clone());
        assert_eq!(
            (delete.action, &delete.before, &delete.after),
            (Action::DELETE, &Some(row.clone()), &None)
        );
        let hard = Change::hard_delete("t", id);
        assert_eq!((hard.before, hard.after), (None, None));
        let archived = Change::update("t", id, row.clone(), row).with_action(Action::ARCHIVE);
        assert_eq!(archived.action.as_str(), "archive");
        assert_eq!(Action::RESTORE.as_str(), "restore");
        assert_eq!(Action::custom("convert_to").as_str(), "convert_to");
        assert!(create.rich_text.is_empty());
        assert_eq!(create.rich_text(&["body"]).rich_text, ["body"]);
    }

    #[test]
    fn debug_hides_the_sides() {
        let c = Change::create("t", Id::new(), json!({ "name": "Jeanne Dupont" }));
        let shown = format!("{c:?}");
        assert!(
            shown.starts_with("Change { entity: \"t\"") && !shown.contains("Jeanne"),
            "{shown}"
        );
    }

    #[test]
    #[should_panic(expected = "an action is [a-z_]+")]
    fn custom_action_refuses_other_text() {
        let _ = Action::custom("Convert");
    }

    #[test]
    fn names_are_lowercase_and_underscore() {
        for ok in ["a", "matter", "matter_party", "_"] {
            assert!(is_name(ok), "{ok}");
        }
        for bad in ["", "Matter", "matter.party", "a1", "é", "a b"] {
            assert!(!is_name(bad), "{bad}");
        }
    }

    #[test]
    fn side_elides_rich_text_except_for_mcp() {
        let row = json!({ "id": "a", "body_json": { "c": "Jeanne" }, "body_text": "Jeanne", "summary_json": null,
                          "summary_text": null, "payload_json": { "k": 1 } });
        let stems = &["body", "summary"];
        for source in [Source::App, Source::Widget] {
            let text = side(Some(row.clone()), stems, source, "f")
                .unwrap()
                .unwrap();
            let got: Value = serde_json::from_str(&text).unwrap();
            assert_eq!(
                got,
                json!({ "id": "a", "body_json": { "changed": true }, "summary_json": null,
                        "payload_json": { "k": 1 } })
            );
        }
        let full = side(Some(row.clone()), stems, Source::Mcp, "f")
            .unwrap()
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&full).unwrap(), row);
        assert_eq!(side(None, stems, Source::App, "f"), Ok(None));
        assert_eq!(
            side(Some(json!("x")), stems, Source::Mcp, "f"),
            Err(CoreError::Validation {
                field: "f",
                key: "validation.json_object"
            })
        );
    }

    #[test]
    fn closure_errors_round_trip_through_db_error() {
        let mut slot = None;
        assert!(carry(&mut slot, CoreError::Storage).is_busy());
        assert_eq!(slot, None);
        let e = CoreError::NotFound { entity: "t" };
        let db = carry(&mut slot, e);
        assert!(!db.is_busy());
        assert_eq!(finish::<()>(Err(db), slot), Err(e));
        // A database error raised after the closure succeeded is mapped, not replaced.
        assert_eq!(
            finish::<()>(Err(DbError::Busy), Some(e)),
            Err(CoreError::Storage)
        );
        assert_eq!(finish(Ok(1), None), Ok(1));
    }
}
