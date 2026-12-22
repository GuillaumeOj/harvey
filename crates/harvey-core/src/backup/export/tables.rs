//! What is exported: the tables and columns of the live schema.

use sqlx::{AssertSqlSafe, Row, SqliteConnection};

use super::ExportError;

/// Tables that are not user data.
const EXCLUDED_TABLES: &[&str] = &["maintenance"];

/// `(table, column)` never exported. A security-scoped bookmark means nothing outside this Mac and this app.
const OMITTED_COLUMNS: &[(&str, &str)] = &[("file_link", "bookmark")];

pub(super) struct Column {
    pub(super) name: String,
    /// `<field>_json`: holds a JSON document.
    pub(super) json: bool,
    /// Declared `BLOB`: exported as base64.
    pub(super) blob: bool,
}

pub(super) struct Table {
    pub(super) name: String,
    pub(super) columns: Vec<Column>,
    /// Columns left out.
    pub(super) omitted: Vec<String>,
    /// Row count in the snapshot.
    pub(super) rows: u64,
    primary_key: Vec<String>,
}

impl Table {
    /// Every exported column, in primary key order.
    pub(super) fn select(&self) -> String {
        let columns: Vec<String> = self.columns.iter().map(|c| quoted(&c.name)).collect();
        let order = if self.primary_key.is_empty() {
            "rowid".to_owned()
        } else {
            let key: Vec<String> = self.primary_key.iter().map(|c| quoted(c)).collect();
            key.join(", ")
        };
        format!(
            "SELECT {} FROM main.{} ORDER BY {order}",
            columns.join(", "),
            quoted(&self.name)
        )
    }
}

fn quoted(identifier: &str) -> String {
    format!("\"{}\"", identifier.replace('"', "\"\""))
}

/// The user tables, by name. `table_list` tells virtual tables and their shadow tables (FTS5) from the others.
pub(super) async fn discover(conn: &mut SqliteConnection) -> Result<Vec<Table>, ExportError> {
    let names: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' ORDER BY name",
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut tables = Vec::with_capacity(names.len());
    for name in names {
        if name.starts_with("sqlite_") || EXCLUDED_TABLES.contains(&name.as_str()) {
            continue;
        }
        // The name becomes a file name.
        if !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            return Err(ExportError::Refused("table_name"));
        }
        tables.push(describe(conn, name).await?);
    }
    Ok(tables)
}

async fn describe(conn: &mut SqliteConnection, name: String) -> Result<Table, ExportError> {
    let infos =
        sqlx::query("SELECT name, type, pk FROM pragma_table_xinfo(?, 'main') ORDER BY cid")
            .bind(&name)
            .fetch_all(&mut *conn)
            .await?;
    let mut columns = Vec::with_capacity(infos.len());
    let mut omitted = Vec::new();
    let mut primary_key = Vec::new();
    for info in infos {
        let column: String = info.try_get(0)?;
        let declared: String = info.try_get(1)?;
        let key_position: i64 = info.try_get(2)?;
        if key_position > 0 {
            primary_key.push((key_position, column.clone()));
        }
        if OMITTED_COLUMNS.contains(&(name.as_str(), column.as_str())) {
            omitted.push(column);
        } else {
            columns.push(Column {
                json: column.ends_with("_json"),
                blob: declared.eq_ignore_ascii_case("BLOB"),
                name: column,
            });
        }
    }
    primary_key.sort();
    let count = format!("SELECT count(*) FROM main.{}", quoted(&name));
    let rows: i64 = sqlx::query_scalar(AssertSqlSafe(count))
        .persistent(false)
        .fetch_one(conn)
        .await?;
    Ok(Table {
        name,
        columns,
        omitted,
        rows: rows.unsigned_abs(),
        primary_key: primary_key.into_iter().map(|(_, column)| column).collect(),
    })
}
