//! The CSV files: RFC 4180, comma, CRLF, UTF-8 with BOM. `NULL` is an empty field, an empty string is `""`.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use sqlx::sqlite::SqliteRow;

use super::ExportError;
use super::tables::Table;
use super::value::{self, Value};

const BOM: &str = "\u{feff}";

/// The BOM and the column names.
pub(super) fn header(out: &mut Vec<u8>, table: &Table) {
    out.extend_from_slice(BOM.as_bytes());
    for (index, column) in table.columns.iter().enumerate() {
        if index > 0 {
            out.push(b',');
        }
        text(out, &column.name);
    }
    out.extend_from_slice(b"\r\n");
}

pub(super) fn row(out: &mut Vec<u8>, table: &Table, row: &SqliteRow) -> Result<(), ExportError> {
    for (index, column) in table.columns.iter().enumerate() {
        if index > 0 {
            out.push(b',');
        }
        match value::read(row, index, column)? {
            Value::Null => {}
            Value::Integer(n) => out.extend_from_slice(n.to_string().as_bytes()),
            // The same digits as in the JSON export.
            Value::Real(x) => out.extend_from_slice(serde_json::json!(x).to_string().as_bytes()),
            Value::Text(value) => text(out, value),
            Value::Blob(bytes) => text(out, &STANDARD.encode(bytes)),
        }
    }
    out.extend_from_slice(b"\r\n");
    Ok(())
}

/// A field, never altered: only quoted when it must be.
fn text(out: &mut Vec<u8>, value: &str) {
    let quote = value.is_empty()
        || value.starts_with(' ')
        || value.ends_with(' ')
        || value.contains(['"', ',', ';', '\r', '\n']);
    if quote {
        out.push(b'"');
        out.extend_from_slice(value.replace('"', "\"\"").as_bytes());
        out.push(b'"');
    } else {
        out.extend_from_slice(value.as_bytes());
    }
}
