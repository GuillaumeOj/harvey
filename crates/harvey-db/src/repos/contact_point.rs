//! SQL of the `contact_point` table (#54). The rules live in `harvey_core::contacts`; these functions only read and
//! write rows, inside the caller's transaction.
//!
//! Every function is scoped to an [`Owner`], so a point of another person or company is never read or written.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, Row, SqliteConnection};

use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::UtcInstant;

const COLUMNS: &str = "id, person_id, company_id, kind, label, value, value_key, address_line1, address_line2, \
                       postal_code, city, country, is_primary, position, created_at, updated_at, created_by, \
                       updated_by";

/// Who a contact point belongs to; also a side of the links of `person_company`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    Person(Id),
    Company(Id),
}

impl Owner {
    /// The foreign-key column and the owner's id.
    pub(super) const fn column(self) -> (&'static str, Id) {
        match self {
            Self::Person(id) => ("person_id", id),
            Self::Company(id) => ("company_id", id),
        }
    }
}

/// One `contact_point` row. `Debug` shows the ids only.
#[derive(Clone, PartialEq, Eq)]
pub struct ContactPointRow {
    pub id: Id,
    pub owner: Owner,
    pub kind: String,
    pub label: Option<String>,
    pub value: Option<String>,
    /// Normalised email or phone, computed by the caller; `None` on the other kinds.
    pub value_key: Option<String>,
    pub address_line1: Option<String>,
    pub address_line2: Option<String>,
    pub postal_code: Option<String>,
    pub city: Option<String>,
    pub country: Option<String>,
    pub is_primary: bool,
    pub position: i64,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

redacted_debug!(ContactPointRow { id, owner });

impl ContactPointRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        // `ck_contact_point_owner` guarantees exactly one of the two.
        let owner = match row.try_get::<Option<Id>, _>("person_id")? {
            Some(id) => Owner::Person(id),
            None => Owner::Company(row.try_get("company_id")?),
        };
        Ok(Self {
            id: row.try_get("id")?,
            owner,
            kind: row.try_get("kind")?,
            label: row.try_get("label")?,
            value: row.try_get("value")?,
            value_key: row.try_get("value_key")?,
            address_line1: row.try_get("address_line1")?,
            address_line2: row.try_get("address_line2")?,
            postal_code: row.try_get("postal_code")?,
            city: row.try_get("city")?,
            country: row.try_get("country")?,
            is_primary: row.try_get::<i64, _>("is_primary")? != 0,
            position: row.try_get("position")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// The points of `owner`, by position (then id).
///
/// # Errors
///
/// A database error.
pub async fn list(
    conn: &mut SqliteConnection,
    owner: Owner,
) -> Result<Vec<ContactPointRow>, DbError> {
    let (column, owner_id) = owner.column();
    let sql =
        format!("SELECT {COLUMNS} FROM contact_point WHERE {column} = ? ORDER BY position, id");
    sqlx::query(AssertSqlSafe(sql))
        .bind(owner_id)
        .fetch_all(conn)
        .await?
        .iter()
        .map(ContactPointRow::from_row)
        .collect()
}

/// The point `id` of `owner`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(
    conn: &mut SqliteConnection,
    owner: Owner,
    id: Id,
) -> Result<Option<ContactPointRow>, DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!("SELECT {COLUMNS} FROM contact_point WHERE id = ? AND {column} = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .bind(owner_id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(ContactPointRow::from_row)
        .transpose()
}

/// Inserts `row` as is (the caller sets every column).
///
/// # Errors
///
/// A database error, including the table's constraints (`ck_contact_point_*`, `ux_contact_point_*`).
pub async fn insert(conn: &mut SqliteConnection, row: &ContactPointRow) -> Result<(), DbError> {
    let (person_id, company_id) = match row.owner {
        Owner::Person(id) => (Some(id), None),
        Owner::Company(id) => (None, Some(id)),
    };
    let sql = format!(
        "INSERT INTO contact_point ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(person_id)
        .bind(company_id)
        .bind(&row.kind)
        .bind(&row.label)
        .bind(&row.value)
        .bind(&row.value_key)
        .bind(&row.address_line1)
        .bind(&row.address_line2)
        .bind(&row.postal_code)
        .bind(&row.city)
        .bind(&row.country)
        .bind(i64::from(row.is_primary))
        .bind(row.position)
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Writes every column of `row` but `id`, the owner and `created_*` to the point with its id and owner.
///
/// The primary indexes are checked at each statement: before writing rows that move the flag, take it off the ones
/// that lose or move it with [`unset_primary`].
///
/// # Errors
///
/// [`DbError::RowNotFound`] when the owner has no point with that id; a database error, including the table's
/// constraints.
pub async fn update(conn: &mut SqliteConnection, row: &ContactPointRow) -> Result<(), DbError> {
    let (column, owner_id) = row.owner.column();
    let sql = format!(
        "UPDATE contact_point SET kind = ?, label = ?, value = ?, value_key = ?, address_line1 = ?, \
         address_line2 = ?, postal_code = ?, city = ?, country = ?, is_primary = ?, position = ?, updated_at = ?, \
         updated_by = ? WHERE id = ? AND {column} = ?"
    );
    let done = sqlx::query(AssertSqlSafe(sql))
        .bind(&row.kind)
        .bind(&row.label)
        .bind(&row.value)
        .bind(&row.value_key)
        .bind(&row.address_line1)
        .bind(&row.address_line2)
        .bind(&row.postal_code)
        .bind(&row.city)
        .bind(&row.country)
        .bind(i64::from(row.is_primary))
        .bind(row.position)
        .bind(row.updated_at)
        .bind(row.updated_by)
        .bind(row.id)
        .bind(owner_id)
        .execute(conn)
        .await?;
    if done.rows_affected() == 0 {
        return Err(DbError::RowNotFound);
    }
    Ok(())
}

/// Clears `is_primary` on the point `id` of `owner`, and nothing else; no row is not an error.
///
/// # Errors
///
/// A database error.
pub async fn unset_primary(
    conn: &mut SqliteConnection,
    owner: Owner,
    id: Id,
) -> Result<(), DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!("UPDATE contact_point SET is_primary = 0 WHERE id = ? AND {column} = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .bind(owner_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Deletes the point `id` of `owner`. Returns whether a row went.
///
/// # Errors
///
/// A database error.
pub async fn delete(conn: &mut SqliteConnection, owner: Owner, id: Id) -> Result<bool, DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!("DELETE FROM contact_point WHERE id = ? AND {column} = ?");
    let done = sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .bind(owner_id)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() > 0)
}

/// Every point `owner` has or had: removed points included. Read from the `create` and `delete` rows of
/// `change_log`, the ones that hold the owner id; rows already redacted by a hard delete hold nothing and are not found.
///
/// # Errors
///
/// A database error.
pub async fn logged_ids(conn: &mut SqliteConnection, owner: Owner) -> Result<Vec<Id>, DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!(
        "SELECT DISTINCT entity_id FROM change_log WHERE entity = 'contact_point' AND action IN ('create', 'delete') \
         AND (json_extract(before_json, '$.{column}') = ?1 OR json_extract(after_json, '$.{column}') = ?1) \
         ORDER BY entity_id"
    );
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(owner_id)
        .fetch_all(conn)
        .await?)
}
