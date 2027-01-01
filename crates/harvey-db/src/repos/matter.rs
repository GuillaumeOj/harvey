//! SQL of the `matter` table (#70). The rules live in `harvey_core`; these functions only read and write rows, inside
//! the caller's transaction.
//!
//! Text is never folded here: `search_title` and the search words of a [`MatterQuery`] arrive already folded by the
//! caller. User text only reaches SQL as a bound value.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, QueryBuilder, Row, Sqlite, SqliteConnection};

use super::client::NAME as CLIENT_NAME;
pub use super::contact_point::Owner;
pub use super::list_query::{Archived, Direction};
use super::list_query::{SortKey, Window, fetch_page, non_empty, push_archived, push_in};
pub use super::ref_value::RefTagRow;
use super::ref_value::{RefValueRow, tag_columns};
use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::{LocalDate, UtcInstant};

const COLUMNS: &str = "id, reference, client_id, title, search_title, practice_area_id, status_id, opened_date, \
                       closed_at, summary_json, summary_text, mcp_excluded, archived_at, created_at, updated_at, \
                       created_by, updated_by";

/// One `matter` row. `Debug` shows the id only: the reference, the title and the summary are user content.
#[derive(Clone, PartialEq, Eq)]
pub struct MatterRow {
    pub id: Id,
    pub reference: String,
    pub client_id: Id,
    pub title: String,
    /// The folded title, a line feed, the folded reference: what the search reads and the sort by title follows. A line
    /// feed sorts before any character of a title, so « Divorce » comes before « Divorce Martin ».
    pub search_title: String,
    pub practice_area_id: Option<Id>,
    pub status_id: Id,
    pub opened_date: LocalDate,
    pub closed_at: Option<UtcInstant>,
    pub summary_json: Option<String>,
    pub summary_text: Option<String>,
    pub mcp_excluded: bool,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

redacted_debug!(MatterRow { id });

impl MatterRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            reference: row.try_get("reference")?,
            client_id: row.try_get("client_id")?,
            title: row.try_get("title")?,
            search_title: row.try_get("search_title")?,
            practice_area_id: row.try_get("practice_area_id")?,
            status_id: row.try_get("status_id")?,
            opened_date: row.try_get("opened_date")?,
            closed_at: row.try_get("closed_at")?,
            summary_json: row.try_get("summary_json")?,
            summary_text: row.try_get("summary_text")?,
            mcp_excluded: row.try_get::<i64, _>("mcp_excluded")? != 0,
            archived_at: row.try_get("archived_at")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// A practice area as a matter shows it: its tag and its code. `Debug` shows the tag only, which shows its id.
#[derive(Clone, PartialEq, Eq)]
pub struct AreaTagRow {
    pub tag: RefTagRow,
    pub code: Option<String>,
}

redacted_debug!(AreaTagRow { tag });

impl From<RefValueRow> for AreaTagRow {
    fn from(mut row: RefValueRow) -> Self {
        Self {
            code: row.code.take(),
            tag: row.into(),
        }
    }
}

/// One row of a [`list`] page. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct MatterListRow {
    pub id: Id,
    pub reference: String,
    pub title: String,
    pub client_id: Id,
    /// The person or the company the client record is about.
    pub client_owner: Owner,
    /// The person's first name; `None` for a company.
    pub client_first_name: Option<String>,
    /// The person's last name, or the company name.
    pub client_name: String,
    pub status: RefTagRow,
    pub practice_area: Option<AreaTagRow>,
    pub opened_date: LocalDate,
    pub closed_at: Option<UtcInstant>,
    pub archived_at: Option<UtcInstant>,
    pub updated_at: UtcInstant,
}

redacted_debug!(MatterListRow { id });

impl MatterListRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        let practice_area = match RefTagRow::from_row(row, "area")? {
            Some(tag) => Some(AreaTagRow {
                tag,
                code: row.try_get("area_code")?,
            }),
            None => None,
        };
        Ok(Self {
            id: row.try_get("id")?,
            reference: row.try_get("reference")?,
            title: row.try_get("title")?,
            client_id: row.try_get("client_id")?,
            client_owner: Owner::from_row(row)?,
            client_first_name: row.try_get("first_name")?,
            client_name: row.try_get("name")?,
            // The column is `NOT NULL` and a foreign key: the inner join always finds one.
            status: RefTagRow::from_row(row, "status")?.ok_or(DbError::RowNotFound)?,
            practice_area,
            opened_date: row.try_get("opened_date")?,
            closed_at: row.try_get("closed_at")?,
            archived_at: row.try_get("archived_at")?,
            updated_at: row.try_get("updated_at")?,
        })
    }
}

/// What a list is sorted by. Every sort goes on with the title (a reference is unique: nothing follows it), then the id.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum MatterSort {
    /// As text: `2026-10000` comes before `2026-9999`.
    #[default]
    Reference,
    Title,
    OpenedDate,
    /// The contact's `search_name`: a person by last name then first name. The matters of two clients of one name are not
    /// mixed.
    Client,
    /// The position of the status in its list.
    Status,
}

const TITLE: SortKey = SortKey::new("m.search_title");

impl MatterSort {
    const fn keys(self) -> &'static [SortKey] {
        // Constants: a call of a `const fn` is not promoted to `'static` on its own.
        const BY_REFERENCE: &[SortKey] = &[SortKey::new("m.reference")];
        const BY_TITLE: &[SortKey] = &[TITLE];
        const BY_OPENED_DATE: &[SortKey] = &[SortKey::new("m.opened_date"), TITLE];
        const BY_CLIENT: &[SortKey] = &[CLIENT_NAME, SortKey::new("m.client_id"), TITLE];
        // `st.id` keeps two values of one position apart, as `ref_value::list` orders them.
        const BY_STATUS: &[SortKey] = &[SortKey::new("st.position"), SortKey::new("st.id"), TITLE];
        match self {
            Self::Reference => BY_REFERENCE,
            Self::Title => BY_TITLE,
            Self::OpenedDate => BY_OPENED_DATE,
            Self::Client => BY_CLIENT,
            Self::Status => BY_STATUS,
        }
    }
}

/// What [`list`] returns. Every filter that says something must hold. `Debug` leaves the search terms out.
#[derive(Clone, PartialEq, Eq)]
pub struct MatterQuery {
    pub client_id: Option<Id>,
    /// Folded search words, all in `search_title`; empty ones are ignored.
    pub words: Vec<String>,
    /// The status is any of these; empty = all.
    pub status_ids: Vec<Id>,
    /// The semantic of the status is any of these; empty = all.
    pub semantics: Vec<String>,
    /// The practice area is any of these; empty = all.
    pub practice_area_ids: Vec<Id>,
    /// About the matter, not its client.
    pub archived: Archived,
    pub sort: MatterSort,
    pub direction: Direction,
    pub offset: u32,
    pub limit: u32,
}

redacted_debug!(MatterQuery {
    client_id,
    archived,
    sort,
    direction,
    offset,
    limit
});

/// One page, and how many matters match across all pages.
#[derive(Clone, PartialEq, Eq)]
pub struct MatterPage {
    pub rows: Vec<MatterListRow>,
    pub total: i64,
}

redacted_debug!(MatterPage { rows, total });

/// A matter with its client, the client's contact and its values. Each join finds one row at most.
const FROM: &str = "matter AS m \
    INNER JOIN client AS cl ON cl.id = m.client_id \
    LEFT JOIN person AS p ON p.id = cl.person_id \
    LEFT JOIN company AS co ON co.id = cl.company_id \
    INNER JOIN ref_value AS st ON st.id = m.status_id \
    LEFT JOIN ref_value AS area ON area.id = m.practice_area_id";

fn list_columns() -> String {
    format!(
        "m.id, m.reference, m.title, m.client_id, cl.person_id, cl.company_id, p.first_name, \
         coalesce(p.last_name, co.name) AS name, m.opened_date, m.closed_at, m.archived_at, m.updated_at, {}, {}, \
         area.code AS area_code",
        tag_columns("st", "status"),
        tag_columns("area", "area")
    )
}

/// The `WHERE` clause of `query`. Words are searched with `instr`, so no character of theirs is special.
fn push_filter(sql: &mut QueryBuilder<Sqlite>, query: &MatterQuery) {
    // Nearly every matter is live: `+` keeps SQLite off `ix_matter_archived_at`, so that the default page follows
    // `ux_matter_reference` instead of reading and sorting them all.
    let alias = match query.archived {
        Archived::Exclude => "+m",
        Archived::Include | Archived::Only => "m",
    };
    push_archived(sql, alias, query.archived);
    push_in(sql, "m.client_id", query.client_id);
    push_in(sql, "m.status_id", query.status_ids.iter().copied());
    push_in(sql, "st.semantic", query.semantics.iter().cloned());
    push_in(
        sql,
        "m.practice_area_id",
        query.practice_area_ids.iter().copied(),
    );
    for word in non_empty(&query.words) {
        sql.push(" AND instr(m.search_title, ")
            .push_bind(word.to_owned())
            .push(") > 0");
    }
}

/// The page of `query` and the total. Call it in one read transaction so both see the same data. The order ends on
/// `id`, so pages are stable.
///
/// # Errors
///
/// A database error.
pub async fn list(conn: &mut SqliteConnection, query: &MatterQuery) -> Result<MatterPage, DbError> {
    let (rows, total) = fetch_page(
        conn,
        FROM,
        "m.id",
        &list_columns(),
        |sql| push_filter(sql, query),
        Window {
            keys: query.sort.keys(),
            direction: query.direction,
            offset: query.offset,
            limit: query.limit,
        },
        MatterListRow::from_row,
    )
    .await?;
    Ok(MatterPage { rows, total })
}

/// The row `id`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection, id: Id) -> Result<Option<MatterRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM matter WHERE id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(MatterRow::from_row)
        .transpose()
}

/// The statement of [`live_of_client`], after `prefix` (`EXPLAIN QUERY PLAN` in tests).
fn live_of_client_query(prefix: &str, client_id: Id, semantic: &str) -> QueryBuilder<Sqlite> {
    let mut sql = QueryBuilder::<Sqlite>::new(format!(
        "{prefix}SELECT {COLUMNS} FROM matter WHERE client_id = "
    ));
    sql.push_bind(client_id)
        .push(
            " AND archived_at IS NULL AND status_id IN (SELECT id FROM ref_value WHERE semantic = ",
        )
        .push_bind(semantic.to_owned())
        .push(" AND list = 'matter_status') ORDER BY id");
    sql
}

/// The matters of `client_id` that are not archived and whose status carries `semantic`, by id (so oldest first).
///
/// # Errors
///
/// A database error.
pub async fn live_of_client(
    conn: &mut SqliteConnection,
    client_id: Id,
    semantic: &str,
) -> Result<Vec<MatterRow>, DbError> {
    live_of_client_query("", client_id, semantic)
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(MatterRow::from_row)
        .collect()
}

/// What a mention of a matter shows. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct MatterName {
    pub id: Id,
    pub reference: String,
    pub title: String,
    pub archived_at: Option<UtcInstant>,
}

redacted_debug!(MatterName { id });

/// The statement of [`names`], after `prefix` (`EXPLAIN QUERY PLAN` in tests).
fn names_query(prefix: &str, ids: &[Id]) -> QueryBuilder<Sqlite> {
    let mut sql = QueryBuilder::<Sqlite>::new(format!(
        "{prefix}SELECT id, reference, title, archived_at FROM matter WHERE id IN ("
    ));
    let mut list = sql.separated(", ");
    for id in ids {
        list.push_bind(*id);
    }
    sql.push(")");
    sql
}

/// The names of the matters of `ids` that exist, in no set order.
///
/// # Errors
///
/// A database error.
pub async fn names(conn: &mut SqliteConnection, ids: &[Id]) -> Result<Vec<MatterName>, DbError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    names_query("", ids)
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| {
            Ok(MatterName {
                id: row.try_get("id")?,
                reference: row.try_get("reference")?,
                title: row.try_get("title")?,
                archived_at: row.try_get("archived_at")?,
            })
        })
        .collect()
}

/// Inserts `row` as is (the caller sets every column).
///
/// # Errors
///
/// A database error, including the table's constraints (`ck_matter_*`, `ux_matter_reference`, `ref.wrong_list`).
pub async fn insert(conn: &mut SqliteConnection, row: &MatterRow) -> Result<(), DbError> {
    let sql = format!(
        "INSERT INTO matter ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(&row.reference)
        .bind(row.client_id)
        .bind(&row.title)
        .bind(&row.search_title)
        .bind(row.practice_area_id)
        .bind(row.status_id)
        .bind(row.opened_date)
        .bind(row.closed_at)
        .bind(&row.summary_json)
        .bind(&row.summary_text)
        .bind(i64::from(row.mcp_excluded))
        .bind(row.archived_at)
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Writes every column of `row` but `id`, `client_id` and `created_*` to the row with its id.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when no row has that id; a database error, including the table's constraints.
pub async fn update(conn: &mut SqliteConnection, row: &MatterRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE matter SET reference = ?, title = ?, search_title = ?, practice_area_id = ?, status_id = ?, \
         opened_date = ?, closed_at = ?, summary_json = ?, summary_text = ?, mcp_excluded = ?, archived_at = ?, \
         updated_at = ?, updated_by = ? WHERE id = ?",
    )
    .bind(&row.reference)
    .bind(&row.title)
    .bind(&row.search_title)
    .bind(row.practice_area_id)
    .bind(row.status_id)
    .bind(row.opened_date)
    .bind(row.closed_at)
    .bind(&row.summary_json)
    .bind(&row.summary_text)
    .bind(i64::from(row.mcp_excluded))
    .bind(row.archived_at)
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

#[cfg(test)]
mod tests {
    use super::super::list_query::{migrated_memory, plan_of, plan_uses};
    use super::*;

    #[tokio::test]
    async fn the_default_page_follows_the_reference_index() {
        let query = MatterQuery {
            client_id: None,
            words: Vec::new(),
            status_ids: Vec::new(),
            semantics: Vec::new(),
            practice_area_ids: Vec::new(),
            archived: Archived::Exclude,
            sort: MatterSort::Reference,
            direction: Direction::Asc,
            offset: 0,
            limit: 100,
        };
        let (uses, plan) = plan_uses(
            &list_columns(),
            FROM,
            |sql| {
                push_filter(sql, &query);
                sql.push(" ORDER BY m.reference ASC, m.id ASC LIMIT 100");
            },
            "ux_matter_reference",
        )
        .await;
        assert_eq!(uses, 1, "{plan:?}");
        assert!(
            !plan
                .iter()
                .any(|line| line.contains("USE TEMP B-TREE FOR ORDER BY")),
            "{plan:?}"
        );
    }

    #[tokio::test]
    async fn names_and_the_matters_of_a_client_use_an_index() {
        let mut conn = migrated_memory().await;
        let plan = plan_of(&mut conn, names_query("EXPLAIN QUERY PLAN ", &[Id::new()])).await;
        assert!(
            plan.iter()
                .any(|line| line.contains("sqlite_autoindex_matter_1")),
            "{plan:?}"
        );
        let sql = live_of_client_query("EXPLAIN QUERY PLAN ", Id::new(), "open");
        let plan = plan_of(&mut conn, sql).await;
        // Not just any index: `ix_matter_archived_at` would read every live matter.
        assert!(
            plan.iter().any(|line| line.contains("ix_matter_client_id")),
            "{plan:?}"
        );
    }
}
