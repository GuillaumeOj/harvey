# Export format

What « Exporter » writes (Réglages › Sauvegarde, FR-129): all the data of Harvey, in JSON or in CSV. This page is for
the reader of an export, person or program. The code is `harvey_core::backup::export`; the examples below are its real
output (`crates/harvey-core/tests/export.rs` compares them).

**An export is not encrypted.** Anyone who can open the file can read all of it, notes included.

## What is in it

- **Every table of the database**, empty ones included, with every row and column, archived records too. The tables and
  their columns are described in [`schema.md`](schema.md). `change_log` is the history of changes.
- **Not in it**: the full-text search index (it is derived from the other tables), the technical `maintenance` table,
  SQLite's own tables, and the columns listed in `omitted_columns`: `file_link.bookmark`, a macOS access token for a file
  that means nothing outside this Mac.
- The linked files themselves are not in the export, only what Harvey stores about them.
- All rows come from one instant: changes made while the export runs are not in it.
- Rows are in the order of their primary key. Two exports of the same data differ only by `exported_at`.

## Metadata

Both formats carry the same keys: at the top of the JSON file, and in `manifest.json` for CSV.

| Key | Meaning |
| --- | --- |
| `format_version` | Version of this format: `1`. It goes up with any incompatible change; a new key, table or column is not one. |
| `exported_at` | When the export started, a UTC instant. |
| `app_version` | The version of Harvey. |
| `schema_version` | The version of the database schema ([`schema.md`](schema.md)). |
| `row_counts` | Rows per table, to check that the export is complete. |
| `conventions.units` | What the end of a column name says about its value. |
| `conventions.base64_columns` | The binary columns (`table.column`), written in base64. |
| `conventions.omitted_columns` | The columns (`table.column`) left out. |
| `conventions.null`, `conventions.empty_string` | CSV only: how the two are written. |

## Values

Values are written as they are stored, never converted or rounded: `12050` in a `_cents` column is 120.50.

| Stored value | JSON | CSV |
| --- | --- | --- |
| `NULL` | `null` | empty field |
| `INTEGER` | number | digits |
| `REAL` | number | the same digits as in JSON |
| `TEXT` | string | text |
| `TEXT` in a column named `*_json` | the JSON value itself, byte for byte | text |
| `BLOB` | base64 string (standard alphabet, padded) | base64 text |

- **Integers go up to 64 bits.** JavaScript, among others, rounds above 2^53: use a reader that keeps them if a value may
  be that large.
- **Booleans** are `0` and `1`.
- **Rich text** has two columns: `<field>_json`, the formatted document, and `<field>_text`, the same as plain text.

If a value cannot be written exactly (invalid JSON in a `*_json` column, an infinite number, text that is not UTF-8), the
export fails and leaves nothing. The database rules out the first one.

## JSON

One file, `Harvey-export-YYYYMMDD-HHMMSS.json` (local time): UTF-8, no BOM. `tables` comes last, one row per line.

```json
{
  "format_version": 1,
  "exported_at": "2026-05-28T20:26:40.000Z",
  "app_version": "0.1.0",
  "schema_version": 2,
  "row_counts": {
    "change_log": 0,
    "file_link": 3,
    "settings": 0,
    "user": 1
  },
  "conventions": {
    "units": {
      "_cents": "integer cents",
      "_s": "duration in integer seconds",
      "_milli": "quantity in integer thousandths",
      "_bp": "rate in basis points (1/100 of a percent)",
      "_at": "UTC instant, YYYY-MM-DDTHH:MM:SS.sssZ",
      "_date": "local calendar date, YYYY-MM-DD"
    },
    "base64_columns": [
      "file_link.thumbnail"
    ],
    "omitted_columns": [
      "file_link.bookmark"
    ]
  },
  "tables": {
    "change_log": [],
    "file_link": [
      {"id":"a1","label":"Pièce 1, \"copie\"","size":2048,"body_json":{"type": "doc"},"thumbnail":"//4A"},
      {"id":"a2","label":"","size":0,"body_json":null,"thumbnail":null},
      {"id":"a3","label":null,"size":0,"body_json":null,"thumbnail":null}
    ],
    "settings": [],
    "user": [
      {"id":"0190a5c0-0000-7000-8000-000000000001","display_name":"Utilisateur","email":null,"is_active":1,"created_at":"2026-01-01T00:00:00.000Z","updated_at":"2026-01-01T00:00:00.000Z","created_by":"0190a5c0-0000-7000-8000-000000000001","updated_by":"0190a5c0-0000-7000-8000-000000000001"}
    ]
  }
}
```

## CSV

One folder, `Harvey-export-YYYYMMDD-HHMMSS/`, with `<table>.csv` for every table and `manifest.json`:

```json
{
  "format_version": 1,
  "exported_at": "2026-05-28T20:26:40.000Z",
  "app_version": "0.1.0",
  "schema_version": 2,
  "row_counts": {
    "change_log": 0,
    "file_link": 3,
    "settings": 0,
    "user": 1
  },
  "conventions": {
    "units": {
      "_cents": "integer cents",
      "_s": "duration in integer seconds",
      "_milli": "quantity in integer thousandths",
      "_bp": "rate in basis points (1/100 of a percent)",
      "_at": "UTC instant, YYYY-MM-DDTHH:MM:SS.sssZ",
      "_date": "local calendar date, YYYY-MM-DD"
    },
    "base64_columns": [
      "file_link.thumbnail"
    ],
    "omitted_columns": [
      "file_link.bookmark"
    ],
    "null": "an empty field",
    "empty_string": "an empty quoted field (\"\")"
  }
}
```

`file_link.csv`:

```csv
id,label,size,body_json,thumbnail
a1,"Pièce 1, ""copie""",2048,"{""type"": ""doc""}",//4A
a2,"",0,,
a3,,0,,
```

- UTF-8 with a BOM, comma separator, lines ending in CRLF, quoting as in RFC 4180. The first line has the column names.
- A field is quoted when it contains `"`, `,`, `;` or a line break, or when it starts or ends with a space. Quotes inside
  it are doubled. A quoted field may hold several lines.
- `NULL` is an empty field; an empty string is `""`. Many readers, spreadsheets included, show both as empty.

> **Opening a CSV file in a spreadsheet.** The values are not altered, so a text that starts with `=`, `+`, `-` or `@`
> may be read as a formula, and a long number or a postal code may lose digits. Import the file with every column set to
> "text" rather than opening it with a double click, above all when a text came from someone else.
