//! What the lists of persons, companies and clients share. User text only reaches SQL as a bound value: every
//! `&'static str` here is SQL written in this crate.
//!
//! The contact points are aliased `c`, and `owner` is the condition that ties them to the listed row. `+c.kind` keeps
//! SQLite off `ix_contact_point_kind_value_key`: a subquery on that index reads every email or phone of the database
//! for each row of the list.

use sqlx::sqlite::SqliteRow;
use sqlx::{QueryBuilder, Sqlite, SqliteConnection};

use crate::error::DbError;

/// Which rows a list keeps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Archived {
    #[default]
    Exclude,
    Include,
    Only,
}

/// The direction of a sort.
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

/// The `WHERE` that opens the filter of the table `alias`.
pub(super) fn push_archived(
    sql: &mut QueryBuilder<Sqlite>,
    alias: &'static str,
    archived: Archived,
) {
    match archived {
        Archived::Exclude => sql.push(" WHERE ").push(alias).push(".archived_at IS NULL"),
        Archived::Include => sql.push(" WHERE TRUE"),
        Archived::Only => sql
            .push(" WHERE ")
            .push(alias)
            .push(".archived_at IS NOT NULL"),
    };
}

/// The terms of `terms` that say something.
pub(super) fn non_empty(terms: &[String]) -> Vec<&str> {
    terms
        .iter()
        .map(String::as_str)
        .filter(|term| !term.is_empty())
        .collect()
}

/// Adds the search to the filter: every one of `words`, or any of `alternatives` (the query read as one number).
/// Nothing when both are empty. Each closure pushes one parenthesised or atomic condition.
pub(super) fn push_search<'a, T: Copy>(
    sql: &mut QueryBuilder<Sqlite>,
    words: &[&'a str],
    alternatives: &[T],
    word: impl Fn(&mut QueryBuilder<Sqlite>, &'a str),
    alternative: impl Fn(&mut QueryBuilder<Sqlite>, T),
) {
    if words.is_empty() && alternatives.is_empty() {
        return;
    }
    sql.push(" AND (");
    for (i, &term) in words.iter().enumerate() {
        if i > 0 {
            sql.push(" AND ");
        }
        word(sql, term);
    }
    for (i, &term) in alternatives.iter().enumerate() {
        if i > 0 || !words.is_empty() {
            sql.push(" OR ");
        }
        alternative(sql, term);
    }
    sql.push(")");
}

/// Whether a point of `kind` of the row has `term` in its key.
pub(super) fn push_point_match(
    sql: &mut QueryBuilder<Sqlite>,
    owner: &'static str,
    kind: &'static str,
    term: &str,
) {
    sql.push("EXISTS (SELECT 1 FROM contact_point AS c WHERE ")
        .push(owner)
        .push(" AND +c.kind = '")
        .push(kind)
        .push("' AND instr(c.value_key, ")
        .push_bind(term.to_owned())
        .push(") > 0)");
}

/// The list column `kind`: the value of the primary point of that kind, else of the first.
pub(super) fn point_column(owner: &'static str, kind: &'static str) -> String {
    format!(
        "(SELECT c.value FROM contact_point AS c WHERE {owner} AND +c.kind = '{kind}' \
         ORDER BY c.is_primary DESC, c.position, c.id LIMIT 1) AS {kind}"
    )
}

/// Adds ` AND {column} IN (…)` to the filter; nothing when `values` is empty.
pub(super) fn push_in<T>(
    sql: &mut QueryBuilder<Sqlite>,
    column: &'static str,
    values: impl IntoIterator<Item = T>,
) where
    T: for<'q> sqlx::Encode<'q, Sqlite> + sqlx::Type<Sqlite> + 'static,
{
    let mut values = values.into_iter().peekable();
    if values.peek().is_none() {
        return;
    }
    sql.push(" AND ").push(column).push(" IN (");
    let mut list = sql.separated(", ");
    for value in values {
        list.push_bind(value);
    }
    sql.push(")");
}

/// A sorted column.
#[derive(Clone, Copy)]
pub(super) struct SortKey {
    pub column: &'static str,
    /// Rows without a value come last in both directions. Only for a column that can be `NULL`: on any other it
    /// would keep SQLite from reading the order from an index.
    pub nulls_last: bool,
}

impl SortKey {
    pub(super) const fn new(column: &'static str) -> Self {
        Self {
            column,
            nulls_last: false,
        }
    }

    pub(super) const fn nulls_last(column: &'static str) -> Self {
        Self {
            column,
            nulls_last: true,
        }
    }
}

/// Where a page sits in the sorted matches.
#[derive(Clone, Copy)]
pub(super) struct Window<'a> {
    /// The sorted columns, the most significant first. The row's id breaks the last tie.
    pub keys: &'a [SortKey],
    /// Applies to every key and to the id.
    pub direction: Direction,
    pub offset: u32,
    pub limit: u32,
}

/// The rows of one page of `from` (a table with its alias and joins), and how many match `filter` across all pages.
/// The order ends on `id`, the listed row's, so pages are stable.
pub(super) async fn fetch_page<R>(
    conn: &mut SqliteConnection,
    from: &str,
    id: &'static str,
    columns: &str,
    filter: impl Fn(&mut QueryBuilder<Sqlite>),
    window: Window<'_>,
    from_row: fn(&SqliteRow) -> Result<R, DbError>,
) -> Result<(Vec<R>, i64), DbError> {
    let mut count = QueryBuilder::<Sqlite>::new(format!("SELECT count(*) FROM {from}"));
    filter(&mut count);
    let total: i64 = count.build_query_scalar().fetch_one(&mut *conn).await?;

    let mut page = QueryBuilder::<Sqlite>::new(format!("SELECT {columns} FROM {from}"));
    filter(&mut page);
    let direction = window.direction.keyword();
    page.push(" ORDER BY ");
    for key in window.keys {
        page.push(key.column).push(" ").push(direction);
        if key.nulls_last {
            page.push(" NULLS LAST");
        }
        page.push(", ");
    }
    page.push(format!("{id} {direction} LIMIT "))
        .push_bind(i64::from(window.limit))
        .push(" OFFSET ")
        .push_bind(i64::from(window.offset));
    let rows = page
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(from_row)
        .collect::<Result<_, _>>()?;
    Ok((rows, total))
}

/// A connection to a database in memory, on the latest schema.
#[cfg(test)]
pub(super) async fn migrated_memory() -> SqliteConnection {
    use sqlx::Connection;

    let mut conn = SqliteConnection::connect("sqlite::memory:").await.unwrap();
    for migration in crate::MIGRATIONS {
        sqlx::raw_sql(migration.sql)
            .execute(&mut conn)
            .await
            .unwrap();
    }
    conn
}

/// The steps of the plan of `sql`, an `EXPLAIN QUERY PLAN` statement.
#[cfg(test)]
pub(super) async fn plan_of(
    conn: &mut SqliteConnection,
    mut sql: QueryBuilder<Sqlite>,
) -> Vec<String> {
    use sqlx::Row;

    sql.build()
        .fetch_all(conn)
        .await
        .unwrap()
        .iter()
        .map(|row| row.get("detail"))
        .collect()
}

/// How many steps of the plan of `SELECT {columns} FROM {from}` with `filter`, on the latest schema, use `index`;
/// and the plan.
#[cfg(test)]
pub(super) async fn plan_uses(
    columns: &str,
    from: &str,
    filter: impl Fn(&mut QueryBuilder<Sqlite>),
    index: &str,
) -> (usize, Vec<String>) {
    let mut conn = migrated_memory().await;
    let mut sql =
        QueryBuilder::<Sqlite>::new(format!("EXPLAIN QUERY PLAN SELECT {columns} FROM {from}"));
    filter(&mut sql);
    let plan = plan_of(&mut conn, sql).await;
    let uses = plan.iter().filter(|line| line.contains(index)).count();
    (uses, plan)
}
