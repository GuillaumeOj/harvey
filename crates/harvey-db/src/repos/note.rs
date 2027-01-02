//! SQL of the `note` table (#77). The rules live in `harvey_core`; these functions only read and write rows, inside the
//! caller's transaction.
//!
//! [`list`] is a keyset query, not `list_query::fetch_page`: a timeline has no total, and a note added between two
//! pages must neither repeat nor hide another.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, QueryBuilder, Row, Sqlite, SqliteConnection};

pub use super::contact_point::Owner;
use super::list_query::push_in;
pub use super::ref_value::RefTagRow;
use super::ref_value::tag_columns;
use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::UtcInstant;

const COLUMNS: &str = "id, client_id, matter_id, type_id, occurred_at, duration_s, title, created_at, updated_at, \
                       created_by, updated_by, body_text, body_json";

/// One `note` row. `Debug` shows the id only: the title and the body are user content.
#[derive(Clone, PartialEq, Eq)]
pub struct NoteRow {
    pub id: Id,
    pub client_id: Option<Id>,
    pub matter_id: Option<Id>,
    pub type_id: Id,
    pub occurred_at: UtcInstant,
    pub duration_s: Option<i64>,
    /// Empty when the note has none.
    pub title: String,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
    pub body_text: Option<String>,
    pub body_json: Option<String>,
}

redacted_debug!(NoteRow { id });

impl NoteRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            client_id: row.try_get("client_id")?,
            matter_id: row.try_get("matter_id")?,
            type_id: row.try_get("type_id")?,
            occurred_at: row.try_get("occurred_at")?,
            duration_s: row.try_get("duration_s")?,
            title: row.try_get("title")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
            body_text: row.try_get("body_text")?,
            body_json: row.try_get("body_json")?,
        })
    }
}

/// The client a note names. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct NoteClientRow {
    pub id: Id,
    /// The person or the company the client record is about.
    pub owner: Owner,
    /// The person's first name; `None` for a company.
    pub first_name: Option<String>,
    /// The person's last name, or the company name.
    pub name: String,
}

redacted_debug!(NoteClientRow { id });

/// The matter a note names. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct NoteMatterRow {
    pub id: Id,
    pub reference: String,
}

redacted_debug!(NoteMatterRow { id });

/// A note as a timeline shows it: its type and what it names, and the start of its body instead of the body. `Debug`
/// shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct NoteListRow {
    pub id: Id,
    pub note_type: RefTagRow,
    pub type_code: Option<String>,
    /// Only the client the note itself names: a note on a matter alone has none.
    pub client: Option<NoteClientRow>,
    pub matter: Option<NoteMatterRow>,
    pub occurred_at: UtcInstant,
    pub duration_s: Option<i64>,
    pub title: String,
    /// The first [`EXCERPT_CHARS`] characters of the plain text; empty without a body.
    pub excerpt: String,
    pub updated_at: UtcInstant,
}

redacted_debug!(NoteListRow { id });

impl NoteListRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        let client = match row.try_get::<Option<Id>, _>("client_id")? {
            Some(id) => Some(NoteClientRow {
                id,
                owner: Owner::from_row(row)?,
                first_name: row.try_get("first_name")?,
                name: row.try_get("name")?,
            }),
            None => None,
        };
        let matter = match row.try_get::<Option<Id>, _>("matter_id")? {
            Some(id) => Some(NoteMatterRow {
                id,
                reference: row.try_get("reference")?,
            }),
            None => None,
        };
        Ok(Self {
            id: row.try_get("id")?,
            // The column is `NOT NULL` and a foreign key: the inner join always finds one.
            note_type: RefTagRow::from_row(row, "type")?.ok_or(DbError::RowNotFound)?,
            type_code: row.try_get("type_code")?,
            client,
            matter,
            occurred_at: row.try_get("occurred_at")?,
            duration_s: row.try_get("duration_s")?,
            title: row.try_get("title")?,
            excerpt: row.try_get("excerpt")?,
            updated_at: row.try_get("updated_at")?,
        })
    }
}

/// How many characters of the plain text a [`NoteListRow`] carries.
pub const EXCERPT_CHARS: u32 = 300;

/// Where a page stops: the last note it gave.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NoteCursor {
    pub occurred_at: UtcInstant,
    pub id: Id,
}

/// What [`list`] returns. Every filter that says something must hold.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteQuery {
    pub client_id: Option<Id>,
    /// Only read with `client_id`. `true`: the notes that name the client and those of its matters. `false`: the notes
    /// that name the client and no matter.
    pub include_matter_notes: bool,
    pub matter_id: Option<Id>,
    /// The type is any of these; empty = all.
    pub type_ids: Vec<Id>,
    /// `occurred_at` is this instant or later.
    pub from: Option<UtcInstant>,
    /// `occurred_at` is strictly before this instant.
    pub before: Option<UtcInstant>,
    /// The [`NotePage::next_cursor`] of the previous page; `None` = the first page.
    pub cursor: Option<NoteCursor>,
    pub limit: u32,
}

/// One page of a timeline.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NotePage {
    pub rows: Vec<NoteListRow>,
    /// `None` on the last page.
    pub next_cursor: Option<NoteCursor>,
}

/// A note with its type, its client's contact and its matter. Each join finds one row at most.
const JOINS: &str = "\
    INNER JOIN ref_value AS ty ON ty.id = n.type_id \
    LEFT JOIN client AS cl ON cl.id = n.client_id \
    LEFT JOIN person AS p ON p.id = cl.person_id \
    LEFT JOIN company AS co ON co.id = cl.company_id \
    LEFT JOIN matter AS m ON m.id = n.matter_id";

fn list_columns() -> String {
    format!(
        "n.id, n.client_id, n.matter_id, n.occurred_at, n.duration_s, n.title, n.updated_at, cl.person_id, \
         cl.company_id, p.first_name, coalesce(p.last_name, co.name) AS name, m.reference, {}, ty.code AS type_code, \
         coalesce(substr(n.body_text, 1, {EXCERPT_CHARS}), '') AS excerpt",
        tag_columns("ty", "type")
    )
}

/// The `WHERE` clause of `query`. A `+` keeps SQLite off an index that would not give the order of the list.
fn push_filter(sql: &mut QueryBuilder<Sqlite>, query: &NoteQuery) {
    sql.push(" WHERE TRUE");
    if let Some(client_id) = query.client_id {
        if query.include_matter_notes {
            sql.push(" AND (n.client_id = ")
                .push_bind(client_id)
                .push(" OR n.matter_id IN (SELECT id FROM matter WHERE client_id = ")
                .push_bind(client_id)
                .push("))");
        } else {
            sql.push(" AND n.client_id = ")
                .push_bind(client_id)
                .push(" AND +n.matter_id IS NULL");
        }
    }
    push_in(sql, "n.matter_id", query.matter_id);
    // The types stay off their index under an owner, whose indexes narrow more; without an owner, theirs spares a scan.
    let type_column = if query.client_id.is_some() || query.matter_id.is_some() {
        "+n.type_id"
    } else {
        "n.type_id"
    };
    push_in(sql, type_column, query.type_ids.iter().copied());
    if let Some(from) = query.from {
        sql.push(" AND n.occurred_at >= ").push_bind(from);
    }
    // One upper bound, the narrower one: given both, SQLite could seek to `before` and read every previous page again.
    match (query.cursor, query.before) {
        (Some(cursor), before) if before.is_none_or(|before| cursor.occurred_at < before) => {
            sql.push(" AND (n.occurred_at, n.id) < (")
                .push_bind(cursor.occurred_at)
                .push(", ")
                .push_bind(cursor.id)
                .push(")");
        }
        (_, Some(before)) => {
            sql.push(" AND n.occurred_at < ").push_bind(before);
        }
        _ => {}
    }
}

/// The statement of [`list`], after `prefix` (`EXPLAIN QUERY PLAN` in tests). It reads one row more than the page, to
/// know whether another page follows. The ids of the page come first: when the matches have to be sorted, only the
/// notes of the page are joined and have the start of their body read.
fn list_query(prefix: &str, query: &NoteQuery) -> QueryBuilder<Sqlite> {
    const ORDER: &str = " ORDER BY n.occurred_at DESC, n.id DESC";
    let mut sql = QueryBuilder::<Sqlite>::new(format!(
        "{prefix}SELECT {} FROM (SELECT n.id FROM note AS n",
        list_columns()
    ));
    push_filter(&mut sql, query);
    sql.push(ORDER)
        .push(" LIMIT ")
        .push_bind(i64::from(query.limit) + 1)
        // `CROSS JOIN` keeps the page as the outer loop.
        .push(") AS page CROSS JOIN note AS n ON n.id = page.id ")
        .push(JOINS)
        .push(ORDER);
    sql
}

/// One page of the notes of `query`, the latest first, then by id descending. Of a body, a page reads the excerpt only.
///
/// # Errors
///
/// A database error.
pub async fn list(conn: &mut SqliteConnection, query: &NoteQuery) -> Result<NotePage, DbError> {
    let mut rows = list_query("", query)
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(NoteListRow::from_row)
        .collect::<Result<Vec<_>, _>>()?;
    let limit = usize::try_from(query.limit).unwrap_or(usize::MAX);
    let more = rows.len() > limit;
    rows.truncate(limit);
    let next_cursor = rows.last().filter(|_| more).map(|row| NoteCursor {
        occurred_at: row.occurred_at,
        id: row.id,
    });
    Ok(NotePage { rows, next_cursor })
}

/// The note `id` as [`list`] shows it, if it exists: what a full note adds its body to.
///
/// # Errors
///
/// A database error.
pub async fn get_listed(
    conn: &mut SqliteConnection,
    id: Id,
) -> Result<Option<NoteListRow>, DbError> {
    let sql = format!(
        "SELECT {} FROM note AS n {JOINS} WHERE n.id = ?",
        list_columns()
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(NoteListRow::from_row)
        .transpose()
}

/// The row `id`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection, id: Id) -> Result<Option<NoteRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM note WHERE id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(NoteRow::from_row)
        .transpose()
}

/// Inserts `row`.
///
/// # Errors
///
/// A database error, including the table's constraints and triggers.
pub async fn insert(conn: &mut SqliteConnection, row: &NoteRow) -> Result<(), DbError> {
    let sql =
        format!("INSERT INTO note ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(row.client_id)
        .bind(row.matter_id)
        .bind(row.type_id)
        .bind(row.occurred_at)
        .bind(row.duration_s)
        .bind(&row.title)
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .bind(&row.body_text)
        .bind(&row.body_json)
        .execute(conn)
        .await?;
    Ok(())
}

/// Writes every column of `row` but `id` and `created_*` to the row with its id.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when no row has that id; a database error, including the table's constraints and triggers.
pub async fn update(conn: &mut SqliteConnection, row: &NoteRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE note SET client_id = ?, matter_id = ?, type_id = ?, occurred_at = ?, duration_s = ?, title = ?, \
         updated_at = ?, updated_by = ?, body_text = ?, body_json = ? WHERE id = ?",
    )
    .bind(row.client_id)
    .bind(row.matter_id)
    .bind(row.type_id)
    .bind(row.occurred_at)
    .bind(row.duration_s)
    .bind(&row.title)
    .bind(row.updated_at)
    .bind(row.updated_by)
    .bind(&row.body_text)
    .bind(&row.body_json)
    .bind(row.id)
    .execute(conn)
    .await?;
    if done.rows_affected() == 0 {
        return Err(DbError::RowNotFound);
    }
    Ok(())
}

/// Deletes the row `id`.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when no row has that id; a database error.
pub async fn delete(conn: &mut SqliteConnection, id: Id) -> Result<(), DbError> {
    let done = sqlx::query("DELETE FROM note WHERE id = ?")
        .bind(id)
        .execute(conn)
        .await?;
    if done.rows_affected() == 0 {
        return Err(DbError::RowNotFound);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::list_query::{migrated_memory, plan_of};
    use super::*;

    const BY_CLIENT: &str = "ix_note_client_id_occurred_at_id";
    const BY_MATTER: &str = "ix_note_matter_id_occurred_at_id";
    const BY_TYPE: &str = "ix_note_type_id";

    fn everything() -> NoteQuery {
        NoteQuery {
            client_id: None,
            include_matter_notes: true,
            matter_id: None,
            type_ids: Vec::new(),
            from: None,
            before: None,
            cursor: None,
            limit: 50,
        }
    }

    /// A later page over a range and two types.
    fn narrowed(query: &NoteQuery) -> NoteQuery {
        let at: UtcInstant = "2026-01-01T00:00:00.000Z".parse().unwrap();
        NoteQuery {
            type_ids: vec![Id::new(), Id::new()],
            from: Some(at),
            before: Some("2026-02-01T00:00:00.000Z".parse().unwrap()),
            cursor: Some(NoteCursor {
                occurred_at: at,
                id: Id::new(),
            }),
            ..query.clone()
        }
    }

    async fn plan(query: &NoteQuery) -> Vec<String> {
        let mut conn = migrated_memory().await;
        plan_of(&mut conn, list_query("EXPLAIN QUERY PLAN ", query)).await
    }

    fn has(plan: &[String], part: &str) -> bool {
        plan.iter().any(|line| line.contains(part))
    }

    #[tokio::test]
    async fn the_list_of_one_owner_reads_its_index_in_order() {
        let matter = NoteQuery {
            matter_id: Some(Id::new()),
            ..everything()
        };
        let client_only = NoteQuery {
            client_id: Some(Id::new()),
            include_matter_notes: false,
            ..everything()
        };
        for (query, index) in [(matter, BY_MATTER), (client_only, BY_CLIENT)] {
            for query in [narrowed(&query), query.clone()] {
                let plan = plan(&query).await;
                assert!(has(&plan, index), "{plan:?}");
                // Nothing is sorted to pick the ids; only the page itself may be, once joined.
                let mut picked = plan.iter().take_while(|line| *line != "SCAN page");
                assert!(!picked.any(|line| line.contains("TEMP B-TREE")), "{plan:?}");
            }
            // A later page seeks to its cursor, not to the end of the range.
            let later = plan(&narrowed(&query)).await;
            assert!(has(&later, "(occurred_at,id)<(?,?)"), "{later:?}");
        }
    }

    #[tokio::test]
    async fn the_list_of_a_client_with_its_matters_reads_both_indexes() {
        let query = NoteQuery {
            client_id: Some(Id::new()),
            ..everything()
        };
        for query in [narrowed(&query), query] {
            let plan = plan(&query).await;
            assert!(has(&plan, BY_CLIENT), "{plan:?}");
            assert!(has(&plan, BY_MATTER), "{plan:?}");
            assert!(!has(&plan, "SCAN n"), "{plan:?}");
        }
    }

    #[tokio::test]
    async fn the_list_by_type_alone_reads_the_index_of_the_types() {
        let query = NoteQuery {
            type_ids: vec![Id::new()],
            ..everything()
        };
        let plan = plan(&query).await;
        assert!(has(&plan, BY_TYPE), "{plan:?}");
    }
}
