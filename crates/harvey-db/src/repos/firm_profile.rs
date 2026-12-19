//! SQL of the `firm_profile` singleton (#43). The rules live in `harvey_core::settings`; these functions only read and
//! write the row `firm`, inside the caller's transaction.

use std::fmt;

use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqliteConnection};

use crate::error::DbError;
use crate::id::UserId;
use crate::time::UtcInstant;

const COLUMNS: &str = "id, name, address_line1, address_line2, postal_code, city, country, siren, siret, \
                       vat_number, bar, vat_regime, mediator, payment_terms, late_rate_bp, created_at, \
                       updated_at, created_by, updated_by";

/// The `firm_profile` row. `Debug` shows the id only: every other field is the firm's data.
#[derive(Clone, PartialEq, Eq)]
pub struct FirmProfileRow {
    pub id: String,
    pub name: Option<String>,
    pub address_line1: Option<String>,
    pub address_line2: Option<String>,
    pub postal_code: Option<String>,
    pub city: Option<String>,
    pub country: String,
    pub siren: Option<String>,
    pub siret: Option<String>,
    pub vat_number: Option<String>,
    pub bar: Option<String>,
    pub vat_regime: String,
    pub mediator: Option<String>,
    pub payment_terms: Option<String>,
    pub late_rate_bp: Option<i64>,
    pub created_at: UtcInstant,
    pub updated_at: UtcInstant,
    pub created_by: UserId,
    pub updated_by: UserId,
}

impl fmt::Debug for FirmProfileRow {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FirmProfileRow")
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}

impl FirmProfileRow {
    fn from_row(row: &SqliteRow) -> Result<Self, DbError> {
        Ok(Self {
            id: row.try_get("id")?,
            name: row.try_get("name")?,
            address_line1: row.try_get("address_line1")?,
            address_line2: row.try_get("address_line2")?,
            postal_code: row.try_get("postal_code")?,
            city: row.try_get("city")?,
            country: row.try_get("country")?,
            siren: row.try_get("siren")?,
            siret: row.try_get("siret")?,
            vat_number: row.try_get("vat_number")?,
            bar: row.try_get("bar")?,
            vat_regime: row.try_get("vat_regime")?,
            mediator: row.try_get("mediator")?,
            payment_terms: row.try_get("payment_terms")?,
            late_rate_bp: row.try_get("late_rate_bp")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            created_by: row.try_get("created_by")?,
            updated_by: row.try_get("updated_by")?,
        })
    }
}

/// The singleton row, if it exists (it does after the migration).
///
/// # Errors
///
/// A database error.
pub async fn get(conn: &mut SqliteConnection) -> Result<Option<FirmProfileRow>, DbError> {
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT {COLUMNS} FROM firm_profile WHERE id = 'firm'"
    )))
    .fetch_optional(conn)
    .await?
    .as_ref()
    .map(FirmProfileRow::from_row)
    .transpose()
}

/// Writes the editable columns, `updated_at` and `updated_by` of `row` to the singleton. `id` and the `created_*`
/// columns never change.
///
/// # Errors
///
/// [`DbError::RowNotFound`] when the row is missing; a database error, including the table's constraints.
pub async fn update(conn: &mut SqliteConnection, row: &FirmProfileRow) -> Result<(), DbError> {
    let done = sqlx::query(
        "UPDATE firm_profile SET name = ?, address_line1 = ?, address_line2 = ?, postal_code = ?, city = ?, \
         country = ?, siren = ?, siret = ?, vat_number = ?, bar = ?, vat_regime = ?, mediator = ?, \
         payment_terms = ?, late_rate_bp = ?, updated_at = ?, updated_by = ? WHERE id = 'firm'",
    )
    .bind(&row.name)
    .bind(&row.address_line1)
    .bind(&row.address_line2)
    .bind(&row.postal_code)
    .bind(&row.city)
    .bind(&row.country)
    .bind(&row.siren)
    .bind(&row.siret)
    .bind(&row.vat_number)
    .bind(&row.bar)
    .bind(&row.vat_regime)
    .bind(&row.mediator)
    .bind(&row.payment_terms)
    .bind(row.late_rate_bp)
    .bind(row.updated_at)
    .bind(row.updated_by)
    .execute(conn)
    .await?;
    if done.rows_affected() == 0 {
        return Err(DbError::RowNotFound);
    }
    Ok(())
}
