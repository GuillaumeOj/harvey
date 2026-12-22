//! The metadata of an export: the head of the JSON file, and `manifest.json` next to the CSV files.

use std::collections::BTreeMap;

use serde::Serialize;

use super::tables::Table;
use super::{ExportFormat, json};
use crate::UtcInstant;

/// Goes up with any incompatible change of the format (`docs/export-format.md`).
const FORMAT_VERSION: u32 = 1;

#[derive(Serialize)]
pub(super) struct Manifest<'a> {
    format_version: u32,
    exported_at: UtcInstant,
    app_version: &'a str,
    schema_version: i64,
    row_counts: BTreeMap<&'a str, u64>,
    conventions: Conventions,
}

#[derive(Serialize)]
struct Conventions {
    units: Units,
    base64_columns: Vec<String>,
    omitted_columns: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    null: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    empty_string: Option<&'static str>,
}

/// Column suffix → meaning (`docs/schema.md`).
#[derive(Serialize)]
struct Units {
    #[serde(rename = "_cents")]
    cents: &'static str,
    #[serde(rename = "_s")]
    s: &'static str,
    #[serde(rename = "_milli")]
    milli: &'static str,
    #[serde(rename = "_bp")]
    bp: &'static str,
    #[serde(rename = "_at")]
    at: &'static str,
    #[serde(rename = "_date")]
    date: &'static str,
}

const UNITS: Units = Units {
    cents: "integer cents",
    s: "duration in integer seconds",
    milli: "quantity in integer thousandths",
    bp: "rate in basis points (1/100 of a percent)",
    at: "UTC instant, YYYY-MM-DDTHH:MM:SS.sssZ",
    date: "local calendar date, YYYY-MM-DD",
};

impl<'a> Manifest<'a> {
    pub(super) fn new(
        format: ExportFormat,
        exported_at: UtcInstant,
        app_version: &'a str,
        schema_version: i64,
        tables: &'a [Table],
    ) -> Self {
        let csv = format == ExportFormat::Csv;
        let base64_columns = tables.iter().flat_map(|t| {
            let blobs = t.columns.iter().filter(|c| c.blob);
            blobs.map(|c| format!("{}.{}", t.name, c.name))
        });
        let omitted_columns = tables
            .iter()
            .flat_map(|t| t.omitted.iter().map(|c| format!("{}.{c}", t.name)));
        Self {
            format_version: FORMAT_VERSION,
            exported_at,
            app_version,
            schema_version,
            row_counts: tables.iter().map(|t| (t.name.as_str(), t.rows)).collect(),
            conventions: Conventions {
                units: UNITS,
                base64_columns: base64_columns.collect(),
                omitted_columns: omitted_columns.collect(),
                null: csv.then_some("an empty field"),
                empty_string: csv.then_some("an empty quoted field (\"\")"),
            },
        }
    }

    /// Appends the indented JSON object.
    pub(super) fn write(&self, out: &mut Vec<u8>) {
        json::pretty(out, self);
        out.push(b'\n');
    }
}
