//! The JSON file: the metadata, then `tables`, one row per line.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use serde::de::IgnoredAny;
use sqlx::sqlite::SqliteRow;

use super::ExportError;
use super::manifest::Manifest;
use super::tables::Table;
use super::value::{self, Value};

/// Appends `value`. Writing strings, numbers and structs with string keys to memory cannot fail.
pub(super) fn compact<T: Serialize + ?Sized>(out: &mut Vec<u8>, value: &T) {
    serde_json::to_writer(out, value).expect("in-memory JSON");
}

/// Appends `value`, indented.
pub(super) fn pretty<T: Serialize>(out: &mut Vec<u8>, value: &T) {
    serde_json::to_writer_pretty(out, value).expect("in-memory JSON");
}

/// The metadata and the start of `tables`.
pub(super) fn open(out: &mut Vec<u8>, manifest: &Manifest<'_>) {
    pretty(out, manifest);
    let reopened = out.strip_suffix(b"\n}").expect("an indented object").len();
    out.truncate(reopened);
    out.extend_from_slice(b",\n  \"tables\": {");
}

pub(super) fn open_table(out: &mut Vec<u8>, first: bool, name: &str) {
    out.extend_from_slice(if first { b"\n    " } else { b",\n    " });
    compact(out, name);
    out.extend_from_slice(b": [");
}

pub(super) fn close_table(out: &mut Vec<u8>, empty: bool) {
    out.extend_from_slice(if empty { b"]" } else { b"\n    ]" });
}

pub(super) fn close(out: &mut Vec<u8>) {
    out.extend_from_slice(b"\n  }\n}\n");
}

pub(super) fn row(
    out: &mut Vec<u8>,
    first: bool,
    table: &Table,
    row: &SqliteRow,
) -> Result<(), ExportError> {
    out.extend_from_slice(if first { b"\n      {" } else { b",\n      {" });
    for (index, column) in table.columns.iter().enumerate() {
        if index > 0 {
            out.push(b',');
        }
        compact(out, &column.name);
        out.push(b':');
        match value::read(row, index, column)? {
            Value::Null => out.extend_from_slice(b"null"),
            Value::Integer(n) => compact(out, &n),
            Value::Real(x) => compact(out, &x),
            Value::Text(text) if column.json => {
                // Checked, then copied as it is: one bad document would break the whole file.
                serde_json::from_str::<IgnoredAny>(text)
                    .map_err(|_| ExportError::Refused("invalid_json"))?;
                out.extend_from_slice(text.as_bytes());
            }
            Value::Text(text) => compact(out, text),
            Value::Blob(bytes) => compact(out, &STANDARD.encode(bytes)),
        }
    }
    out.push(b'}');
    Ok(())
}
