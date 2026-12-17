//! The test migration set (spec #38 §2), shared by `harvey-writer` and the harness: the production migrations, then
//! `T1` (`concurrency_item`) and `T2` (an additive change). Production migrations are not touched.

use harvey_db::{LATEST_SCHEMA_VERSION, MIGRATIONS, Migration};

/// "Version N": the production schema plus `concurrency_item`.
pub const VERSION_N: u32 = LATEST_SCHEMA_VERSION + 1;
/// "Version N+1": plus a nullable column and an index, so a client built for N sees `SchemaMismatch`.
pub const VERSION_N1: u32 = LATEST_SCHEMA_VERSION + 2;

const T1: &str = include_str!("migrations/t1_concurrency_item.sql");
const T2: &str = include_str!("migrations/t2_concurrency_item_note.sql");

/// Every migration up to `version` (`1..=version`), for `migrate::run_with`.
pub fn up_to(version: u32) -> Vec<Migration<'static>> {
    MIGRATIONS
        .iter()
        .copied()
        .chain([
            Migration {
                version: VERSION_N,
                name: "concurrency_item",
                sql: T1,
            },
            Migration {
                version: VERSION_N1,
                name: "concurrency_item_note",
                sql: T2,
            },
        ])
        .filter(|m| m.version <= version)
        .collect()
}
