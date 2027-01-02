//! SQL of the `pinned_matter` and `recent_matter` tables (#74), and the one query that reads both. The rules live in
//! `harvey_core`; these functions only read and write rows, inside the caller's transaction.

use sqlx::sqlite::SqliteRow;
use sqlx::{QueryBuilder, Row, Sqlite, SqliteConnection};

use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::UtcInstant;

/// The `change_log.entity` of a recent matter.
pub const RECENT_MATTER: &str = "recent_matter";

/// One `pinned_matter` row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PinnedMatterRow {
    pub matter_id: Id,
    /// The order of the pins, from 0.
    pub position: i64,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

impl PinnedMatterRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            matter_id: row.try_get("matter_id")?,
            position: row.try_get("position")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// One `recent_matter` row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecentMatterRow {
    pub matter_id: Id,
    /// When the matter was last opened or timed.
    pub last_used_at: UtcInstant,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

impl RecentMatterRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            matter_id: row.try_get("matter_id")?,
            last_used_at: row.try_get("last_used_at")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// One line of [`list`]. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct QuickMatterRow {
    pub matter_id: Id,
    pub reference: String,
    pub title: String,
    /// The person's first name; `None` for a company.
    pub client_first_name: Option<String>,
    /// The person's last name, or the company name.
    pub client_name: String,
    pub pinned: bool,
    /// `None` for a pinned matter that is not in `recent_matter`.
    pub last_used_at: Option<UtcInstant>,
}

redacted_debug!(QuickMatterRow { matter_id });

impl QuickMatterRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            matter_id: row.try_get("id")?,
            reference: row.try_get("reference")?,
            title: row.try_get("title")?,
            client_first_name: row.try_get("first_name")?,
            client_name: row.try_get("name")?,
            pinned: row.try_get("pinned")?,
            last_used_at: row.try_get("last_used_at")?,
        })
    }
}

/// The pins, in their order.
///
/// # Errors
///
/// A database error.
pub async fn pins(conn: &mut SqliteConnection) -> Result<Vec<PinnedMatterRow>, DbError> {
    sqlx::query(
        "SELECT matter_id, position, created_at, updated_at, created_by, updated_by FROM pinned_matter \
         ORDER BY position, matter_id",
    )
    .fetch_all(conn)
    .await?
    .iter()
    .map(PinnedMatterRow::from_row)
    .collect()
}

/// Whether the matter is pinned.
///
/// # Errors
///
/// A database error.
pub async fn is_pinned(conn: &mut SqliteConnection, matter_id: Id) -> Result<bool, DbError> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pinned_matter WHERE matter_id = ?)")
            .bind(matter_id)
            .fetch_one(conn)
            .await?,
    )
}

/// Writes a new pin.
///
/// # Errors
///
/// A database error, including the table's constraints.
pub async fn insert_pin(conn: &mut SqliteConnection, row: &PinnedMatterRow) -> Result<(), DbError> {
    sqlx::query(
        "INSERT INTO pinned_matter (matter_id, position, created_at, updated_at, created_by, updated_by) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(row.matter_id)
    .bind(row.position)
    .bind(row.created_at)
    .bind(row.updated_at)
    .bind(row.created_by)
    .bind(row.updated_by)
    .execute(conn)
    .await?;
    Ok(())
}

/// Writes `position`, `updated_at` and `updated_by` of `row` to the pin of its matter.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when the matter is not pinned; a database error, including the table's constraints.
pub async fn update_pin(conn: &mut SqliteConnection, row: &PinnedMatterRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE pinned_matter SET position = ?, updated_at = ?, updated_by = ? WHERE matter_id = ?",
    )
    .bind(row.position)
    .bind(row.updated_at)
    .bind(row.updated_by)
    .bind(row.matter_id)
    .execute(conn)
    .await?;
    if done.rows_affected() == 0 {
        return Err(DbError::RowNotFound);
    }
    Ok(())
}

/// Deletes the pin of the matter, if there is one. The other positions stay as they are.
///
/// # Errors
///
/// A database error.
pub async fn delete_pin(conn: &mut SqliteConnection, matter_id: Id) -> Result<(), DbError> {
    sqlx::query("DELETE FROM pinned_matter WHERE matter_id = ?")
        .bind(matter_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// The recent matters, the latest used first. Two of one instant: the matter created last first, as in [`list`].
///
/// # Errors
///
/// A database error.
pub async fn recents(conn: &mut SqliteConnection) -> Result<Vec<RecentMatterRow>, DbError> {
    sqlx::query(
        "SELECT matter_id, last_used_at, created_at, updated_at, created_by, updated_by FROM recent_matter \
         ORDER BY last_used_at DESC, matter_id DESC",
    )
    .fetch_all(conn)
    .await?
    .iter()
    .map(RecentMatterRow::from_row)
    .collect()
}

/// Writes `row`, over the one of its matter if there is one, whose `created_*` columns stay.
///
/// # Errors
///
/// A database error, including the table's constraints.
pub async fn upsert_recent(
    conn: &mut SqliteConnection,
    row: &RecentMatterRow,
) -> Result<(), DbError> {
    sqlx::query(
        "INSERT INTO recent_matter (matter_id, last_used_at, created_at, updated_at, created_by, updated_by) \
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (matter_id) DO UPDATE SET last_used_at = excluded.last_used_at, \
         updated_at = excluded.updated_at, updated_by = excluded.updated_by",
    )
    .bind(row.matter_id)
    .bind(row.last_used_at)
    .bind(row.created_at)
    .bind(row.updated_at)
    .bind(row.created_by)
    .bind(row.updated_by)
    .execute(conn)
    .await?;
    Ok(())
}

/// Deletes the matter from the recent ones, if it is there.
///
/// # Errors
///
/// A database error.
pub async fn delete_recent(conn: &mut SqliteConnection, matter_id: Id) -> Result<(), DbError> {
    sqlx::query("DELETE FROM recent_matter WHERE matter_id = ?")
        .bind(matter_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// The statement of [`list`], after `prefix` (`EXPLAIN QUERY PLAN` in tests). Each join finds one row at most.
/// `CROSS JOIN` keeps SQLite from starting with a scan of every matter.
fn list_query(prefix: &str, limit: u32) -> QueryBuilder<Sqlite> {
    let mut sql = QueryBuilder::<Sqlite>::new(prefix);
    sql.push(
        "SELECT m.id, m.reference, m.title, p.first_name, coalesce(p.last_name, co.name) AS name, \
         pin.matter_id IS NOT NULL AS pinned, r.last_used_at \
         FROM (SELECT matter_id FROM pinned_matter UNION SELECT matter_id FROM recent_matter) AS q \
         CROSS JOIN matter AS m ON m.id = q.matter_id \
         INNER JOIN client AS cl ON cl.id = m.client_id \
         LEFT JOIN person AS p ON p.id = cl.person_id \
         LEFT JOIN company AS co ON co.id = cl.company_id \
         LEFT JOIN pinned_matter AS pin ON pin.matter_id = q.matter_id \
         LEFT JOIN recent_matter AS r ON r.matter_id = q.matter_id \
         WHERE m.archived_at IS NULL \
         ORDER BY pinned DESC, pin.position, r.last_used_at DESC, m.id DESC LIMIT ",
    )
    .push_bind(limit);
    sql
}

/// The pinned matters in their order, then the recent ones that are not pinned, the latest used first: `limit` in all.
/// Archived matters are left out.
///
/// # Errors
///
/// A database error.
pub async fn list(conn: &mut SqliteConnection, limit: u32) -> Result<Vec<QuickMatterRow>, DbError> {
    list_query("", limit)
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(QuickMatterRow::from_row)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::super::list_query::{migrated_memory, plan_of};
    use super::*;

    #[tokio::test]
    async fn the_list_never_scans_the_matters_or_their_clients() {
        let mut conn = migrated_memory().await;
        let plan = plan_of(&mut conn, list_query("EXPLAIN QUERY PLAN ", 8)).await;
        for alias in ["m", "cl", "p", "co"] {
            let scan = format!("SCAN {alias}");
            assert!(
                !plan
                    .iter()
                    .any(|line| *line == scan || line.starts_with(&format!("{scan} "))),
                "{plan:?}"
            );
        }
    }
}
