//! SQL of the `person_company` table (#56), the affiliations of persons with companies. The rules live in
//! `harvey_core::contacts`; these functions only read and write rows, inside the caller's transaction.
//!
//! An [`Owner`] names one side of the links: a person or a company.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, QueryBuilder, Row, Sqlite, SqliteConnection};

use super::company::CompanyName;
pub use super::contact_point::Owner;
use super::person::PersonName;
use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::{LocalDate, UtcInstant};

const COLUMNS: &str = "id, person_id, company_id, role_id, start_date, end_date, is_primary_contact, created_at, \
                       updated_at, created_by, updated_by";

/// One `person_company` row. `Debug` shows the ids only.
#[derive(Clone, PartialEq, Eq)]
pub struct PersonCompanyRow {
    pub id: Id,
    pub person_id: Id,
    pub company_id: Id,
    pub role_id: Id,
    pub start_date: Option<LocalDate>,
    /// The last day of the link, included.
    pub end_date: Option<LocalDate>,
    pub is_primary_contact: bool,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

redacted_debug!(PersonCompanyRow {
    id,
    person_id,
    company_id,
    role_id
});

impl PersonCompanyRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            person_id: row.try_get("person_id")?,
            company_id: row.try_get("company_id")?,
            role_id: row.try_get("role_id")?,
            start_date: row.try_get("start_date")?,
            end_date: row.try_get("end_date")?,
            is_primary_contact: row.try_get::<i64, _>("is_primary_contact")? != 0,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// The role of a link, as its `ref_value` row has it. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq)]
pub struct AffiliationRoleRow {
    pub id: Id,
    pub label: String,
    pub color: String,
    pub active: bool,
}

redacted_debug!(AffiliationRoleRow { id });

/// A link with what names its two sides and its role. `Debug` shows the ids only.
#[derive(Clone, PartialEq, Eq)]
pub struct AffiliationDetailRow {
    pub link: PersonCompanyRow,
    pub person: PersonName,
    pub company: CompanyName,
    pub role: AffiliationRoleRow,
}

redacted_debug!(AffiliationDetailRow {
    link,
    person,
    company,
    role
});

impl AffiliationDetailRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        let link = PersonCompanyRow::from_row(row)?;
        Ok(Self {
            person: PersonName {
                id: link.person_id,
                first_name: row.try_get("first_name")?,
                last_name: row.try_get("last_name")?,
                archived_at: row.try_get("person_archived_at")?,
            },
            company: CompanyName {
                id: link.company_id,
                name: row.try_get("name")?,
                archived_at: row.try_get("company_archived_at")?,
            },
            role: AffiliationRoleRow {
                id: link.role_id,
                label: row.try_get("label")?,
                color: row.try_get("color")?,
                active: row.try_get::<i64, _>("active")? != 0,
            },
            link,
        })
    }
}

/// The select of [`AffiliationDetailRow`], without its `WHERE`.
const DETAILS: &str = "SELECT pc.id, pc.person_id, pc.company_id, pc.role_id, pc.start_date, pc.end_date, \
                       pc.is_primary_contact, pc.created_at, pc.updated_at, pc.created_by, pc.updated_by, \
                       p.first_name, p.last_name, p.archived_at AS person_archived_at, \
                       co.name, co.archived_at AS company_archived_at, r.label, r.color, r.active \
                       FROM person_company AS pc \
                       JOIN person AS p ON p.id = pc.person_id \
                       JOIN company AS co ON co.id = pc.company_id \
                       JOIN ref_value AS r ON r.id = pc.role_id";

/// The row `id`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection, id: Id) -> Result<Option<PersonCompanyRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM person_company WHERE id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(PersonCompanyRow::from_row)
        .transpose()
}

/// The link `id` with its names and role, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn detail(
    conn: &mut SqliteConnection,
    id: Id,
) -> Result<Option<AffiliationDetailRow>, DbError> {
    let sql = format!("{DETAILS} WHERE pc.id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(AffiliationDetailRow::from_row)
        .transpose()
}

/// The links of `owner` with their names and roles, by id: the caller orders them.
///
/// # Errors
///
/// A database error.
pub async fn details_of(
    conn: &mut SqliteConnection,
    owner: Owner,
) -> Result<Vec<AffiliationDetailRow>, DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!("{DETAILS} WHERE pc.{column} = ? ORDER BY pc.id");
    sqlx::query(AssertSqlSafe(sql))
        .bind(owner_id)
        .fetch_all(conn)
        .await?
        .iter()
        .map(AffiliationDetailRow::from_row)
        .collect()
}

/// The links other than `row.id` with the person, the company and the role of `row`, by id. `row` need not be stored.
///
/// # Errors
///
/// A database error.
pub async fn siblings(
    conn: &mut SqliteConnection,
    row: &PersonCompanyRow,
) -> Result<Vec<PersonCompanyRow>, DbError> {
    let sql = format!(
        "SELECT {COLUMNS} FROM person_company \
         WHERE person_id = ? AND company_id = ? AND role_id = ? AND id <> ? ORDER BY id"
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.person_id)
        .bind(row.company_id)
        .bind(row.role_id)
        .bind(row.id)
        .fetch_all(conn)
        .await?
        .iter()
        .map(PersonCompanyRow::from_row)
        .collect()
}

/// The link that is the primary contact of the company `company_id`, if it has one.
///
/// # Errors
///
/// A database error.
pub async fn primary_contact(
    conn: &mut SqliteConnection,
    company_id: Id,
) -> Result<Option<PersonCompanyRow>, DbError> {
    let sql = format!(
        "SELECT {COLUMNS} FROM person_company WHERE company_id = ? AND is_primary_contact = 1"
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(company_id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(PersonCompanyRow::from_row)
        .transpose()
}

/// `AND` the link is active on `on`, then the ids of `column`, then `order`.
fn push_active_of(
    sql: &mut QueryBuilder<Sqlite>,
    column: &str,
    ids: &[Id],
    on: LocalDate,
    order: &str,
) {
    sql.push(" WHERE (pc.end_date IS NULL OR pc.end_date >= ")
        .push_bind(on)
        .push(") AND pc.")
        .push(column)
        .push(" IN (");
    let mut list = sql.separated(", ");
    for id in ids {
        list.push_bind(*id);
    }
    sql.push(") ORDER BY ").push(order);
}

/// For each person of `person_ids`, the companies they have a link with that is active on `on` (no end date, or one
/// not before `on`), archived companies included: one `(person_id, company)` per pair, by the folded name.
///
/// # Errors
///
/// A database error.
pub async fn active_companies(
    conn: &mut SqliteConnection,
    person_ids: &[Id],
    on: LocalDate,
) -> Result<Vec<(Id, CompanyName)>, DbError> {
    if person_ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut sql = QueryBuilder::new(
        "SELECT DISTINCT pc.person_id, co.id, co.name, co.archived_at, co.search_name \
         FROM person_company AS pc JOIN company AS co ON co.id = pc.company_id",
    );
    push_active_of(
        &mut sql,
        "person_id",
        person_ids,
        on,
        "co.search_name, co.id, pc.person_id",
    );
    sql.build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| {
            let company = CompanyName {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                archived_at: row.try_get("archived_at")?,
            };
            Ok((row.try_get("person_id")?, company))
        })
        .collect()
}

/// [`active_companies`] from the other side: one `(company_id, person)` per pair, by the folded name.
///
/// # Errors
///
/// A database error.
pub async fn active_persons(
    conn: &mut SqliteConnection,
    company_ids: &[Id],
    on: LocalDate,
) -> Result<Vec<(Id, PersonName)>, DbError> {
    if company_ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut sql = QueryBuilder::new(
        "SELECT DISTINCT pc.company_id, p.id, p.first_name, p.last_name, p.archived_at, p.search_name \
         FROM person_company AS pc JOIN person AS p ON p.id = pc.person_id",
    );
    push_active_of(
        &mut sql,
        "company_id",
        company_ids,
        on,
        "p.search_name, p.id, pc.company_id",
    );
    sql.build()
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| {
            let person = PersonName {
                id: row.try_get("id")?,
                first_name: row.try_get("first_name")?,
                last_name: row.try_get("last_name")?,
                archived_at: row.try_get("archived_at")?,
            };
            Ok((row.try_get("company_id")?, person))
        })
        .collect()
}

/// Inserts `row` as is (the caller sets every column).
///
/// # Errors
///
/// A database error, including the table's constraints (`ck_person_company_*`, `ux_person_company_company_id`) and
/// triggers (`ref.wrong_list`).
pub async fn insert(conn: &mut SqliteConnection, row: &PersonCompanyRow) -> Result<(), DbError> {
    let sql =
        format!("INSERT INTO person_company ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(row.person_id)
        .bind(row.company_id)
        .bind(row.role_id)
        .bind(row.start_date)
        .bind(row.end_date)
        .bind(i64::from(row.is_primary_contact))
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Writes the role, the dates, the primary-contact flag and `updated_*` of `row` to the row with its id. The person,
/// the company and `created_*` never change.
///
/// The primary-contact index is checked at each statement: write the row that loses the flag before the one that
/// gets it.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when no row has that id; a database error, including the table's constraints and triggers.
pub async fn update(conn: &mut SqliteConnection, row: &PersonCompanyRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE person_company SET role_id = ?, start_date = ?, end_date = ?, is_primary_contact = ?, \
         updated_at = ?, updated_by = ? WHERE id = ?",
    )
    .bind(row.role_id)
    .bind(row.start_date)
    .bind(row.end_date)
    .bind(i64::from(row.is_primary_contact))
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
/// A database error.
pub async fn delete(conn: &mut SqliteConnection, id: Id) -> Result<bool, DbError> {
    let done = sqlx::query("DELETE FROM person_company WHERE id = ?")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() > 0)
}

/// Every link `owner` has or had: removed links included. Read from the `create` and `delete` rows of `change_log`,
/// the ones that hold both sides' ids; rows already redacted by a hard delete hold nothing and are not found.
///
/// # Errors
///
/// A database error.
pub async fn logged_ids(conn: &mut SqliteConnection, owner: Owner) -> Result<Vec<Id>, DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!(
        "SELECT DISTINCT entity_id FROM change_log WHERE entity = 'person_company' AND action IN ('create', 'delete') \
         AND (json_extract(before_json, '$.{column}') = ?1 OR json_extract(after_json, '$.{column}') = ?1) \
         ORDER BY entity_id"
    );
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(owner_id)
        .fetch_all(conn)
        .await?)
}
