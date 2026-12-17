//! SQL of the `ref_value` table (#39). The rules live in `harvey_core::reference::ReferenceService`; these functions
//! only read and write rows, inside the caller's transaction.
//!
//! Lists, colours and semantics are passed and returned as their stored text: the typed enums live in `harvey-core`.

use std::collections::HashSet;
use std::fmt;

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, Row, SqliteConnection};

use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::UtcInstant;

const COLUMNS: &str = "id, list, label, code, color, position, semantic, is_default, active, created_at, \
                       updated_at, created_by, updated_by";

/// One `ref_value` row. `Debug` shows the id and the list only: labels are user content.
#[derive(Clone, PartialEq, Eq)]
pub struct RefValueRow {
    pub id: Id,
    pub list: String,
    pub label: String,
    pub code: Option<String>,
    pub color: String,
    pub position: i64,
    pub semantic: Option<String>,
    pub is_default: bool,
    pub active: bool,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

impl fmt::Debug for RefValueRow {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RefValueRow")
            .field("id", &self.id)
            .field("list", &self.list)
            .finish_non_exhaustive()
    }
}

impl RefValueRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            list: row.try_get("list")?,
            label: row.try_get("label")?,
            code: row.try_get("code")?,
            color: row.try_get("color")?,
            position: row.try_get("position")?,
            semantic: row.try_get("semantic")?,
            is_default: row.try_get::<i64, _>("is_default")? != 0,
            active: row.try_get::<i64, _>("active")? != 0,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// The values of `list`, by position (then id, so the order is total even before a reorder).
///
/// # Errors
///
/// A database error.
pub async fn list(conn: &mut SqliteConnection, list: &str) -> Result<Vec<RefValueRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM ref_value WHERE list = ? ORDER BY position, id");
    sqlx::query(AssertSqlSafe(sql))
        .bind(list)
        .fetch_all(conn)
        .await?
        .iter()
        .map(RefValueRow::from_row)
        .collect()
}

/// The row `id`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection, id: Id) -> Result<Option<RefValueRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM ref_value WHERE id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(RefValueRow::from_row)
        .transpose()
}

/// The id of `list`'s default value, if it has one.
///
/// # Errors
///
/// A database error.
pub async fn default_of(conn: &mut SqliteConnection, list: &str) -> Result<Option<Id>, DbError> {
    Ok(
        sqlx::query_scalar("SELECT id FROM ref_value WHERE list = ? AND is_default = 1")
            .bind(list)
            .fetch_optional(conn)
            .await?,
    )
}

/// The ids of the values of `list` that carry `semantic`, by position; inactive ones included.
///
/// # Errors
///
/// A database error.
pub async fn ids_with_semantic(
    conn: &mut SqliteConnection,
    list: &str,
    semantic: &str,
) -> Result<Vec<Id>, DbError> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM ref_value WHERE list = ? AND semantic = ? ORDER BY position, id",
    )
    .bind(list)
    .bind(semantic)
    .fetch_all(conn)
    .await?)
}

/// How many rows `list` has.
///
/// # Errors
///
/// A database error.
pub async fn count(conn: &mut SqliteConnection, list: &str) -> Result<i64, DbError> {
    Ok(
        sqlx::query_scalar("SELECT count(*) FROM ref_value WHERE list = ?")
            .bind(list)
            .fetch_one(conn)
            .await?,
    )
}

/// The lists that have at least one row.
///
/// # Errors
///
/// A database error.
pub async fn lists_with_rows(conn: &mut SqliteConnection) -> Result<HashSet<String>, DbError> {
    let lists: Vec<String> = sqlx::query_scalar("SELECT DISTINCT list FROM ref_value")
        .fetch_all(conn)
        .await?;
    Ok(lists.into_iter().collect())
}

/// Inserts `row` as is (the caller sets every column).
///
/// # Errors
///
/// A database error, including the table's constraints (`ck_ref_value_*`, `ux_ref_value_*`).
pub async fn insert(conn: &mut SqliteConnection, row: &RefValueRow) -> Result<(), DbError> {
    let sql =
        format!("INSERT INTO ref_value ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(&row.list)
        .bind(&row.label)
        .bind(&row.code)
        .bind(&row.color)
        .bind(row.position)
        .bind(&row.semantic)
        .bind(i64::from(row.is_default))
        .bind(i64::from(row.active))
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Writes the mutable columns of `row` (`label`, `code`, `color`, `position`, `is_default`, `active`, `updated_at`,
/// `updated_by`) to the row with its id. `list`, `semantic` and the `created_*` columns never change.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when no row has that id; a database error, including the table's constraints.
pub async fn update(conn: &mut SqliteConnection, row: &RefValueRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE ref_value SET label = ?, code = ?, color = ?, position = ?, is_default = ?, active = ?, \
         updated_at = ?, updated_by = ? WHERE id = ?",
    )
    .bind(&row.label)
    .bind(&row.code)
    .bind(&row.color)
    .bind(row.position)
    .bind(i64::from(row.is_default))
    .bind(i64::from(row.active))
    .bind(row.updated_at)
    .bind(row.updated_by)
    .bind(row.id)
    .execute(conn)
    .await?;
    if done.rows_affected() == 0 {
        return Err(DbError::RowNotFound);
    }
    Ok(())
}

/// Deletes the row `id`. Returns whether a row went.
///
/// # Errors
///
/// A database error, including a referencing column's `ON DELETE RESTRICT` (`SQLITE_CONSTRAINT_FOREIGNKEY`).
pub async fn delete(conn: &mut SqliteConnection, id: Id) -> Result<bool, DbError> {
    let done = sqlx::query("DELETE FROM ref_value WHERE id = ?")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() > 0)
}

/// The ids, among the non-null values of the `(table, column)` pairs, that some row references.
///
/// The names come from the usage registry (code, never input); anything that is not `[a-z_][a-z0-9_]*` is refused.
///
/// # Errors
///
/// `DbError::Other("db.identifier_invalid")` for a bad name; a database error.
pub async fn referenced_ids(
    conn: &mut SqliteConnection,
    columns: &[(&str, &str)],
) -> Result<HashSet<Id>, DbError> {
    let Some(sql) = union_sql(columns)? else {
        return Ok(HashSet::new());
    };
    let ids: Vec<Id> = sqlx::query_scalar(AssertSqlSafe(sql))
        .fetch_all(conn)
        .await?;
    Ok(ids.into_iter().collect())
}

/// Whether some row of the `(table, column)` pairs references `id`. Same names rule as [`referenced_ids`].
///
/// # Errors
///
/// `DbError::Other("db.identifier_invalid")` for a bad name; a database error.
pub async fn is_referenced(
    conn: &mut SqliteConnection,
    id: Id,
    columns: &[(&str, &str)],
) -> Result<bool, DbError> {
    let Some(sql) = union_sql(columns)? else {
        return Ok(false);
    };
    Ok(
        sqlx::query_scalar(AssertSqlSafe(format!("SELECT ? IN ({sql})")))
            .bind(id)
            .fetch_one(conn)
            .await?,
    )
}

fn union_sql(columns: &[(&str, &str)]) -> Result<Option<String>, DbError> {
    let mut parts = Vec::with_capacity(columns.len());
    for &(table, column) in columns {
        check_identifier(table)?;
        check_identifier(column)?;
        parts.push(format!(
            "SELECT {column} FROM {table} WHERE {column} IS NOT NULL"
        ));
    }
    Ok((!parts.is_empty()).then(|| parts.join(" UNION ")))
}

fn check_identifier(name: &str) -> Result<(), DbError> {
    let mut bytes = name.bytes();
    let valid = bytes
        .next()
        .is_some_and(|b| b.is_ascii_lowercase() || b == b'_')
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if valid {
        Ok(())
    } else {
        Err(DbError::Other("db.identifier_invalid"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifiers_are_checked() {
        for ok in ["a", "ref_holder", "_x", "col_2"] {
            assert_eq!(check_identifier(ok), Ok(()), "{ok}");
        }
        for bad in ["", "2a", "A", "a-b", "a b", "a;drop", "a.b"] {
            assert_eq!(
                check_identifier(bad),
                Err(DbError::Other("db.identifier_invalid")),
                "{bad}"
            );
        }
        assert_eq!(union_sql(&[]), Ok(None));
        assert_eq!(
            union_sql(&[("t", "c"), ("u", "d")]).unwrap().unwrap(),
            "SELECT c FROM t WHERE c IS NOT NULL UNION SELECT d FROM u WHERE d IS NOT NULL"
        );
        assert!(union_sql(&[("t", "c; DROP")]).is_err());
    }
}
