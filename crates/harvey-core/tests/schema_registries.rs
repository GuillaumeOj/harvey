//! `LINKED_DATA`, `REF_USAGES` and `RICH_TEXT_COLUMNS` against the real schema (#54, #56): a column that a later
//! migration adds without registering it fails here.

use std::collections::BTreeSet;

use harvey_core::linked_data::LINKED_DATA;
use harvey_core::reference::REF_USAGES;
use harvey_core::richtext::RICH_TEXT_COLUMNS;
use harvey_db::MIGRATIONS;
use sqlx::{Connection, SqliteConnection};

/// The records a hard delete removes.
const TARGETS: [&str; 3] = ["person", "company", "client"];

type Keys = BTreeSet<(String, String, String)>;
type Pairs = BTreeSet<(String, String)>;

/// A database at the latest schema, with `extra` on top.
async fn schema(extra: &'static str) -> SqliteConnection {
    let mut conn = SqliteConnection::connect("sqlite::memory:").await.unwrap();
    for migration in MIGRATIONS {
        sqlx::raw_sql(migration.sql)
            .execute(&mut conn)
            .await
            .unwrap();
    }
    sqlx::raw_sql(extra).execute(&mut conn).await.unwrap();
    conn
}

/// `(target, table, column)` of every foreign key.
async fn all_foreign_keys(conn: &mut SqliteConnection) -> Vec<(String, String, String)> {
    sqlx::query_as(
        "SELECT lower(fk.\"table\"), t.name, fk.\"from\" FROM sqlite_schema AS t, pragma_foreign_key_list(t.name) AS fk \
         WHERE t.type = 'table'",
    )
    .fetch_all(conn)
    .await
    .unwrap()
}

/// The foreign keys to one of [`TARGETS`], but those of `contact_point`, which its owner owns.
async fn foreign_keys(conn: &mut SqliteConnection) -> Keys {
    all_foreign_keys(conn)
        .await
        .into_iter()
        .filter(|(target, table, _)| TARGETS.contains(&target.as_str()) && table != "contact_point")
        .collect()
}

/// `(table, column)` of every foreign key to `ref_value`.
async fn ref_value_keys(conn: &mut SqliteConnection) -> Pairs {
    all_foreign_keys(conn)
        .await
        .into_iter()
        .filter(|(target, ..)| target == "ref_value")
        .map(|(_, table, column)| (table, column))
        .collect()
}

/// `(table, stem)` of every `<stem>_json` / `<stem>_text` pair.
async fn rich_text_pairs(conn: &mut SqliteConnection) -> Pairs {
    let columns: Vec<(String, String)> = sqlx::query_as(
        "SELECT t.name, c.name FROM sqlite_schema AS t, pragma_table_info(t.name) AS c WHERE t.type = 'table'",
    )
    .fetch_all(conn)
    .await
    .unwrap();
    columns
        .iter()
        .filter_map(|(table, column)| {
            let stem = column.strip_suffix("_json")?;
            columns
                .contains(&(table.clone(), format!("{stem}_text")))
                .then(|| (table.clone(), stem.to_owned()))
        })
        .collect()
}

#[tokio::test]
async fn every_foreign_key_to_a_deletable_record_is_registered() {
    let registered: Keys = LINKED_DATA
        .iter()
        .map(|l| (l.target.into(), l.table.into(), l.column.into()))
        .collect();
    assert_eq!(foreign_keys(&mut schema("").await).await, registered);
}

#[tokio::test]
async fn every_foreign_key_to_a_list_value_is_registered() {
    let registered: Pairs = REF_USAGES
        .iter()
        .map(|u| (u.table.into(), u.column.into()))
        .collect();
    assert_eq!(ref_value_keys(&mut schema("").await).await, registered);
}

#[tokio::test]
async fn every_rich_text_pair_is_registered() {
    let registered: Pairs = RICH_TEXT_COLUMNS
        .iter()
        .map(|c| (c.table.into(), c.stem.into()))
        .collect();
    assert_eq!(rich_text_pairs(&mut schema("").await).await, registered);
}

#[tokio::test]
async fn the_scans_see_a_new_column() {
    let mut conn = schema(
        "CREATE TABLE deed (id TEXT PRIMARY KEY, buyer_id TEXT REFERENCES person (id), \
         client_ref TEXT REFERENCES client (id), kind_id TEXT REFERENCES ref_value (id), \
         body_json TEXT, body_text TEXT, value_json TEXT) STRICT;",
    )
    .await;
    let key = ("person".into(), "deed".into(), "buyer_id".into());
    let keys = foreign_keys(&mut conn).await;
    assert!(keys.contains(&key));
    assert!(keys.contains(&("client".into(), "deed".into(), "client_ref".into())));
    let keys = ref_value_keys(&mut conn).await;
    assert!(keys.contains(&("deed".into(), "kind_id".into())));
    let pairs = rich_text_pairs(&mut conn).await;
    assert!(pairs.contains(&("deed".into(), "body".into())));
    assert!(!pairs.contains(&("deed".into(), "value".into())));
}
