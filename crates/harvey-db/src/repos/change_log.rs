//! What the backups read of the `change_log` table. Its rows are written by `harvey_core`'s `WriteTx::record`.

use sqlx::SqliteConnection;

use super::quick_matter::RECENT_MATTER;
use crate::error::DbError;

/// `NOT INDEXED`: the walk starts at the last row of the table and stops at the first one that counts.
const LAST_ID: &str =
    "SELECT id FROM change_log NOT INDEXED WHERE entity <> ? ORDER BY id DESC LIMIT 1";

/// The id of the last change that a backup must cover, `None` without one. The openings of matters are left out (#74):
/// they alone are not worth a backup. Two databases of one generation with the same id hold the same data, but for
/// `recent_matter`.
///
/// # Errors
///
/// A database error.
pub async fn last_id_to_back_up(conn: &mut SqliteConnection) -> Result<Option<i64>, DbError> {
    Ok(sqlx::query_scalar(LAST_ID)
        .bind(RECENT_MATTER)
        .fetch_optional(conn)
        .await?)
}

#[cfg(test)]
mod tests {
    use sqlx::QueryBuilder;

    use super::super::list_query::{migrated_memory, plan_of};
    use super::*;
    use crate::id::SEEDED_USER_ID;

    #[tokio::test]
    async fn every_row_counts_but_those_of_the_recent_matters() {
        let mut conn = migrated_memory().await;
        assert_eq!(last_id_to_back_up(&mut conn).await, Ok(None));
        for (entity, action, want) in [
            ("recent_matter", "touch", None),
            ("matter", "create", Some(2)),
            ("recent_matter", "touch", Some(2)),
            ("recent_matter", "delete", Some(2)),
            ("pinned_matter", "create", Some(5)),
        ] {
            sqlx::query(
                "INSERT INTO change_log (entity, entity_id, action, source, user_id, at) \
                 VALUES (?, 'x', ?, 'app', ?, 't')",
            )
            .bind(entity)
            .bind(action)
            .bind(SEEDED_USER_ID)
            .execute(&mut conn)
            .await
            .unwrap();
            let last = last_id_to_back_up(&mut conn).await;
            assert_eq!(last, Ok(want), "{entity} {action}");
        }
    }

    #[tokio::test]
    async fn the_walk_starts_at_the_end_of_the_table() {
        let mut conn = migrated_memory().await;
        let sql = QueryBuilder::new(format!("EXPLAIN QUERY PLAN {LAST_ID}"));
        // No index and no sort: the rows come in the order of their ids.
        assert_eq!(plan_of(&mut conn, sql).await, ["SCAN change_log"]);
    }
}
