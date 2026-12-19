//! Optimistic concurrency for updates (FR-43, #52): change a row only if its `updated_at` is still the one the
//! caller read.
//!
//! # Entity integration contract
//!
//! Every update that can race another writer (an editor's autosave against MCP `append_to_note`, two windows on the
//! same record), and every update that touches a rich-text field, follows these rules:
//!
//! 1. **Input.** The update input carries `expected_updated_at: UtcInstant`: the `updated_at` the caller read. There
//!    is no "ignore the version" path in any API.
//! 2. **Service.** Inside [`Repository::write`](crate::Repository::write) (the `BEGIN IMMEDIATE`), the service loads
//!    the row (`before`), calls [`update_if_unmodified`] with a [`Patch`] of the changed columns (rich-text fields
//!    through [`Patch::rich_text`]), loads the row again (`after`) and records the change itself:
//!    `tx.record(Change::update(table, id, before, after).rich_text(STEMS))`. The helper writes no `change_log` row.
//! 3. **Command.** `<entity>_update` returns the record, or at least its new `updated_at`, which the caller sends as
//!    `expected_updated_at` next time.
//! 4. **Errors.** `Conflict { key: "conflict.stale" }` when the row changed since it was read (the UI then rebases a
//!    pure append or reloads: `richtext::rebase`); `NotFound { entity: <table> }` when the row is gone. Neither
//!    carries a value (NFR-02).
//!
//! ```ignore
//! ctx.write(|tx| Box::pin(async move {
//!     let before = load(tx.conn(), id).await?;
//!     let patch = Patch::new().set("title", input.title.clone()).rich_text("body", &input.body);
//!     update_if_unmodified(tx, "note", id, input.expected_updated_at, &patch).await?;
//!     let after = load(tx.conn(), id).await?;
//!     tx.record(Change::update("note", id, before.to_json(), after.to_json()).rich_text(&["body"])).await?;
//!     Ok(after)
//! }))
//! ```
//!
//! The new `updated_at` is [`WriteTx::touch`] of the expected one: strictly after it, even within the same
//! millisecond, so two saves never share a version.

use std::fmt;

use sqlx::{QueryBuilder, Sqlite};

use crate::richtext::RichText;
use crate::{CoreError, Id, UtcInstant, WriteTx};

/// The columns a [`Patch`] may not name: the row's identity and the ones the helper sets itself (`created_*` too).
const RESERVED: [&str; 3] = ["id", "updated_at", "updated_by"];

/// One bound value of a [`Patch`]. `Debug` prints the variant only, never the value (NFR-02).
#[derive(Clone, PartialEq, Eq)]
pub enum PatchValue {
    /// SQL `NULL`.
    Null,
    /// A `TEXT` value.
    Text(String),
    /// An `INTEGER` value.
    Integer(i64),
    /// An instant, stored as its canonical text.
    Instant(UtcInstant),
    /// A boolean, stored as `INTEGER` 0 or 1.
    Bool(bool),
}

impl fmt::Debug for PatchValue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Null => "Null",
            Self::Text(_) => "Text",
            Self::Integer(_) => "Integer",
            Self::Instant(_) => "Instant",
            Self::Bool(_) => "Bool",
        })
    }
}

impl From<String> for PatchValue {
    fn from(v: String) -> Self {
        Self::Text(v)
    }
}

impl From<&str> for PatchValue {
    fn from(v: &str) -> Self {
        Self::Text(v.to_owned())
    }
}

impl From<i64> for PatchValue {
    fn from(v: i64) -> Self {
        Self::Integer(v)
    }
}

impl From<UtcInstant> for PatchValue {
    fn from(v: UtcInstant) -> Self {
        Self::Instant(v)
    }
}

impl From<bool> for PatchValue {
    fn from(v: bool) -> Self {
        Self::Bool(v)
    }
}

impl From<Id> for PatchValue {
    fn from(v: Id) -> Self {
        Self::Text(v.to_string())
    }
}

impl<T: Into<Self>> From<Option<T>> for PatchValue {
    fn from(v: Option<T>) -> Self {
        v.map_or(Self::Null, Into::into)
    }
}

/// The columns an [`update_if_unmodified`] sets, with their values. Names are checked when the patch is applied.
///
/// `Debug` prints the column names only.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct Patch {
    columns: Vec<(String, PatchValue)>,
}

impl fmt::Debug for Patch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_list()
            .entries(self.columns.iter().map(|(c, _)| c))
            .finish()
    }
}

impl Patch {
    /// No column: applied alone, a pure version bump.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets `column` (`[a-z_]+`, not `id`, `updated_at`, `updated_by` or `created_*`, once per patch) to `value`.
    #[must_use]
    pub fn set(mut self, column: &'static str, value: impl Into<PatchValue>) -> Self {
        self.columns.push((column.to_owned(), value.into()));
        self
    }

    /// Sets the two columns of the rich-text field `stem`, `<stem>_json` and `<stem>_text`, from
    /// [`RichText::to_columns`]: both `NULL` for an empty document.
    #[must_use]
    pub fn rich_text(mut self, stem: &'static str, value: &RichText) -> Self {
        let columns = value.to_columns();
        self.columns
            .push((format!("{stem}_json"), columns.json.into()));
        self.columns
            .push((format!("{stem}_text"), columns.text.into()));
        self
    }

    /// The column names, in order.
    pub fn columns(&self) -> impl Iterator<Item = &str> {
        self.columns.iter().map(|(c, _)| c.as_str())
    }

    /// Whether the patch sets no column.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.columns.is_empty()
    }

    /// `Validation { field: "versioned.column", .. }`: `validation.name` for a name that is not `[a-z_]+`,
    /// `validation.reserved` for a helper column or one named twice.
    fn check(&self) -> Result<(), CoreError> {
        for (i, (column, _)) in self.columns.iter().enumerate() {
            check_name(column, "versioned.column")?;
            if RESERVED.contains(&column.as_str())
                || column.starts_with("created_")
                || self.columns[..i].iter().any(|(c, _)| c == column)
            {
                return Err(CoreError::Validation {
                    field: "versioned.column",
                    key: "validation.reserved",
                });
            }
        }
        Ok(())
    }
}

/// `UPDATE <table> SET <patch>, updated_at = ?, updated_by = ? WHERE id = ? AND updated_at = ?`, in the caller's
/// write transaction. Returns the new `updated_at`: `tx.touch(expected_updated_at)`. See the [module
/// docs](self) for the contract; the caller records the `Change`.
///
/// # Errors
///
/// - `Validation { field: "versioned.table" | "versioned.column", .. }` for a name that is not `[a-z_]+`, or a
///   column the helper sets itself or named twice (`validation.reserved`); nothing is run.
/// - `NotFound { entity: table }` when no row has this `id`.
/// - `Conflict { key: "conflict.stale" }` when the row's `updated_at` is not `expected_updated_at`; the row is left
///   untouched.
/// - A database error (a constraint, a busy database).
pub async fn update_if_unmodified(
    tx: &mut WriteTx<'_>,
    table: &'static str,
    id: Id,
    expected_updated_at: UtcInstant,
    patch: &Patch,
) -> Result<UtcInstant, CoreError> {
    check_name(table, "versioned.table")?;
    patch.check()?;
    let updated_at = tx.touch(expected_updated_at);
    let user = tx.actor().user_id;

    let mut query = QueryBuilder::<Sqlite>::new("UPDATE ");
    query.push(table).push(" SET ");
    for (column, value) in &patch.columns {
        query.push(column.as_str()).push(" = ");
        match value {
            PatchValue::Null => query.push_bind(None::<String>),
            PatchValue::Text(v) => query.push_bind(v.as_str()),
            PatchValue::Integer(v) => query.push_bind(*v),
            PatchValue::Instant(v) => query.push_bind(*v),
            PatchValue::Bool(v) => query.push_bind(*v),
        };
        query.push(", ");
    }
    query
        .push("updated_at = ")
        .push_bind(updated_at)
        .push(", updated_by = ")
        .push_bind(user)
        .push(" WHERE id = ")
        .push_bind(id)
        .push(" AND updated_at = ")
        .push_bind(expected_updated_at);
    let done = query.build().execute(tx.conn()).await?;
    if done.rows_affected() > 0 {
        return Ok(updated_at);
    }

    let mut exists = QueryBuilder::<Sqlite>::new("SELECT 1 FROM ");
    exists.push(table).push(" WHERE id = ").push_bind(id);
    if exists.build().fetch_optional(tx.conn()).await?.is_some() {
        Err(CoreError::Conflict {
            key: "conflict.stale",
        })
    } else {
        Err(CoreError::NotFound { entity: table })
    }
}

/// `Validation { field, key: "validation.name" }` unless `name` is `[a-z_]+`: names are spliced into the SQL.
fn check_name(name: &str, field: &'static str) -> Result<(), CoreError> {
    if !name.is_empty() && name.bytes().all(|b| matches!(b, b'a'..=b'z' | b'_')) {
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
    use super::*;

    fn invalid(field: &'static str, key: &'static str) -> Result<(), CoreError> {
        Err(CoreError::Validation { field, key })
    }

    #[test]
    fn names_are_checked() {
        assert_eq!(check_name("matter_party", "f"), Ok(()));
        for bad in ["", "Matter", "a1", "a;b", "a b", "é", "x--"] {
            assert_eq!(
                check_name(bad, "f"),
                invalid("f", "validation.name"),
                "{bad}"
            );
        }
    }

    #[test]
    fn patch_refuses_bad_reserved_and_repeated_columns() {
        assert_eq!(Patch::new().check(), Ok(()));
        assert_eq!(
            Patch::new().set("title", "x").set("n", 1_i64).check(),
            Ok(())
        );
        assert_eq!(
            Patch::new().set("title; DROP", "x").check(),
            invalid("versioned.column", "validation.name")
        );
        for reserved in RESERVED.into_iter().chain(["created_at", "created_by"]) {
            assert_eq!(
                Patch::new().set(reserved, "x").check(),
                invalid("versioned.column", "validation.reserved"),
                "{reserved}"
            );
        }
        assert_eq!(
            Patch::new()
                .rich_text("note", &RichText::empty())
                .set("note_text", "x")
                .check(),
            invalid("versioned.column", "validation.reserved")
        );
    }

    #[test]
    fn values_convert() {
        let at = UtcInstant::from_millisecond_unchecked(0);
        let id = Id::new();
        assert_eq!(PatchValue::from("a"), PatchValue::Text("a".into()));
        assert_eq!(
            PatchValue::from(String::from("a")),
            PatchValue::Text("a".into())
        );
        assert_eq!(PatchValue::from(3_i64), PatchValue::Integer(3));
        assert_eq!(PatchValue::from(true), PatchValue::Bool(true));
        assert_eq!(PatchValue::from(at), PatchValue::Instant(at));
        assert_eq!(PatchValue::from(id), PatchValue::Text(id.to_string()));
        assert_eq!(PatchValue::from(None::<i64>), PatchValue::Null);
        assert_eq!(PatchValue::from(Some(2_i64)), PatchValue::Integer(2));
    }

    #[test]
    fn debug_hides_values() {
        let patch = Patch::new()
            .set("name", "Jeanne Dupont")
            .set("n", 7_i64)
            .set("gone", None::<String>)
            .set("at", UtcInstant::from_millisecond_unchecked(0))
            .set("flag", false);
        let shown = format!("{patch:?}");
        assert_eq!(shown, r#"["name", "n", "gone", "at", "flag"]"#);
        let values: Vec<String> = patch
            .columns
            .iter()
            .map(|(_, v)| format!("{v:?}"))
            .collect();
        assert_eq!(values, ["Text", "Integer", "Null", "Instant", "Bool"]);
        assert_eq!(
            patch.columns().collect::<Vec<_>>(),
            ["name", "n", "gone", "at", "flag"]
        );
        assert!(!patch.is_empty() && Patch::new().is_empty());
    }
}
