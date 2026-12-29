//! One stored value, read by its real SQLite type.

use sqlx::sqlite::{SqliteRow, SqliteValueRef};
use sqlx::{Decode, Row, Sqlite, TypeInfo, ValueRef};

use super::ExportError;
use super::tables::Column;

/// A value of a row, borrowed from it.
pub(super) enum Value<'r> {
    Null,
    Integer(i64),
    /// Finite.
    Real(f64),
    Text(&'r str),
    Blob(&'r [u8]),
}

/// The value at `index`, which is `column`'s.
pub(super) fn read<'r>(
    row: &'r SqliteRow,
    index: usize,
    column: &Column,
) -> Result<Value<'r>, ExportError> {
    let raw = row.try_get_raw(index)?;
    if raw.is_null() {
        return Ok(Value::Null);
    }
    // The type of the value, not the one the column declares.
    let stored = raw.type_info().into_owned();
    match stored.name() {
        "INTEGER" => decode(raw, "integer").map(Value::Integer),
        "REAL" => match decode(raw, "real")? {
            x if f64::is_finite(x) => Ok(Value::Real(x)),
            _ => Err(ExportError::Refused("infinite_number")),
        },
        "TEXT" => decode(raw, "invalid_utf8").map(Value::Text),
        // The metadata lists the base64 columns before any row is read, so it goes by the declared type.
        "BLOB" if column.blob => decode(raw, "blob").map(Value::Blob),
        "BLOB" => Err(ExportError::Refused("undeclared_blob")),
        _ => Err(ExportError::Refused("unknown_type")),
    }
}

/// The decoding error is dropped: only `kind` is logged.
fn decode<'r, T: Decode<'r, Sqlite>>(
    raw: SqliteValueRef<'r>,
    kind: &'static str,
) -> Result<T, ExportError> {
    T::decode(raw).map_err(|_| ExportError::Refused(kind))
}
