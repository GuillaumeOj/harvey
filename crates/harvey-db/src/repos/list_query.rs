//! What the lists of persons and companies share. User text only reaches SQL as a bound value: every `&'static str`
//! here is SQL written in this crate.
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

/// Where a page sits in the sorted matches.
#[derive(Clone, Copy)]
pub(super) struct Window {
    /// The sorted column.
    pub column: &'static str,
    pub direction: Direction,
    pub offset: u32,
    pub limit: u32,
}

/// The rows of one page of `table` (aliased `alias`), and how many match `filter` across all pages. The order ends on
/// `id`, so pages are stable.
pub(super) async fn fetch_page<R>(
    conn: &mut SqliteConnection,
    table: &'static str,
    alias: &'static str,
    columns: &str,
    filter: impl Fn(&mut QueryBuilder<Sqlite>),
    window: Window,
    from_row: fn(&SqliteRow) -> Result<R, DbError>,
) -> Result<(Vec<R>, i64), DbError> {
    let mut count = QueryBuilder::<Sqlite>::new(format!("SELECT count(*) FROM {table} AS {alias}"));
    filter(&mut count);
    let total: i64 = count.build_query_scalar().fetch_one(&mut *conn).await?;

    let mut page = QueryBuilder::<Sqlite>::new(format!("SELECT {columns} FROM {table} AS {alias}"));
    filter(&mut page);
    let (column, direction) = (window.column, window.direction.keyword());
    page.push(format!(
        " ORDER BY {column} {direction}, {alias}.id {direction} LIMIT "
    ))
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

/// How many steps of the plan of `SELECT {columns} FROM {from}` with `filter`, on the latest schema, use `index`;
/// and the plan.
#[cfg(test)]
pub(super) async fn plan_uses(
    columns: &str,
    from: &str,
    filter: impl Fn(&mut QueryBuilder<Sqlite>),
    index: &str,
) -> (usize, Vec<String>) {
    use sqlx::{Connection, Row};

    let mut conn = SqliteConnection::connect("sqlite::memory:").await.unwrap();
    for migration in crate::MIGRATIONS {
        sqlx::raw_sql(migration.sql)
            .execute(&mut conn)
            .await
            .unwrap();
    }
    let mut sql =
        QueryBuilder::<Sqlite>::new(format!("EXPLAIN QUERY PLAN SELECT {columns} FROM {from}"));
    filter(&mut sql);
    let plan: Vec<String> = sql
        .build()
        .fetch_all(&mut conn)
        .await
        .unwrap()
        .iter()
        .map(|row| row.get("detail"))
        .collect();
    let uses = plan.iter().filter(|line| line.contains(index)).count();
    (uses, plan)
}
