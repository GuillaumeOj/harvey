//! The person or the company that owns rows: contact points, and each side of an affiliation.

use sqlx::{AssertSqlSafe, SqliteConnection};

use crate::error::DbError;
use crate::id::Id;

/// Who a row belongs to.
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

/// The ids of every `entity` row that `owner` has or had, removed ones included. Read from the `create` and `delete`
/// rows of `change_log`, the ones that hold the owner id; rows already redacted by a hard delete hold nothing and are
/// not found.
pub(super) async fn logged_ids(
    conn: &mut SqliteConnection,
    entity: &'static str,
    owner: Owner,
) -> Result<Vec<Id>, DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!(
        "SELECT DISTINCT entity_id FROM change_log WHERE entity = ?1 AND action IN ('create', 'delete') \
         AND (json_extract(before_json, '$.{column}') = ?2 OR json_extract(after_json, '$.{column}') = ?2) \
         ORDER BY entity_id"
    );
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(entity)
        .bind(owner_id)
        .fetch_all(conn)
        .await?)
}
