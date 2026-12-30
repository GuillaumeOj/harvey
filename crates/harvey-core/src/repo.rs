//! The mutation pipeline: one write transaction holds the data change and its `change_log` rows.
//!
//! A service runs its SQL inside [`Repository::write`] (through `Ctx::write`). The closure gets a [`WriteTx`]: the
//! connection, the transaction's instant ([`WriteTx::now`]), the actor, and [`WriteTx::record`], which writes one
//! `change_log` row in the same transaction. A closure that returns `Ok` without recording anything is a bug: it
//! panics in debug builds and tests, and is logged in release.

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};

use harvey_db::TxFuture;
use serde_json::{Map, Value};
use sqlx::SqliteConnection;

use crate::{Actor, Clock, CoreError, Db, Entity, EntityId, Id, Source, UtcInstant};

/// The guard's message: debug builds panic with it, release builds log it.
const NO_RECORD: &str = "a write transaction returned Ok without recording a change";

/// Read and write transactions with `CoreError` closures. Implemented for [`Db`] over `harvey_db::{read, write}`.
///
/// A closure returns `Box::pin(async move { … })`: see [`TxFuture`].
pub trait Repository: Send + Sync {
    /// Runs `f` in a read transaction on the reader pool.
    ///
    /// **`f` is pure database work and may run more than once**: a [`CoreError::Storage`] (a busy database) re-runs
    /// it after the next backoff step.
    ///
    /// # Errors
    ///
    /// The error of `f`, unchanged, or the mapped database error.
    fn read<'env, T, F>(&self, f: F) -> impl Future<Output = Result<T, CoreError>> + Send
    where
        F: for<'c> FnMut(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, CoreError>>
            + Send,
        T: Send;

    /// Runs `f` in a `BEGIN IMMEDIATE` transaction, as `actor`, at `clock`'s instant, and commits.
    ///
    /// **`f` is pure database work: no external I/O, no user interaction. It may run more than once**: on a busy
    /// database at `BEGIN`, at `COMMIT`, or inside `f` (a [`CoreError::Storage`] it returns), everything is rolled
    /// back and `f` re-runs with a fresh [`WriteTx`] after the next backoff step. Any other error rolls back and is
    /// returned unchanged.
    ///
    /// Each attempt first reads the maintenance state inside its transaction, and `f` runs only when it is idle. So a
    /// caller that checked for maintenance before a migration or a restore started cannot commit during it.
    ///
    /// # Errors
    ///
    /// [`CoreError::Maintenance`] while a migration or a restore holds the database, or after one crashed until the
    /// app recovers; the error of `f`, unchanged; [`CoreError::Storage`] once the retries are spent; or the
    /// mapped database error.
    ///
    /// # Panics
    ///
    /// In debug builds, when `f` returns `Ok` without calling [`WriteTx::record`].
    fn write<'env, T, F>(
        &self,
        actor: Actor,
        clock: &dyn Clock,
        f: F,
    ) -> impl Future<Output = Result<T, CoreError>> + Send
    where
        F: for<'t> FnMut(&'t mut WriteTx<'t>) -> TxFuture<'env, 't, Result<T, CoreError>> + Send,
        T: Send;
}

impl Repository for Db {
    async fn read<'env, T, F>(&self, f: F) -> Result<T, CoreError>
    where
        F: for<'c> FnMut(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, CoreError>>
            + Send,
        T: Send,
    {
        harvey_db::read(self, f).await
    }

    async fn write<'env, T, F>(&self, actor: Actor, clock: &dyn Clock, f: F) -> Result<T, CoreError>
    where
        F: for<'t> FnMut(&'t mut WriteTx<'t>) -> TxFuture<'env, 't, Result<T, CoreError>> + Send,
        T: Send,
    {
        // Each attempt's future must call `f` after the closure that made it has returned, so it borrows `f` from
        // a lock rather than from the closure. Attempts run one after another: the lock is never contended.
        let f = &tokio::sync::Mutex::new(f);
        harvey_db::write(self, |conn| {
            Box::pin(async move {
                harvey_db::maintenance::ensure_idle(&mut *conn).await?;
                // Outside the `WriteTx`: `f` borrows the `WriteTx` for its whole life (one higher-ranked lifetime
                // is what lets `f` capture references), so the guard reads the flag here.
                let recorded = AtomicBool::new(false);
                let mut tx = WriteTx {
                    conn,
                    now: clock.now(),
                    actor,
                    recorded: &recorded,
                };
                let value = (f.lock().await)(&mut tx).await?;
                let recorded = recorded.into_inner();
                debug_assert!(recorded, "{NO_RECORD}");
                if !recorded {
                    tracing::error!("{NO_RECORD}");
                }
                Ok(value)
            })
        })
        .await
    }
}

/// One attempt of a write transaction. Built by [`Repository::write`]; a retry gets a new one.
#[derive(Debug)]
pub struct WriteTx<'t> {
    conn: &'t mut SqliteConnection,
    now: UtcInstant,
    actor: Actor,
    recorded: &'t AtomicBool,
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
    /// `Validation` with field `change_log.entity` when the entity is not `[a-z_]+` (an [`Action`] is checked when
    /// it is built), or
    /// `change_log.before_json` / `change_log.after_json` when a side is not a JSON object; a database error.
    pub async fn record(&mut self, change: Change) -> Result<(), CoreError> {
        check_name(change.entity, false, "change_log.entity")?;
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
        .bind(change.entity_id.0)
        .bind(change.action.as_str())
        .bind(source.as_str())
        .bind(self.actor.user_id)
        .bind(self.now)
        .bind(before)
        .bind(after)
        .execute(&mut *self.conn)
        .await?;
        self.recorded.store(true, Ordering::Relaxed);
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
    entity_id: impl Into<EntityKey>,
) -> Result<u64, CoreError> {
    check_name(entity, false, "change_log.entity")?;
    let done = sqlx::query(
        "UPDATE change_log SET before_json = NULL, after_json = NULL \
         WHERE entity = ? AND entity_id = ? AND (before_json IS NOT NULL OR after_json IS NOT NULL)",
    )
    .bind(entity)
    .bind(entity_id.into().0)
    .execute(tx.conn())
    .await?;
    Ok(done.rows_affected())
}

/// The `change_log.entity_id` of a change: a row's [`Id`] or [`EntityId`], or a text key such as a setting's name.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct EntityKey(String);

impl EntityKey {
    /// A text key, `[a-z0-9_.]+`: for example `"invoice.default_rate"`.
    ///
    /// # Errors
    ///
    /// `Validation { field: "change_log.entity_id", key: "validation.name" }` for any other text.
    pub fn text(key: &str) -> Result<Self, CoreError> {
        check_name(key, true, "change_log.entity_id").map(|()| Self(key.to_owned()))
    }

    /// The stored text.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl From<Id> for EntityKey {
    fn from(id: Id) -> Self {
        Self(id.to_string())
    }
}

impl<T: Entity> From<EntityId<T>> for EntityKey {
    fn from(id: EntityId<T>) -> Self {
        id.id().into()
    }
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
        assert!(is_name(name, false), "an action is [a-z_]+");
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
    /// The row's id, or a text key.
    pub entity_id: EntityKey,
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
    pub fn create(entity: &'static str, entity_id: impl Into<EntityKey>, after: Value) -> Self {
        Self::new(entity, entity_id.into(), Action::CREATE, None, Some(after))
    }

    /// A change: only the columns that differ, plus `id`, on both sides. `before` and `after` are the whole rows.
    #[must_use]
    pub fn update(
        entity: &'static str,
        entity_id: impl Into<EntityKey>,
        before: Value,
        after: Value,
    ) -> Self {
        let (before, after) = diff(before, after);
        Self::new(
            entity,
            entity_id.into(),
            Action::UPDATE,
            Some(before),
            Some(after),
        )
    }

    /// A deletion that keeps its history: `before` = every column, `after = null`.
    #[must_use]
    pub fn delete(entity: &'static str, entity_id: impl Into<EntityKey>, before: Value) -> Self {
        Self::new(entity, entity_id.into(), Action::DELETE, Some(before), None)
    }

    /// A hard delete (FR-08), recorded after [`redact_change_log`]: no data on either side.
    #[must_use]
    pub fn hard_delete(entity: &'static str, entity_id: impl Into<EntityKey>) -> Self {
        Self::new(entity, entity_id.into(), Action::DELETE, None, None)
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

    fn new(
        entity: &'static str,
        entity_id: EntityKey,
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
    let (old, mut new) = match (before, after) {
        (Value::Object(old), Value::Object(new)) => (old, new),
        pair => return pair,
    };
    let (mut b, mut a) = (Map::new(), Map::new());
    for (key, ov) in old {
        let nv = new.remove(&key).unwrap_or(Value::Null);
        if key == "id" || ov != nv {
            a.insert(key.clone(), nv);
            b.insert(key, ov);
        }
    }
    // Columns only in `after` were added: `null` before.
    for (key, nv) in new {
        b.insert(key.clone(), Value::Null);
        a.insert(key, nv);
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
            if let Some(doc) = map.get_mut(&format!("{stem}_json"))
                && !doc.is_null()
            {
                *doc = serde_json::json!({ "changed": true });
            }
            map.remove(&format!("{stem}_text"));
        }
    }
    Ok(Some(Value::Object(map).to_string()))
}

/// `[a-z_]+`; with `key`, `[a-z0-9_.]+` (a text [`EntityKey`]).
const fn is_name(name: &str, key: bool) -> bool {
    let bytes = name.as_bytes();
    if bytes.is_empty() {
        return false;
    }
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if !(matches!(b, b'a'..=b'z' | b'_') || (key && matches!(b, b'0'..=b'9' | b'.'))) {
            return false;
        }
        i += 1;
    }
    true
}

pub(crate) fn check_name(name: &str, key: bool, field: &'static str) -> Result<(), CoreError> {
    if is_name(name, key) {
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
            assert!(is_name(ok, false), "{ok}");
        }
        for bad in ["", "Matter", "matter.party", "a1", "é", "a b"] {
            assert!(!is_name(bad, false), "{bad}");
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
    fn entity_keys() {
        let id = Id::new();
        assert_eq!(EntityKey::from(id).as_str(), id.to_string());
        let user = crate::UserId::from_id(id);
        assert_eq!(EntityKey::from(user), EntityKey::from(id));
        for ok in ["invoice.default_rate", "a", "x9_y.z"] {
            assert_eq!(EntityKey::text(ok).unwrap().as_str(), ok);
        }
        for bad in ["", "Rate", "a-b", "a b", "é", "Jeanne Dupont"] {
            assert_eq!(
                EntityKey::text(bad),
                Err(CoreError::Validation {
                    field: "change_log.entity_id",
                    key: "validation.name"
                }),
                "{bad}"
            );
        }
    }
}
