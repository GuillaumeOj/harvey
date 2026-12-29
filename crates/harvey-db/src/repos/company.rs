//! SQL of the `company` table (#55). The rules live in `harvey_core::contacts`; these functions only read and write
//! rows, inside the caller's transaction.
//!
//! Text is never folded here: `search_name`, the contact points' `value_key` and the search terms of a
//! [`CompanyQuery`] arrive already prepared by the caller. User text only reaches SQL as a bound value.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, QueryBuilder, Row, Sqlite, SqliteConnection};

pub use super::list_query::{Archived, Direction};
use super::list_query::{
    non_empty, point_column, push_archived, push_page, push_point_match, push_search,
};
use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::UtcInstant;

/// The label of a company's registered address, a contact point of kind `address`: the one definition of the text.
pub const REGISTERED_ADDRESS_LABEL: &str = "Siège social";

/// The fewest digits a search word needs to be looked for in the SIREN and the SIRET.
const MIN_IDENTIFIER_DIGITS: usize = 3;

const COLUMNS: &str = "id, name, legal_form, siren, siret, vat_number, website, notes_json, notes_text, \
                       search_name, archived_at, created_at, updated_at, created_by, updated_by";

/// How a contact-point subquery finds the points of the company `co`.
const OWNER: &str = "c.company_id = co.id";

/// The columns of a list row: never the notes. The city is that of the registered address, the first by position when
/// there are two; else of the primary address, else of the first. The email and the phone are the primary one, else
/// the first.
fn list_columns() -> String {
    let registered = format!("c.label IS '{REGISTERED_ADDRESS_LABEL}'");
    format!(
        "co.id, co.name, co.legal_form, co.siren, co.archived_at, co.created_at, co.updated_at, \
         (SELECT c.city FROM contact_point AS c WHERE {OWNER} AND +c.kind = 'address' \
          ORDER BY {registered} DESC, iif({registered}, 0, c.is_primary) DESC, c.position, c.id LIMIT 1) AS city, \
         {}, {}",
        point_column(OWNER, "email"),
        point_column(OWNER, "phone")
    )
}

/// One `company` row. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct CompanyRow {
    pub id: Id,
    pub name: String,
    pub legal_form: Option<String>,
    pub siren: Option<String>,
    pub siret: Option<String>,
    pub vat_number: Option<String>,
    pub website: Option<String>,
    pub notes_json: Option<String>,
    pub notes_text: Option<String>,
    pub search_name: String,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

redacted_debug!(CompanyRow { id });

impl CompanyRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            name: row.try_get("name")?,
            legal_form: row.try_get("legal_form")?,
            siren: row.try_get("siren")?,
            siret: row.try_get("siret")?,
            vat_number: row.try_get("vat_number")?,
            website: row.try_get("website")?,
            notes_json: row.try_get("notes_json")?,
            notes_text: row.try_get("notes_text")?,
            search_name: row.try_get("search_name")?,
            archived_at: row.try_get("archived_at")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// One row of a [`list`] page. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct CompanyListRow {
    pub id: Id,
    pub name: String,
    pub legal_form: Option<String>,
    pub siren: Option<String>,
    pub city: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
}

redacted_debug!(CompanyListRow { id });

impl CompanyListRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            name: row.try_get("name")?,
            legal_form: row.try_get("legal_form")?,
            siren: row.try_get("siren")?,
            city: row.try_get("city")?,
            email: row.try_get("email")?,
            phone: row.try_get("phone")?,
            archived_at: row.try_get("archived_at")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
        })
    }
}

/// The column a list is sorted by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum CompanySort {
    /// `search_name`, the folded name.
    #[default]
    Name,
    Created,
    Updated,
}

impl CompanySort {
    const fn column(self) -> &'static str {
        match self {
            Self::Name => "co.search_name",
            Self::Created => "co.created_at",
            Self::Updated => "co.updated_at",
        }
    }
}

/// What [`list`] returns. A company matches the search when every word is in `search_name`, in an email key or, for a
/// word of at least 3 digits, in the SIREN or the SIRET; or when one of `phone_digits` is in a phone key; or when
/// `number` is in the SIREN or the SIRET. No term is no search. `Debug` leaves the search terms and the legal forms
/// out.
#[derive(Clone, PartialEq, Eq)]
pub struct CompanyQuery {
    /// Folded search words; empty ones are ignored.
    pub words: Vec<String>,
    /// The query read as one phone number, when it is one: each way to read it. Empty ones are ignored.
    pub phone_digits: Vec<String>,
    /// The query read as one SIREN or SIRET number, or a part of one, without spaces. Empty is ignored.
    pub number: Option<String>,
    /// Companies of any of these legal forms, ASCII case ignored; empty = all.
    pub legal_forms: Vec<String>,
    pub archived: Archived,
    pub sort: CompanySort,
    pub direction: Direction,
    pub offset: u32,
    pub limit: u32,
}

redacted_debug!(CompanyQuery {
    archived,
    sort,
    direction,
    offset,
    limit
});

/// One page, and how many companies match across all pages.
#[derive(Clone, PartialEq, Eq)]
pub struct CompanyPage {
    pub rows: Vec<CompanyListRow>,
    pub total: i64,
}

redacted_debug!(CompanyPage { rows, total });

/// What a search can match besides all of its words.
#[derive(Clone, Copy)]
enum WholeQuery<'a> {
    Phone(&'a str),
    Identifier(&'a str),
}

/// Whether `term` is in the SIREN or the SIRET: two conditions joined by `OR`.
fn push_identifier_match(sql: &mut QueryBuilder<Sqlite>, term: &str) {
    sql.push("instr(co.siren, ")
        .push_bind(term.to_owned())
        .push(") > 0 OR instr(co.siret, ")
        .push_bind(term.to_owned())
        .push(") > 0");
}

/// The `WHERE` clause of `query`. Every term is searched with `instr`, so no character of theirs is special.
fn push_filter(sql: &mut QueryBuilder<Sqlite>, query: &CompanyQuery) {
    push_archived(sql, "co", query.archived);
    if !query.legal_forms.is_empty() {
        sql.push(" AND co.legal_form COLLATE NOCASE IN (");
        let mut forms = sql.separated(", ");
        for form in &query.legal_forms {
            forms.push_bind(form.clone());
        }
        sql.push(")");
    }
    let whole: Vec<WholeQuery> = non_empty(&query.phone_digits)
        .into_iter()
        .map(WholeQuery::Phone)
        .chain(
            query
                .number
                .as_deref()
                .filter(|number| !number.is_empty())
                .map(WholeQuery::Identifier),
        )
        .collect();
    push_search(
        sql,
        &non_empty(&query.words),
        &whole,
        |sql, word| {
            sql.push("(instr(co.search_name, ")
                .push_bind(word.to_owned())
                .push(") > 0 OR ");
            push_point_match(sql, OWNER, "email", word);
            if word.len() >= MIN_IDENTIFIER_DIGITS && word.bytes().all(|b| b.is_ascii_digit()) {
                sql.push(" OR ");
                push_identifier_match(sql, word);
            }
            sql.push(")");
        },
        |sql, whole| match whole {
            WholeQuery::Phone(digits) => push_point_match(sql, OWNER, "phone", digits),
            WholeQuery::Identifier(number) => push_identifier_match(sql, number),
        },
    );
}

/// The page of `query` and the total. Call it in one read transaction so both see the same data. The order ends on
/// `id`, so pages are stable.
///
/// # Errors
///
/// A database error.
pub async fn list(
    conn: &mut SqliteConnection,
    query: &CompanyQuery,
) -> Result<CompanyPage, DbError> {
    let mut count = QueryBuilder::<Sqlite>::new("SELECT count(*) FROM company AS co");
    push_filter(&mut count, query);
    let total: i64 = count.build_query_scalar().fetch_one(&mut *conn).await?;

    let columns = list_columns();
    let mut page = QueryBuilder::<Sqlite>::new(format!("SELECT {columns} FROM company AS co"));
    push_filter(&mut page, query);
    push_page(
        &mut page,
        "co",
        query.sort.column(),
        query.direction,
        query.offset,
        query.limit,
    );
    let rows = page
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(CompanyListRow::from_row)
        .collect::<Result<_, _>>()?;
    Ok(CompanyPage { rows, total })
}

/// The row `id`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection, id: Id) -> Result<Option<CompanyRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM company WHERE id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(CompanyRow::from_row)
        .transpose()
}

/// What names a company in a list of references to it. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct CompanyName {
    pub id: Id,
    pub name: String,
    pub archived_at: Option<UtcInstant>,
}

redacted_debug!(CompanyName { id });

/// The names of the companies among `ids` that exist, in no order.
///
/// # Errors
///
/// A database error.
pub async fn names(conn: &mut SqliteConnection, ids: &[Id]) -> Result<Vec<CompanyName>, DbError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut sql =
        QueryBuilder::<Sqlite>::new("SELECT id, name, archived_at FROM company WHERE id IN (");
    let mut list = sql.separated(", ");
    for id in ids {
        list.push_bind(*id);
    }
    sql.push(")");
    sql.build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| {
            Ok(CompanyName {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                archived_at: row.try_get("archived_at")?,
            })
        })
        .collect()
}

/// Inserts `row` as is (the caller sets every column).
///
/// # Errors
///
/// A database error, including the table's constraints (`ck_company_*`).
pub async fn insert(conn: &mut SqliteConnection, row: &CompanyRow) -> Result<(), DbError> {
    let sql = format!(
        "INSERT INTO company ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(&row.name)
        .bind(&row.legal_form)
        .bind(&row.siren)
        .bind(&row.siret)
        .bind(&row.vat_number)
        .bind(&row.website)
        .bind(&row.notes_json)
        .bind(&row.notes_text)
        .bind(&row.search_name)
        .bind(row.archived_at)
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Writes every column of `row` but `id` and `created_*` to the row with its id.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when no row has that id; a database error, including the table's constraints.
pub async fn update(conn: &mut SqliteConnection, row: &CompanyRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE company SET name = ?, legal_form = ?, siren = ?, siret = ?, vat_number = ?, website = ?, \
         notes_json = ?, notes_text = ?, search_name = ?, archived_at = ?, updated_at = ?, updated_by = ? \
         WHERE id = ?",
    )
    .bind(&row.name)
    .bind(&row.legal_form)
    .bind(&row.siren)
    .bind(&row.siret)
    .bind(&row.vat_number)
    .bind(&row.website)
    .bind(&row.notes_json)
    .bind(&row.notes_text)
    .bind(&row.search_name)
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
    let done = sqlx::query("DELETE FROM company WHERE id = ?")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() > 0)
}

#[cfg(test)]
mod tests {
    use sqlx::Connection;

    use super::*;

    #[tokio::test]
    async fn search_reads_only_the_points_of_each_company() {
        let mut conn = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        for migration in crate::MIGRATIONS {
            sqlx::raw_sql(migration.sql)
                .execute(&mut conn)
                .await
                .unwrap();
        }
        let query = CompanyQuery {
            words: vec!["123".into()],
            phone_digits: vec!["123".into()],
            number: Some("123".into()),
            legal_forms: vec!["SAS".into()],
            archived: Archived::Exclude,
            sort: CompanySort::Name,
            direction: Direction::Asc,
            offset: 0,
            limit: 100,
        };
        // The two search subqueries, then the city, email and phone of a list row.
        let list_columns = list_columns();
        for columns in ["count(*)", &list_columns] {
            let mut sql = QueryBuilder::<Sqlite>::new(format!(
                "EXPLAIN QUERY PLAN SELECT {columns} FROM company AS co"
            ));
            push_filter(&mut sql, &query);
            let plan: Vec<String> = sql
                .build()
                .fetch_all(&mut conn)
                .await
                .unwrap()
                .iter()
                .map(|row| row.get("detail"))
                .collect();
            let by_company = plan
                .iter()
                .filter(|line| line.contains("ix_contact_point_company_id_position (company_id=?)"))
                .count();
            let expected = if columns == list_columns { 5 } else { 2 };
            assert_eq!(by_company, expected, "{plan:?}");
        }
    }
}
