//! The person or the company that owns rows: contact points, client records, each side of an affiliation, and parties
//! of matters.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, Row, SqliteConnection};

use crate::error::DbError;
use crate::id::Id;

/// Which of the two an owner is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OwnerKind {
    Person,
    Company,
}

impl OwnerKind {
    /// The foreign-key column.
    pub(super) const fn column(self) -> &'static str {
        match self {
            Self::Person => "person_id",
            Self::Company => "company_id",
        }
    }
}

/// Who a row belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    Person(Id),
    Company(Id),
}

impl Owner {
    /// The two foreign-key values: `(person_id, company_id)`.
    #[must_use]
    pub const fn ids(self) -> (Option<Id>, Option<Id>) {
        match self {
            Self::Person(id) => (Some(id), None),
            Self::Company(id) => (None, Some(id)),
        }
    }

    /// The owner of a row whose `CHECK` guarantees exactly one of `person_id` and `company_id`.
    pub(super) fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(match row.try_get::<Option<Id>, _>("person_id")? {
            Some(id) => Self::Person(id),
            None => Self::Company(row.try_get("company_id")?),
        })
    }

    /// The foreign-key column and the owner's id.
    pub(super) const fn column(self) -> (&'static str, Id) {
        match self {
            Self::Person(id) => (OwnerKind::Person.column(), id),
            Self::Company(id) => (OwnerKind::Company.column(), id),
        }
    }
}

/// The ids of every `entity` row that `owner` has or had, removed ones included. Read from the `create` and `delete`
/// rows of `change_log`, the ones that hold the owner id; rows already redacted by a hard delete hold nothing and are
/// not found. For entities whose owner never changes: see [`logged_ids_with_updates`] for the others.
pub(super) async fn logged_ids(
    conn: &mut SqliteConnection,
    entity: &'static str,
    owner: Owner,
) -> Result<Vec<Id>, DbError> {
    logged_ids_of(conn, entity, owner, "'create', 'delete'").await
}

/// [`logged_ids`] for an entity whose owner can change: an `update` row holds the owner it left, and the one it got.
pub(super) async fn logged_ids_with_updates(
    conn: &mut SqliteConnection,
    entity: &'static str,
    owner: Owner,
) -> Result<Vec<Id>, DbError> {
    logged_ids_of(conn, entity, owner, "'create', 'update', 'delete'").await
}

/// `actions` is a constant SQL list.
async fn logged_ids_of(
    conn: &mut SqliteConnection,
    entity: &'static str,
    owner: Owner,
    actions: &'static str,
) -> Result<Vec<Id>, DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!(
        "SELECT DISTINCT entity_id FROM change_log WHERE entity = ?1 AND action IN ({actions}) \
         AND (json_extract(before_json, '$.{column}') = ?2 OR json_extract(after_json, '$.{column}') = ?2) \
         ORDER BY entity_id"
    );
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(entity)
        .bind(owner_id)
        .fetch_all(conn)
        .await?)
}
