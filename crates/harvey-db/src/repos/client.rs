//! SQL of the `client` table (#57): clients and prospects. The rules live in `harvey_core`; these functions only read
//! and write rows, inside the caller's transaction.
//!
//! Text is never folded here: the search words of a [`ClientQuery`] arrive already folded by the caller. User text
//! only reaches SQL as a bound value.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, QueryBuilder, Row, Sqlite, SqliteConnection};

pub use super::contact_point::Owner;
pub use super::list_query::{Archived, Direction};
use super::list_query::{
    SortKey, Window, fetch_page, non_empty, push_archived, push_in, push_search,
};
use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::{LocalDate, UtcInstant};

const COLUMNS: &str = "id, person_id, company_id, stage, prospect_status_id, client_status_id, lost_reason, \
                       source_id, expected_area_id, first_contact_date, converted_at, short_code, is_professional, \
                       billing_name, billing_address_line1, billing_address_line2, billing_postal_code, \
                       billing_city, billing_country, billing_siren, billing_vat_number, mcp_excluded, archived_at, \
                       created_at, updated_at, created_by, updated_by";

/// One `client` row. `Debug` shows the id and the stage only.
#[derive(Clone, PartialEq, Eq)]
pub struct ClientRow {
    pub id: Id,
    /// The person or the company the record is about.
    pub owner: Owner,
    pub stage: String,
    pub prospect_status_id: Option<Id>,
    pub client_status_id: Option<Id>,
    pub lost_reason: Option<String>,
    pub source_id: Option<Id>,
    pub expected_area_id: Option<Id>,
    pub first_contact_date: Option<LocalDate>,
    pub converted_at: Option<UtcInstant>,
    pub short_code: Option<String>,
    pub is_professional: bool,
    pub billing_name: Option<String>,
    pub billing_address_line1: Option<String>,
    pub billing_address_line2: Option<String>,
    pub billing_postal_code: Option<String>,
    pub billing_city: Option<String>,
    pub billing_country: Option<String>,
    pub billing_siren: Option<String>,
    pub billing_vat_number: Option<String>,
    pub mcp_excluded: bool,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

redacted_debug!(ClientRow { id, stage });

impl ClientRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            owner: Owner::from_row(row)?,
            stage: row.try_get("stage")?,
            prospect_status_id: row.try_get("prospect_status_id")?,
            client_status_id: row.try_get("client_status_id")?,
            lost_reason: row.try_get("lost_reason")?,
            source_id: row.try_get("source_id")?,
            expected_area_id: row.try_get("expected_area_id")?,
            first_contact_date: row.try_get("first_contact_date")?,
            converted_at: row.try_get("converted_at")?,
            short_code: row.try_get("short_code")?,
            is_professional: row.try_get::<i64, _>("is_professional")? != 0,
            billing_name: row.try_get("billing_name")?,
            billing_address_line1: row.try_get("billing_address_line1")?,
            billing_address_line2: row.try_get("billing_address_line2")?,
            billing_postal_code: row.try_get("billing_postal_code")?,
            billing_city: row.try_get("billing_city")?,
            billing_country: row.try_get("billing_country")?,
            billing_siren: row.try_get("billing_siren")?,
            billing_vat_number: row.try_get("billing_vat_number")?,
            mcp_excluded: row.try_get::<i64, _>("mcp_excluded")? != 0,
            archived_at: row.try_get("archived_at")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// A reference-list value as a list row shows it. `Debug` shows the id only: labels are user content.
#[derive(Clone, PartialEq, Eq)]
pub struct RefTagRow {
    pub id: Id,
    pub label: String,
    pub color: String,
    pub semantic: Option<String>,
    pub active: bool,
}

redacted_debug!(RefTagRow { id });

impl RefTagRow {
    /// The value joined under `{prefix}_*`, `None` when the join found none.
    fn from_row(row: &SqliteRow, prefix: &str) -> Result<Option<Self>, DbError> {
        let column = |name: &str| format!("{prefix}_{name}");
        let Some(id) = row.try_get::<Option<Id>, _>(column("id").as_str())? else {
            return Ok(None);
        };
        Ok(Some(Self {
            id,
            label: row.try_get(column("label").as_str())?,
            color: row.try_get(column("color").as_str())?,
            semantic: row.try_get(column("semantic").as_str())?,
            active: row.try_get::<i64, _>(column("active").as_str())? != 0,
        }))
    }
}

/// One row of a [`list`] page. `Debug` shows the id and the stage only.
#[derive(Clone, PartialEq, Eq)]
pub struct ClientListRow {
    pub id: Id,
    pub owner: Owner,
    pub stage: String,
    /// The person's first name; `None` for a company.
    pub first_name: Option<String>,
    /// The person's last name, or the company name.
    pub name: String,
    /// The status of the current stage.
    pub status: RefTagRow,
    pub expected_area: Option<RefTagRow>,
    pub source: Option<RefTagRow>,
    pub first_contact_date: Option<LocalDate>,
    /// The greatest value the activity sources give, as they give it: a UTC instant or a local date.
    pub last_activity: Option<String>,
    pub archived_at: Option<UtcInstant>,
    pub updated_at: UtcInstant,
}

redacted_debug!(ClientListRow { id, stage });

impl ClientListRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            owner: Owner::from_row(row)?,
            stage: row.try_get("stage")?,
            first_name: row.try_get("first_name")?,
            name: row.try_get("name")?,
            // The inner join on the status always finds one (`ck_client_stage_fields`).
            status: RefTagRow::from_row(row, "status")?.ok_or(DbError::RowNotFound)?,
            expected_area: RefTagRow::from_row(row, "area")?,
            source: RefTagRow::from_row(row, "source")?,
            first_contact_date: row.try_get("first_contact_date")?,
            last_activity: row.try_get("last_activity")?,
            archived_at: row.try_get("archived_at")?,
            updated_at: row.try_get("updated_at")?,
        })
    }
}

/// What a list is sorted by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ClientSort {
    /// The contact's `search_name`: a person by last name then first name.
    #[default]
    Name,
    /// Prospects before clients, then the position of the status in its list, then the name.
    Status,
    /// The last activity, then the name. Rows without activity come last in both directions.
    LastActivity,
}

/// The sorted name: `search_name` of the joined contact.
const NAME: SortKey = SortKey::new("coalesce(p.search_name, co.search_name)");

impl ClientSort {
    const fn keys(self) -> &'static [SortKey] {
        // Constants: a call of a `const fn` is not promoted to `'static` on its own.
        const BY_NAME: &[SortKey] = &[NAME];
        // 'prospect' sorts after 'client' as text, hence the comparison. `st.id` keeps two values of one position
        // apart, as `ref_value::list` orders them.
        const BY_STATUS: &[SortKey] = &[
            SortKey::new("(cl.stage = 'client')"),
            SortKey::new("st.position"),
            SortKey::new("st.id"),
            NAME,
        ];
        const BY_LAST_ACTIVITY: &[SortKey] = &[SortKey::nulls_last("last_activity"), NAME];
        match self {
            Self::Name => BY_NAME,
            Self::Status => BY_STATUS,
            Self::LastActivity => BY_LAST_ACTIVITY,
        }
    }
}

/// What [`list`] returns. Every filter that says something must hold. `Debug` leaves the search terms out.
#[derive(Clone, PartialEq, Eq)]
pub struct ClientQuery {
    /// `prospect` or `client`; `None` = both.
    pub stage: Option<String>,
    /// Folded search words, all in the contact's `search_name`; empty ones are ignored.
    pub words: Vec<String>,
    /// The status of the current stage is any of these; empty = all.
    pub status_ids: Vec<Id>,
    /// The semantic of that status is any of these; empty = all.
    pub semantics: Vec<String>,
    /// The expected practice area is any of these; empty = all.
    pub expected_area_ids: Vec<Id>,
    /// About the client record, not its contact.
    pub archived: Archived,
    pub sort: ClientSort,
    pub direction: Direction,
    pub offset: u32,
    pub limit: u32,
    /// SQL scalar subqueries that read the client as `cl.id` and give a UTC instant, a local date or `NULL`. Written
    /// in code (`harvey_core`'s `LAST_ACTIVITY_SOURCES`), never input.
    pub activity_sources: &'static [&'static str],
}

redacted_debug!(ClientQuery {
    stage,
    archived,
    sort,
    direction,
    offset,
    limit
});

/// One page, and how many records match across all pages.
#[derive(Clone, PartialEq, Eq)]
pub struct ClientPage {
    pub rows: Vec<ClientListRow>,
    pub total: i64,
}

redacted_debug!(ClientPage { rows, total });

/// A record with its contact and its values. A record has one contact and one status of its stage, so no join
/// repeats or drops a row.
const FROM: &str = "client AS cl \
    LEFT JOIN person AS p ON p.id = cl.person_id \
    LEFT JOIN company AS co ON co.id = cl.company_id \
    INNER JOIN ref_value AS st \
        ON st.id = iif(cl.stage = 'client', cl.client_status_id, cl.prospect_status_id) \
    LEFT JOIN ref_value AS area ON area.id = cl.expected_area_id \
    LEFT JOIN ref_value AS src ON src.id = cl.source_id";

/// The greatest value of `sources`. `max` of `NULL` and anything is `NULL`, and `max` of one argument is an
/// aggregate: hence the empty texts, which every value is greater than.
fn last_activity(sources: &[&str]) -> String {
    if sources.is_empty() {
        return "NULL".to_owned();
    }
    let values: String = sources
        .iter()
        .map(|source| format!("coalesce(({source}), ''), "))
        .collect();
    format!("nullif(max({values}''), '')")
}

fn list_columns(sources: &[&str]) -> String {
    let tag = |alias: &str, prefix: &str| {
        format!(
            "{alias}.id AS {prefix}_id, {alias}.label AS {prefix}_label, {alias}.color AS {prefix}_color, \
             {alias}.semantic AS {prefix}_semantic, {alias}.active AS {prefix}_active"
        )
    };
    format!(
        "cl.id, cl.person_id, cl.company_id, cl.stage, p.first_name, coalesce(p.last_name, co.name) AS name, \
         cl.first_contact_date, cl.archived_at, cl.updated_at, {}, {}, {}, {} AS last_activity",
        tag("st", "status"),
        tag("area", "area"),
        tag("src", "source"),
        last_activity(sources)
    )
}

/// The `WHERE` clause of `query`. Words are searched with `instr`, so no character of theirs is special.
fn push_filter(sql: &mut QueryBuilder<Sqlite>, query: &ClientQuery) {
    push_archived(sql, "cl", query.archived);
    if let Some(stage) = &query.stage {
        sql.push(" AND cl.stage = ").push_bind(stage.clone());
    }
    push_in(sql, "st.id", query.status_ids.iter().copied());
    push_in(sql, "st.semantic", query.semantics.iter().cloned());
    push_in(
        sql,
        "cl.expected_area_id",
        query.expected_area_ids.iter().copied(),
    );
    push_search(
        sql,
        &non_empty(&query.words),
        &[] as &[()],
        |sql, word| {
            sql.push("instr(coalesce(p.search_name, co.search_name), ")
                .push_bind(word.to_owned())
                .push(") > 0");
        },
        |_, ()| {},
    );
}

/// The page of `query` and the total. Call it in one read transaction so both see the same data. The order ends on
/// `id`, so pages are stable.
///
/// # Errors
///
/// A database error.
pub async fn list(conn: &mut SqliteConnection, query: &ClientQuery) -> Result<ClientPage, DbError> {
    let (rows, total) = fetch_page(
        conn,
        FROM,
        "cl.id",
        &list_columns(query.activity_sources),
        |sql| push_filter(sql, query),
        Window {
            keys: query.sort.keys(),
            direction: query.direction,
            offset: query.offset,
            limit: query.limit,
        },
        ClientListRow::from_row,
    )
    .await?;
    Ok(ClientPage { rows, total })
}

/// The row `id`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection, id: Id) -> Result<Option<ClientRow>, DbError> {
    get_by(conn, "id", id).await
}

/// The record of the person or company `owner`, if it has one.
///
/// # Errors
///
/// A database error.
pub async fn get_by_owner(
    conn: &mut SqliteConnection,
    owner: Owner,
) -> Result<Option<ClientRow>, DbError> {
    let (column, id) = owner.column();
    get_by(conn, column, id).await
}

async fn get_by(
    conn: &mut SqliteConnection,
    column: &'static str,
    id: Id,
) -> Result<Option<ClientRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM client WHERE {column} = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(ClientRow::from_row)
        .transpose()
}

/// Whether there is any record, archived ones included.
///
/// # Errors
///
/// A database error.
pub async fn any(conn: &mut SqliteConnection) -> Result<bool, DbError> {
    Ok(sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM client)")
        .fetch_one(conn)
        .await?)
}

/// Inserts `row` as is (the caller sets every column).
///
/// # Errors
///
/// A database error, including the table's constraints (`ck_client_*`, `ux_client_*`, `ref.wrong_list`).
pub async fn insert(conn: &mut SqliteConnection, row: &ClientRow) -> Result<(), DbError> {
    let (person_id, company_id) = row.owner.ids();
    let sql = format!(
        "INSERT INTO client ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \
         ?, ?, ?, ?, ?)"
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(person_id)
        .bind(company_id)
        .bind(&row.stage)
        .bind(row.prospect_status_id)
        .bind(row.client_status_id)
        .bind(&row.lost_reason)
        .bind(row.source_id)
        .bind(row.expected_area_id)
        .bind(row.first_contact_date)
        .bind(row.converted_at)
        .bind(&row.short_code)
        .bind(i64::from(row.is_professional))
        .bind(&row.billing_name)
        .bind(&row.billing_address_line1)
        .bind(&row.billing_address_line2)
        .bind(&row.billing_postal_code)
        .bind(&row.billing_city)
        .bind(&row.billing_country)
        .bind(&row.billing_siren)
        .bind(&row.billing_vat_number)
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

/// Writes every column of `row` but `id`, the contact and `created_*` to the row with its id.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when no row has that id; a database error, including the table's constraints.
pub async fn update(conn: &mut SqliteConnection, row: &ClientRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE client SET stage = ?, prospect_status_id = ?, client_status_id = ?, lost_reason = ?, \
         source_id = ?, expected_area_id = ?, first_contact_date = ?, converted_at = ?, short_code = ?, \
         is_professional = ?, billing_name = ?, billing_address_line1 = ?, billing_address_line2 = ?, \
         billing_postal_code = ?, billing_city = ?, billing_country = ?, billing_siren = ?, \
         billing_vat_number = ?, mcp_excluded = ?, archived_at = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    )
    .bind(&row.stage)
    .bind(row.prospect_status_id)
    .bind(row.client_status_id)
    .bind(&row.lost_reason)
    .bind(row.source_id)
    .bind(row.expected_area_id)
    .bind(row.first_contact_date)
    .bind(row.converted_at)
    .bind(&row.short_code)
    .bind(i64::from(row.is_professional))
    .bind(&row.billing_name)
    .bind(&row.billing_address_line1)
    .bind(&row.billing_address_line2)
    .bind(&row.billing_postal_code)
    .bind(&row.billing_city)
    .bind(&row.billing_country)
    .bind(&row.billing_siren)
    .bind(&row.billing_vat_number)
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

/// Deletes the row `id`. Returns whether a row went.
///
/// # Errors
///
/// A database error, including a referencing column's `ON DELETE RESTRICT` (`SQLITE_CONSTRAINT_FOREIGNKEY`).
pub async fn delete(conn: &mut SqliteConnection, id: Id) -> Result<bool, DbError> {
    let done = sqlx::query("DELETE FROM client WHERE id = ?")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_activity_is_the_greatest_of_the_sources() {
        assert_eq!(last_activity(&[]), "NULL");
        assert_eq!(
            last_activity(&["SELECT 1", "SELECT 2"]),
            "nullif(max(coalesce((SELECT 1), ''), coalesce((SELECT 2), ''), ''), '')"
        );
    }
}
