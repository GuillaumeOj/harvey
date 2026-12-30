//! The lookups of the duplicate check (#60). Each starts from a contact-point key or a SIREN, never from a name: the
//! few records found are then read with `person::names` or `company::names` and compared by the caller.

use sqlx::{QueryBuilder, Sqlite, SqliteConnection};

use super::list_query::push_in;
pub use super::owner::OwnerKind;
use crate::error::DbError;
use crate::id::Id;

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
    sql.push_bind(kind.to_owned());
    push_in(&mut sql, "value_key", keys.iter().cloned());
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
    Ok(points_query("", owner, kind, keys)
        .build_query_scalar()
        .fetch_all(conn)
        .await?)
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
    Ok(siren_query("", siren)
        .build_query_scalar()
        .fetch_all(conn)
        .await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repos::list_query::{migrated_memory, plan_of};
    use crate::repos::{company, person};

    #[tokio::test]
    async fn every_lookup_searches_an_index() {
        const EXPLAIN: &str = "EXPLAIN QUERY PLAN ";
        let mut conn = migrated_memory().await;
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
            let plan = plan_of(&mut conn, sql).await;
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
