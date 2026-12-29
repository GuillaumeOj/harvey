//! SQL of the `person` table (#54). The rules live in `harvey_core::contacts`; these functions only read and write
//! rows, inside the caller's transaction.
//!
//! Text is never folded here: `search_name`, the contact points' `value_key` and the search terms of a
//! [`PersonQuery`] arrive already folded by the caller. User text only reaches SQL as a bound value.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, QueryBuilder, Row, Sqlite, SqliteConnection};

use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::{LocalDate, UtcInstant};

const COLUMNS: &str = "id, civility, first_name, last_name, birth_date, birth_place, nationality, profession, \
                       notes_json, notes_text, search_name, archived_at, created_at, updated_at, created_by, \
                       updated_by";

/// The columns of a list row: never the notes. The email and the phone are the primary one, else the first.
/// `+c.kind`, here and in [`push_filter`], keeps SQLite off `ix_contact_point_kind_value_key`: a subquery on that index
/// reads every email or phone of the database for each person.
const LIST_COLUMNS: &str = "p.id, p.civility, p.first_name, p.last_name, p.profession, p.archived_at, \
    p.created_at, p.updated_at, \
    (SELECT c.value FROM contact_point AS c WHERE c.person_id = p.id AND +c.kind = 'email' \
     ORDER BY c.is_primary DESC, c.position, c.id LIMIT 1) AS email, \
    (SELECT c.value FROM contact_point AS c WHERE c.person_id = p.id AND +c.kind = 'phone' \
     ORDER BY c.is_primary DESC, c.position, c.id LIMIT 1) AS phone";

/// One `person` row. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct PersonRow {
    pub id: Id,
    pub civility: Option<String>,
    pub first_name: Option<String>,
    pub last_name: String,
    pub birth_date: Option<LocalDate>,
    pub birth_place: Option<String>,
    pub nationality: Option<String>,
    pub profession: Option<String>,
    pub notes_json: Option<String>,
    pub notes_text: Option<String>,
    pub search_name: String,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

redacted_debug!(PersonRow { id });

impl PersonRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            civility: row.try_get("civility")?,
            first_name: row.try_get("first_name")?,
            last_name: row.try_get("last_name")?,
            birth_date: row.try_get("birth_date")?,
            birth_place: row.try_get("birth_place")?,
            nationality: row.try_get("nationality")?,
            profession: row.try_get("profession")?,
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
pub struct PersonListRow {
    pub id: Id,
    pub civility: Option<String>,
    pub first_name: Option<String>,
    pub last_name: String,
    pub profession: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub archived_at: Option<UtcInstant>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
}

redacted_debug!(PersonListRow { id });

impl PersonListRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            civility: row.try_get("civility")?,
            first_name: row.try_get("first_name")?,
            last_name: row.try_get("last_name")?,
            profession: row.try_get("profession")?,
            email: row.try_get("email")?,
            phone: row.try_get("phone")?,
            archived_at: row.try_get("archived_at")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
        })
    }
}

/// Which persons a list keeps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Archived {
    #[default]
    Exclude,
    Include,
    Only,
}

/// The column a list is sorted by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PersonSort {
    /// `search_name`, the folded `last_name first_name`.
    #[default]
    Name,
    Created,
    Updated,
}

impl PersonSort {
    const fn column(self) -> &'static str {
        match self {
            Self::Name => "p.search_name",
            Self::Created => "p.created_at",
            Self::Updated => "p.updated_at",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Direction {
    #[default]
    Asc,
    Desc,
}

impl Direction {
    const fn keyword(self) -> &'static str {
        match self {
            Self::Asc => "ASC",
            Self::Desc => "DESC",
        }
    }
}

/// What [`list`] returns. A person matches the search when every word is in `search_name` or in an email key, or
/// when one of `phone_digits` is in a phone key. No word and no digits is no search. `Debug` leaves the search terms out.
#[derive(Clone, PartialEq, Eq)]
pub struct PersonQuery {
    /// Folded search words; empty ones are ignored.
    pub words: Vec<String>,
    /// The query read as one phone number, when it is one: each way to read it. Empty ones are ignored.
    pub phone_digits: Vec<String>,
    pub archived: Archived,
    pub sort: PersonSort,
    pub direction: Direction,
    pub offset: u32,
    pub limit: u32,
}

redacted_debug!(PersonQuery {
    archived,
    sort,
    direction,
    offset,
    limit
});

/// One page, and how many persons match across all pages.
#[derive(Clone, PartialEq, Eq)]
pub struct PersonPage {
    pub rows: Vec<PersonListRow>,
    pub total: i64,
}

redacted_debug!(PersonPage { rows, total });

/// The `WHERE` clause of `query`. Words and digits are searched with `instr`, so no character of theirs is special.
fn push_filter(sql: &mut QueryBuilder<Sqlite>, query: &PersonQuery) {
    sql.push(match query.archived {
        Archived::Exclude => " WHERE p.archived_at IS NULL",
        Archived::Include => " WHERE TRUE",
        Archived::Only => " WHERE p.archived_at IS NOT NULL",
    });
    let words: Vec<&String> = query.words.iter().filter(|w| !w.is_empty()).collect();
    let phones: Vec<&String> = query
        .phone_digits
        .iter()
        .filter(|d| !d.is_empty())
        .collect();
    if words.is_empty() && phones.is_empty() {
        return;
    }
    sql.push(" AND (");
    for (i, word) in words.iter().enumerate() {
        if i > 0 {
            sql.push(" AND ");
        }
        sql.push("(instr(p.search_name, ")
            .push_bind((*word).clone())
            .push(
                ") > 0 OR EXISTS (SELECT 1 FROM contact_point AS c WHERE c.person_id = p.id \
                 AND +c.kind = 'email' AND instr(c.value_key, ",
            )
            .push_bind((*word).clone())
            .push(") > 0))");
    }
    for (i, digits) in phones.into_iter().enumerate() {
        if i > 0 || !words.is_empty() {
            sql.push(" OR ");
        }
        sql.push(
            "EXISTS (SELECT 1 FROM contact_point AS c WHERE c.person_id = p.id AND +c.kind = 'phone' \
             AND instr(c.value_key, ",
        )
        .push_bind(digits.clone())
        .push(") > 0)");
    }
    sql.push(")");
}

/// The page of `query` and the total. Call it in one read transaction so both see the same data. The order ends on
/// `id`, so pages are stable.
///
/// # Errors
///
/// A database error.
pub async fn list(conn: &mut SqliteConnection, query: &PersonQuery) -> Result<PersonPage, DbError> {
    let mut count = QueryBuilder::<Sqlite>::new("SELECT count(*) FROM person AS p");
    push_filter(&mut count, query);
    let total: i64 = count.build_query_scalar().fetch_one(&mut *conn).await?;

    let mut page = QueryBuilder::<Sqlite>::new(format!("SELECT {LIST_COLUMNS} FROM person AS p"));
    push_filter(&mut page, query);
    let (column, direction) = (query.sort.column(), query.direction.keyword());
    page.push(format!(
        " ORDER BY {column} {direction}, p.id {direction} LIMIT "
    ))
    .push_bind(i64::from(query.limit))
    .push(" OFFSET ")
    .push_bind(i64::from(query.offset));
    let rows = page
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(PersonListRow::from_row)
        .collect::<Result<_, _>>()?;
    Ok(PersonPage { rows, total })
}

/// The row `id`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection, id: Id) -> Result<Option<PersonRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM person WHERE id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(PersonRow::from_row)
        .transpose()
}

/// What names a person in a list of references to them. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct PersonName {
    pub id: Id,
    pub first_name: Option<String>,
    pub last_name: String,
    pub archived_at: Option<UtcInstant>,
}

redacted_debug!(PersonName { id });

/// The names of the persons among `ids` that exist, in no order.
///
/// # Errors
///
/// A database error.
pub async fn names(conn: &mut SqliteConnection, ids: &[Id]) -> Result<Vec<PersonName>, DbError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut sql = QueryBuilder::<Sqlite>::new(
        "SELECT id, first_name, last_name, archived_at FROM person WHERE id IN (",
    );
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
            Ok(PersonName {
                id: row.try_get("id")?,
                first_name: row.try_get("first_name")?,
                last_name: row.try_get("last_name")?,
                archived_at: row.try_get("archived_at")?,
            })
        })
        .collect()
}

/// Inserts `row` as is (the caller sets every column).
///
/// # Errors
///
/// A database error, including the table's constraints (`ck_person_*`).
pub async fn insert(conn: &mut SqliteConnection, row: &PersonRow) -> Result<(), DbError> {
    let sql = format!(
        "INSERT INTO person ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(&row.civility)
        .bind(&row.first_name)
        .bind(&row.last_name)
        .bind(row.birth_date)
        .bind(&row.birth_place)
        .bind(&row.nationality)
        .bind(&row.profession)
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
pub async fn update(conn: &mut SqliteConnection, row: &PersonRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE person SET civility = ?, first_name = ?, last_name = ?, birth_date = ?, birth_place = ?, \
         nationality = ?, profession = ?, notes_json = ?, notes_text = ?, search_name = ?, archived_at = ?, \
         updated_at = ?, updated_by = ? WHERE id = ?",
    )
    .bind(&row.civility)
    .bind(&row.first_name)
    .bind(&row.last_name)
    .bind(row.birth_date)
    .bind(&row.birth_place)
    .bind(&row.nationality)
    .bind(&row.profession)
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
    let done = sqlx::query("DELETE FROM person WHERE id = ?")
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
    async fn search_reads_only_the_points_of_each_person() {
        let mut conn = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        for migration in crate::MIGRATIONS {
            sqlx::raw_sql(migration.sql)
                .execute(&mut conn)
                .await
                .unwrap();
        }
        let query = PersonQuery {
            words: vec!["a".into()],
            phone_digits: vec!["123".into()],
            archived: Archived::Exclude,
            sort: PersonSort::Name,
            direction: Direction::Asc,
            offset: 0,
            limit: 100,
        };
        // The two search subqueries, then the email and phone of a list row.
        for columns in ["count(*)", LIST_COLUMNS] {
            let mut sql = QueryBuilder::<Sqlite>::new(format!(
                "EXPLAIN QUERY PLAN SELECT {columns} FROM person AS p"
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
            let by_person = plan
                .iter()
                .filter(|line| line.contains("ix_contact_point_person_id_position (person_id=?)"))
                .count();
            let expected = if columns == LIST_COLUMNS { 4 } else { 2 };
            assert_eq!(by_person, expected, "{plan:?}");
        }
    }
}
