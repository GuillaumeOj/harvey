//! The lookups of the duplicate check (#60). Each starts from a contact-point key or a SIREN, never from a name: the
//! few records found are then read with `person::names` or `company::names` and compared by the caller.

use sqlx::{QueryBuilder, Row, Sqlite, SqliteConnection};

use crate::error::DbError;
use crate::id::Id;

/// Which records own the points looked up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OwnerKind {
    Person,
    Company,
}

impl OwnerKind {
    const fn column(self) -> &'static str {
        match self {
            Self::Person => "person_id",
            Self::Company => "company_id",
        }
    }
}

/// The statement of [`point_owners`], after `prefix`. The `+` keeps the owner test from choosing the index.
fn points_query(
    prefix: &str,
    owner: OwnerKind,
    kind: &str,
    keys: &[String],
) -> QueryBuilder<Sqlite> {
    let column = owner.column();
    let mut sql = QueryBuilder::<Sqlite>::new(format!(
        "{prefix}SELECT {column} FROM contact_point WHERE +{column} IS NOT NULL AND kind = "
    ));
    sql.push_bind(kind.to_owned()).push(" AND value_key IN (");
    let mut list = sql.separated(", ");
    for key in keys {
        list.push_bind(key.clone());
    }
    sql.push(")");
    sql
}

/// The owners of kind `owner` of the points of `kind` (`email` or `phone`) whose `value_key` is one of `keys`, once per
/// such point, in no order. No key, no read.
///
/// # Errors
///
/// A database error.
pub async fn point_owners(
    conn: &mut SqliteConnection,
    owner: OwnerKind,
    kind: &str,
    keys: &[String],
) -> Result<Vec<Id>, DbError> {
    if keys.is_empty() {
        return Ok(Vec::new());
    }
    points_query("", owner, kind, keys)
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| Ok(row.try_get(0)?))
        .collect()
}

/// The statement of [`companies_with_siren`], after `prefix`. A SIRET starts with its SIREN: `:` follows `9`, so the
/// range holds every SIRET of `siren` and no other.
fn siren_query(prefix: &str, siren: &str) -> QueryBuilder<Sqlite> {
    let mut sql =
        QueryBuilder::<Sqlite>::new(format!("{prefix}SELECT id FROM company WHERE siren = "));
    sql.push_bind(siren.to_owned())
        .push(" UNION SELECT id FROM company WHERE siret >= ")
        .push_bind(siren.to_owned())
        .push(" AND siret < ")
        .push_bind(format!("{siren}:"));
    sql
}

/// The companies whose SIREN, or the first 9 digits of whose SIRET, is `siren` (9 digits), in no order.
///
/// # Errors
///
/// A database error.
pub async fn companies_with_siren(
    conn: &mut SqliteConnection,
    siren: &str,
) -> Result<Vec<Id>, DbError> {
    siren_query("", siren)
        .build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| Ok(row.try_get(0)?))
        .collect()
}

#[cfg(test)]
mod tests {
    use sqlx::Connection;

    use super::*;
    use crate::repos::{company, person};

    async fn plan(conn: &mut SqliteConnection, mut sql: QueryBuilder<Sqlite>) -> Vec<String> {
        sql.build()
            .fetch_all(conn)
            .await
            .unwrap()
            .iter()
            .map(|row| row.get("detail"))
            .collect()
    }

    #[tokio::test]
    async fn every_lookup_searches_an_index() {
        const EXPLAIN: &str = "EXPLAIN QUERY PLAN ";
        let mut conn = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        for migration in crate::MIGRATIONS {
            sqlx::raw_sql(migration.sql)
                .execute(&mut conn)
                .await
                .unwrap();
        }
        let keys = ["a".to_owned(), "b".to_owned()];
        let ids = [Id::new(), Id::new()];
        let by_key = "ix_contact_point_kind_value_key";
        let cases = [
            (
                points_query(EXPLAIN, OwnerKind::Person, "email", &keys),
                vec![by_key],
            ),
            (
                points_query(EXPLAIN, OwnerKind::Company, "phone", &keys),
                vec![by_key],
            ),
            (
                siren_query(EXPLAIN, "732829320"),
                vec!["ix_company_siren", "ix_company_siret"],
            ),
            (
                person::names_query(EXPLAIN, &ids),
                vec!["sqlite_autoindex_person_1"],
            ),
            (
                company::names_query(EXPLAIN, &ids),
                vec!["sqlite_autoindex_company_1"],
            ),
        ];
        for (sql, indexes) in cases {
            let plan = plan(&mut conn, sql).await;
            for index in indexes {
                assert!(
                    plan.iter()
                        .any(|line| line.starts_with("SEARCH ") && line.contains(index)),
                    "{index}: {plan:?}"
                );
            }
            for table in ["person", "company", "contact_point"] {
                let scan = format!("SCAN {table}");
                assert!(!plan.iter().any(|line| line.starts_with(&scan)), "{plan:?}");
            }
        }
    }
}
