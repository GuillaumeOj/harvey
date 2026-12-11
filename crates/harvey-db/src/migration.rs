//! The embedded migrations and the schema version this build expects. Public without the `migrate` feature:
//! `harvey-mcp` and the widget open the database with `OpenRole::Client { expected_version: LATEST_SCHEMA_VERSION }`.

/// One schema version: the SQL of `migrations/NNNN_name.sql`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Migration<'a> {
    pub version: u32,
    /// The description part of the file name (`notes_fts5` in `0005_notes_fts5.sql`).
    pub name: &'a str,
    pub sql: &'a str,
}

include!(concat!(env!("OUT_DIR"), "/migrations.rs"));

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn latest_is_the_last_embedded_version() {
        assert_eq!(
            LATEST_SCHEMA_VERSION,
            MIGRATIONS.last().map_or(0, |m| m.version)
        );
        for (expected, m) in (1u32..).zip(MIGRATIONS) {
            assert_eq!(m.version, expected, "{}", m.name);
        }
    }
}
