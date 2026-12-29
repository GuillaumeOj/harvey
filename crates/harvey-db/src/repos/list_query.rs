//! What the lists of persons and companies share. User text only reaches SQL as a bound value: every `&'static str`
//! here is SQL written in this crate.
//!
//! The contact points are aliased `c`, and `owner` is the condition that ties them to the listed row. `+c.kind` keeps
//! SQLite off `ix_contact_point_kind_value_key`: a subquery on that index reads every email or phone of the database
//! for each row of the list.

use sqlx::{QueryBuilder, Sqlite};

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

/// The order and the page. The order ends on `id`, so pages are stable.
pub(super) fn push_page(
    sql: &mut QueryBuilder<Sqlite>,
    alias: &'static str,
    column: &'static str,
    direction: Direction,
    offset: u32,
    limit: u32,
) {
    let direction = direction.keyword();
    sql.push(format!(
        " ORDER BY {column} {direction}, {alias}.id {direction} LIMIT "
    ))
    .push_bind(i64::from(limit))
    .push(" OFFSET ")
    .push_bind(i64::from(offset));
}
