//! Reads of any rich-text column pair (`<stem>_json`, `<stem>_text`), for the mention redaction of a hard delete
//! (#54). The names come from `harvey_core::richtext::RICH_TEXT_COLUMNS` (code, never input); anything that is not
//! `[a-z_][a-z0-9_]*` is refused.

use sqlx::{AssertSqlSafe, Row, SqliteConnection};

use super::check_identifier;
use crate::error::DbError;
use crate::id::Id;
use crate::time::UtcInstant;

/// One stored document and the version of its row. `Debug` shows the version only.
#[derive(Clone, PartialEq, Eq)]
pub struct StoredDocument {
    pub json: Option<String>,
    pub text: Option<String>,
    pub updated_at: UtcInstant,
}

redacted_debug!(StoredDocument { updated_at });

/// The rows of `table` whose document `stem` contains the text of `id`, as a mention or not. Ids only: a document can
/// be large, so the caller loads them one at a time with [`get`]. A scan of the column.
///
/// # Errors
///
/// `DbError::Other("db.identifier_invalid")` for a bad name; a database error.
pub async fn rows_containing(
    conn: &mut SqliteConnection,
    table: &str,
    stem: &str,
    id: Id,
) -> Result<Vec<Id>, DbError> {
    check_identifier(table)?;
    check_identifier(stem)?;
    let sql = format!("SELECT id FROM {table} WHERE instr({stem}_json, ?) > 0 ORDER BY id");
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(id)
        .fetch_all(conn)
        .await?)
}

/// The document `stem` of the row `id` of `table`, if the row exists.
///
/// # Errors
///
/// As [`rows_containing`].
pub async fn get(
    conn: &mut SqliteConnection,
    table: &str,
    stem: &str,
    id: Id,
) -> Result<Option<StoredDocument>, DbError> {
    check_identifier(table)?;
    check_identifier(stem)?;
    let sql = format!("SELECT {stem}_json, {stem}_text, updated_at FROM {table} WHERE id = ?");
    sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .map(|row| {
            Ok(StoredDocument {
                json: row.try_get(0)?,
                text: row.try_get(1)?,
                updated_at: row.try_get(2)?,
            })
        })
        .transpose()
}
