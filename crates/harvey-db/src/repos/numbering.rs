//! SQL of the `numbering_scheme` and `numbering_counter` tables (#69). The rules live in `harvey_core::numbering`;
//! these functions only read and write rows, inside the caller's transaction.
//!
//! Targets, resets and scopes are passed and returned as their stored text: the typed enums live in `harvey-core`.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, Row, SqliteConnection};

use super::check_identifier;
use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::UtcInstant;

const COLUMNS: &str =
    "id, target, pattern, reset, scope, active, created_at, updated_at, created_by, updated_by";

/// The join of every counter with its scheme.
const COUNTERS: &str =
    "numbering_counter AS c INNER JOIN numbering_scheme AS s ON s.id = c.scheme_id";

/// One `numbering_scheme` row. `Debug` shows the id and the target only: the pattern is user content.
#[derive(Clone, PartialEq, Eq)]
pub struct SchemeRow {
    pub id: Id,
    pub target: String,
    pub pattern: String,
    pub reset: String,
    pub scope: String,
    pub active: bool,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

redacted_debug!(SchemeRow { id, target });

impl SchemeRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            target: row.try_get("target")?,
            pattern: row.try_get("pattern")?,
            reset: row.try_get("reset")?,
            scope: row.try_get("scope")?,
            active: row.try_get::<i64, _>("active")? != 0,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// The schemes that share their counters: one target, reset and scope.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Family<'a> {
    pub target: &'a str,
    pub reset: &'a str,
    pub scope: &'a str,
}

/// The highest counter of one family, period and scope key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CounterRow {
    pub target: String,
    pub reset: String,
    pub scope: String,
    pub period_key: String,
    pub scope_key: String,
    pub next_value: i64,
}

/// The active scheme of `target`, if it has one.
///
/// # Errors
///
/// A database error.
pub async fn active_scheme(
    conn: &mut SqliteConnection,
    target: &str,
) -> Result<Option<SchemeRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM numbering_scheme WHERE target = ? AND active = 1");
    sqlx::query(AssertSqlSafe(sql))
        .bind(target)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(SchemeRow::from_row)
        .transpose()
}

/// Every scheme, by id.
///
/// # Errors
///
/// A database error.
pub async fn schemes(conn: &mut SqliteConnection) -> Result<Vec<SchemeRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM numbering_scheme ORDER BY id");
    sqlx::query(AssertSqlSafe(sql))
        .fetch_all(conn)
        .await?
        .iter()
        .map(SchemeRow::from_row)
        .collect()
}

/// Inserts `row` as is.
///
/// # Errors
///
/// A database error, including the table's constraints.
pub async fn insert_scheme(conn: &mut SqliteConnection, row: &SchemeRow) -> Result<(), DbError> {
    insert(conn, "INSERT", row).await
}

/// Inserts `row` unless a constraint refuses it (its id is there already, above all, or one of its users is unknown).
/// For a restore, which carries rows over from a database it cannot trust.
///
/// # Errors
///
/// A database error.
pub async fn insert_scheme_if_absent(
    conn: &mut SqliteConnection,
    row: &SchemeRow,
) -> Result<(), DbError> {
    // `OR IGNORE` does not cover foreign keys.
    match insert(conn, "INSERT OR IGNORE", row).await {
        Err(error) if error.is_foreign_key() => Ok(()),
        other => other,
    }
}

async fn insert(conn: &mut SqliteConnection, verb: &str, row: &SchemeRow) -> Result<(), DbError> {
    let sql =
        format!("{verb} INTO numbering_scheme ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(&row.target)
        .bind(&row.pattern)
        .bind(&row.reset)
        .bind(&row.scope)
        .bind(i64::from(row.active))
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Makes scheme `row.id` inactive, with the `updated_at` and `updated_by` of `row`.
///
/// # Errors
///
/// A database error.
pub async fn deactivate_scheme(
    conn: &mut SqliteConnection,
    row: &SchemeRow,
) -> Result<(), DbError> {
    sqlx::query(
        "UPDATE numbering_scheme SET active = 0, updated_at = ?, updated_by = ? WHERE id = ?",
    )
    .bind(row.updated_at)
    .bind(row.updated_by)
    .bind(row.id)
    .execute(conn)
    .await?;
    Ok(())
}

/// The scheme of `family` that takes a write: the active one, else the newest.
///
/// # Errors
///
/// A database error.
pub async fn family_scheme(
    conn: &mut SqliteConnection,
    family: Family<'_>,
) -> Result<Option<Id>, DbError> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM numbering_scheme WHERE target = ? AND reset = ? AND scope = ? \
         ORDER BY active DESC, id DESC LIMIT 1",
    )
    .bind(family.target)
    .bind(family.reset)
    .bind(family.scope)
    .fetch_optional(conn)
    .await?)
}

/// The highest `next_value` of the rows of `family` for this period and scope key, active schemes or not.
///
/// # Errors
///
/// A database error.
pub async fn highest_next_value(
    conn: &mut SqliteConnection,
    family: Family<'_>,
    period_key: &str,
    scope_key: &str,
) -> Result<Option<i64>, DbError> {
    let sql = format!(
        "SELECT max(c.next_value) FROM {COUNTERS} \
         WHERE s.target = ? AND s.reset = ? AND s.scope = ? AND c.period_key = ? AND c.scope_key = ?"
    );
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(family.target)
        .bind(family.reset)
        .bind(family.scope)
        .bind(period_key)
        .bind(scope_key)
        .fetch_one(conn)
        .await?)
}

/// [`highest_next_value`] of every family, period and scope key that has a counter.
///
/// # Errors
///
/// A database error.
pub async fn highest_counters(conn: &mut SqliteConnection) -> Result<Vec<CounterRow>, DbError> {
    let sql = format!(
        "SELECT s.target, s.reset, s.scope, c.period_key, c.scope_key, max(c.next_value) AS next_value \
         FROM {COUNTERS} GROUP BY s.target, s.reset, s.scope, c.period_key, c.scope_key \
         ORDER BY s.target, s.reset, s.scope, c.period_key, c.scope_key"
    );
    sqlx::query(AssertSqlSafe(sql))
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| {
            Ok(CounterRow {
                target: row.try_get("target")?,
                reset: row.try_get("reset")?,
                scope: row.try_get("scope")?,
                period_key: row.try_get("period_key")?,
                scope_key: row.try_get("scope_key")?,
                next_value: row.try_get("next_value")?,
            })
        })
        .collect()
}

/// Whether a scheme of `target`, active or not, has a counter.
///
/// # Errors
///
/// A database error.
pub async fn has_counter(conn: &mut SqliteConnection, target: &str) -> Result<bool, DbError> {
    let sql = format!("SELECT EXISTS (SELECT 1 FROM {COUNTERS} WHERE s.target = ?)");
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(target)
        .fetch_one(conn)
        .await?)
}

/// Sets the counter of `scheme_id` for this period and scope key, inserting its row if there is none.
///
/// # Errors
///
/// A database error, including the table's constraints.
pub async fn upsert_counter(
    conn: &mut SqliteConnection,
    scheme_id: Id,
    period_key: &str,
    scope_key: &str,
    next_value: i64,
    at: UtcInstant,
    by: UserId,
) -> Result<(), DbError> {
    sqlx::query(
        "INSERT INTO numbering_counter \
         (scheme_id, period_key, scope_key, next_value, created_at, updated_at, created_by, updated_by) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) \
         ON CONFLICT (scheme_id, period_key, scope_key) DO UPDATE SET \
         next_value = excluded.next_value, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
    )
    .bind(scheme_id)
    .bind(period_key)
    .bind(scope_key)
    .bind(next_value)
    .bind(at)
    .bind(at)
    .bind(by)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

/// Whether some row of the `(table, column)` pairs holds `reference`. The names come from a registry (code, never
/// input); anything that is not `[a-z_][a-z0-9_]*` is refused.
///
/// # Errors
///
/// `DbError::Other("db.identifier_invalid")` for a bad name; a database error.
pub async fn is_taken(
    conn: &mut SqliteConnection,
    columns: &[(&str, &str)],
    reference: &str,
) -> Result<bool, DbError> {
    for &(table, column) in columns {
        check_identifier(table)?;
        check_identifier(column)?;
        let sql = format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE {column} = ?)");
        if sqlx::query_scalar(AssertSqlSafe(sql))
            .bind(reference)
            .fetch_one(&mut *conn)
            .await?
        {
            return Ok(true);
        }
    }
    Ok(false)
}
