//! Whether rows are referenced, through the `(table, column)` pairs of a registry (`REF_USAGES`, `LINKED_DATA`).

use std::collections::HashSet;

use sqlx::{AssertSqlSafe, SqliteConnection};

use super::check_identifier;
use crate::error::DbError;
use crate::id::Id;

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_union_checks_its_names() {
        assert_eq!(union_sql(&[]), Ok(None));
        assert_eq!(
            union_sql(&[("t", "c"), ("u", "d")]).unwrap().unwrap(),
            "SELECT c FROM t WHERE c IS NOT NULL UNION SELECT d FROM u WHERE d IS NOT NULL"
        );
        assert!(union_sql(&[("t", "c; DROP")]).is_err());
    }
}
