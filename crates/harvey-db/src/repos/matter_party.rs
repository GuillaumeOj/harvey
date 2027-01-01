//! SQL of the `matter_party` table (#71), the parties of a matter. The rules live in `harvey_core`; these functions only
//! read and write rows, inside the caller's transaction.

use sqlx::sqlite::SqliteRow;
use sqlx::{AssertSqlSafe, Row, SqliteConnection};

use super::company::CompanyName;
pub use super::owner::Owner;
use super::person::PersonName;
pub use super::ref_value::RefTagRow;
use super::ref_value::tag_columns;
use crate::error::DbError;
use crate::id::{Id, UserId};
use crate::time::{LocalDate, UtcInstant};

const COLUMNS: &str = "id, matter_id, person_id, company_id, free_name, role_id, court, chamber, case_number, \
                       other_references, notes_json, notes_text, position, created_at, updated_at, created_by, \
                       updated_by";

/// Who a party is: exactly one of the three owner columns. `Debug` never shows a free name.
#[derive(Clone, PartialEq, Eq)]
pub enum PartyOwner {
    Person(Id),
    Company(Id),
    Free(String),
}

impl PartyOwner {
    /// The person or the company; `None` for a free name.
    #[must_use]
    pub const fn contact(&self) -> Option<Owner> {
        match self {
            Self::Person(id) => Some(Owner::Person(*id)),
            Self::Company(id) => Some(Owner::Company(*id)),
            Self::Free(_) => None,
        }
    }

    /// The three column values: `(person_id, company_id, free_name)`.
    fn columns(&self) -> (Option<Id>, Option<Id>, Option<&str>) {
        match self {
            Self::Person(id) => (Some(*id), None, None),
            Self::Company(id) => (None, Some(*id), None),
            Self::Free(name) => (None, None, Some(name)),
        }
    }

    /// The owner of a row, whose `CHECK` guarantees exactly one of the three columns.
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        if let Some(id) = row.try_get::<Option<Id>, _>("person_id")? {
            return Ok(Self::Person(id));
        }
        if let Some(id) = row.try_get::<Option<Id>, _>("company_id")? {
            return Ok(Self::Company(id));
        }
        Ok(Self::Free(row.try_get("free_name")?))
    }
}

impl std::fmt::Debug for PartyOwner {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Person(id) => f.debug_tuple("Person").field(id).finish(),
            Self::Company(id) => f.debug_tuple("Company").field(id).finish(),
            Self::Free(_) => f.write_str("Free(..)"),
        }
    }
}

/// One `matter_party` row. `Debug` shows the ids only.
#[derive(Clone, PartialEq, Eq)]
pub struct MatterPartyRow {
    pub id: Id,
    pub matter_id: Id,
    pub owner: PartyOwner,
    pub role_id: Id,
    pub court: Option<String>,
    pub chamber: Option<String>,
    pub case_number: Option<String>,
    pub other_references: Option<String>,
    pub notes_json: Option<String>,
    pub notes_text: Option<String>,
    /// The order within the matter; there can be gaps.
    pub position: i64,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

redacted_debug!(MatterPartyRow {
    id,
    matter_id,
    owner,
    role_id
});

impl MatterPartyRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            matter_id: row.try_get("matter_id")?,
            owner: PartyOwner::from_row(row)?,
            role_id: row.try_get("role_id")?,
            court: row.try_get("court")?,
            chamber: row.try_get("chamber")?,
            case_number: row.try_get("case_number")?,
            other_references: row.try_get("other_references")?,
            notes_json: row.try_get("notes_json")?,
            notes_text: row.try_get("notes_text")?,
            position: row.try_get("position")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// What names a party. `Debug` shows the contact's id only.
#[derive(Clone, PartialEq, Eq)]
pub enum PartyNameRow {
    Person(PersonName),
    Company(CompanyName),
    Free(String),
}

impl std::fmt::Debug for PartyNameRow {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Person(name) => name.fmt(f),
            Self::Company(name) => name.fmt(f),
            Self::Free(_) => f.write_str("Free(..)"),
        }
    }
}

/// A party with its name, whether its contact is archived (in the name), and its role. `Debug` shows the ids only.
#[derive(Clone, PartialEq, Eq)]
pub struct PartyDetailRow {
    pub party: MatterPartyRow,
    pub name: PartyNameRow,
    pub role: RefTagRow,
}

redacted_debug!(PartyDetailRow { party, name, role });

impl PartyDetailRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        let party = MatterPartyRow::from_row(row)?;
        let name = match &party.owner {
            PartyOwner::Person(id) => {
                PartyNameRow::Person(PersonName::from_row(row, *id, "person_archived_at")?)
            }
            PartyOwner::Company(id) => {
                PartyNameRow::Company(CompanyName::from_row(row, *id, "company_archived_at")?)
            }
            PartyOwner::Free(name) => PartyNameRow::Free(name.clone()),
        };
        Ok(Self {
            // The column is `NOT NULL` and a foreign key: the inner join always finds one.
            role: RefTagRow::from_row(row, "role")?.ok_or(DbError::RowNotFound)?,
            party,
            name,
        })
    }
}

/// The select of [`PartyDetailRow`], without its `WHERE`.
fn details_select() -> String {
    format!(
        "SELECT mp.*, p.first_name, p.last_name, p.archived_at AS person_archived_at, co.name, \
         co.archived_at AS company_archived_at, {} \
         FROM matter_party AS mp \
         LEFT JOIN person AS p ON p.id = mp.person_id \
         LEFT JOIN company AS co ON co.id = mp.company_id \
         INNER JOIN ref_value AS r ON r.id = mp.role_id",
        tag_columns("r", "role")
    )
}

/// The row `id`, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection, id: Id) -> Result<Option<MatterPartyRow>, DbError> {
    let sql = format!("SELECT {COLUMNS} FROM matter_party WHERE id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(MatterPartyRow::from_row)
        .transpose()
}

/// The party `id` with its name and role, if it exists.
///
/// # Errors
///
/// A database error.
pub async fn detail(
    conn: &mut SqliteConnection,
    id: Id,
) -> Result<Option<PartyDetailRow>, DbError> {
    let sql = format!("{} WHERE mp.id = ?", details_select());
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(PartyDetailRow::from_row)
        .transpose()
}

/// The parties of the matter `matter_id` with their names and roles, by position then id.
///
/// # Errors
///
/// A database error.
pub async fn details_of_matter(
    conn: &mut SqliteConnection,
    matter_id: Id,
) -> Result<Vec<PartyDetailRow>, DbError> {
    let sql = format!(
        "{} WHERE mp.matter_id = ? ORDER BY mp.position, mp.id",
        details_select()
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(matter_id)
        .fetch_all(conn)
        .await?
        .iter()
        .map(PartyDetailRow::from_row)
        .collect()
}

/// A party as its person or company shows it: the matter and the role. `Debug` shows the ids only.
#[derive(Clone, PartialEq, Eq)]
pub struct PartyRoleRow {
    pub party_id: Id,
    pub matter_id: Id,
    pub reference: String,
    pub title: String,
    /// When the matter was archived.
    pub archived_at: Option<UtcInstant>,
    pub opened_date: LocalDate,
    pub role: RefTagRow,
}

redacted_debug!(PartyRoleRow {
    party_id,
    matter_id,
    role
});

/// One row per party that `owner` is: live matters first, then the latest opened, then the reference, then the position.
///
/// # Errors
///
/// A database error.
pub async fn roles_of(
    conn: &mut SqliteConnection,
    owner: Owner,
) -> Result<Vec<PartyRoleRow>, DbError> {
    let (column, owner_id) = owner.column();
    let sql = format!(
        "SELECT mp.id, mp.matter_id, m.reference, m.title, m.archived_at, m.opened_date, {} \
         FROM matter_party AS mp \
         INNER JOIN matter AS m ON m.id = mp.matter_id \
         INNER JOIN ref_value AS r ON r.id = mp.role_id \
         WHERE mp.{column} = ? \
         ORDER BY m.archived_at IS NOT NULL, m.opened_date DESC, m.reference, mp.position, mp.id",
        tag_columns("r", "role")
    );
    sqlx::query(AssertSqlSafe(sql))
        .bind(owner_id)
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| {
            Ok(PartyRoleRow {
                party_id: row.try_get("id")?,
                matter_id: row.try_get("matter_id")?,
                reference: row.try_get("reference")?,
                title: row.try_get("title")?,
                archived_at: row.try_get("archived_at")?,
                opened_date: row.try_get("opened_date")?,
                role: RefTagRow::from_row(row, "role")?.ok_or(DbError::RowNotFound)?,
            })
        })
        .collect()
}

/// The position of the next party of `matter_id`: the last one plus one, 0 when it has none.
///
/// # Errors
///
/// A database error.
pub async fn next_position(conn: &mut SqliteConnection, matter_id: Id) -> Result<i64, DbError> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce(max(position) + 1, 0) FROM matter_party WHERE matter_id = ?",
    )
    .bind(matter_id)
    .fetch_one(conn)
    .await?)
}

/// Whether another party than `row.id` has the matter, the person or company, and the role of `row`. `row` need not be
/// stored. Never true of a free name.
///
/// # Errors
///
/// A database error.
pub async fn has_duplicate(
    conn: &mut SqliteConnection,
    row: &MatterPartyRow,
) -> Result<bool, DbError> {
    let Some(contact) = row.owner.contact() else {
        return Ok(false);
    };
    let (column, owner_id) = contact.column();
    let sql = format!(
        "SELECT EXISTS (SELECT 1 FROM matter_party WHERE matter_id = ? AND {column} = ? AND role_id = ? AND id <> ?)"
    );
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(row.matter_id)
        .bind(owner_id)
        .bind(row.role_id)
        .bind(row.id)
        .fetch_one(conn)
        .await?)
}

/// Inserts `row` as is (the caller sets every column).
///
/// # Errors
///
/// A database error, including the table's constraints (`ck_matter_party_*`, `ux_matter_party_*`) and triggers
/// (`ref.wrong_list`).
pub async fn insert(conn: &mut SqliteConnection, row: &MatterPartyRow) -> Result<(), DbError> {
    let sql = format!(
        "INSERT INTO matter_party ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    let (person_id, company_id, free_name) = row.owner.columns();
    sqlx::query(AssertSqlSafe(sql))
        .bind(row.id)
        .bind(row.matter_id)
        .bind(person_id)
        .bind(company_id)
        .bind(free_name)
        .bind(row.role_id)
        .bind(&row.court)
        .bind(&row.chamber)
        .bind(&row.case_number)
        .bind(&row.other_references)
        .bind(&row.notes_json)
        .bind(&row.notes_text)
        .bind(row.position)
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.created_by)
        .bind(row.updated_by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Writes the owner, the role, the procedural texts, the notes and `updated_*` of `row` to the row with its id. The
/// matter, the position and `created_*` never change.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when no row has that id; a database error, including the table's constraints and triggers.
pub async fn update(conn: &mut SqliteConnection, row: &MatterPartyRow) -> Result<(), DbError> {
    let (person_id, company_id, free_name) = row.owner.columns();
    let done = sqlx::query(
        "UPDATE matter_party SET person_id = ?, company_id = ?, free_name = ?, role_id = ?, court = ?, chamber = ?, \
         case_number = ?, other_references = ?, notes_json = ?, notes_text = ?, updated_at = ?, updated_by = ? \
         WHERE id = ?",
    )
    .bind(person_id)
    .bind(company_id)
    .bind(free_name)
    .bind(row.role_id)
    .bind(&row.court)
    .bind(&row.chamber)
    .bind(&row.case_number)
    .bind(&row.other_references)
    .bind(&row.notes_json)
    .bind(&row.notes_text)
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
    let done = sqlx::query("DELETE FROM matter_party WHERE id = ?")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() > 0)
}

/// Every party `owner` is or was: removed parties and those that got another owner included. Read from `change_log`;
/// rows already redacted by a hard delete hold nothing and are not found.
///
/// # Errors
///
/// A database error.
pub async fn logged_ids(conn: &mut SqliteConnection, owner: Owner) -> Result<Vec<Id>, DbError> {
    super::owner::logged_ids_with_updates(conn, "matter_party", owner).await
}
