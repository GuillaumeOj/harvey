//! The linked-data registry (#54): the columns that keep a person or a company from being hard-deleted (FR-08).

/// A column that references a contact through a foreign key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LinkedData {
    /// The referenced table: `"person"` or `"company"`.
    pub target: &'static str,
    /// The referencing table, `[a-z_][a-z0-9_]*`.
    pub table: &'static str,
    /// The referencing column, `[a-z_][a-z0-9_]*`.
    pub column: &'static str,
}

/// Every referencing column but those of `contact_point`, which belongs to its owner and is deleted with it. Empty
/// until #56, #57 and #71 append theirs: `tests/schema_registries.rs` fails on a foreign key that is missing here.
pub const LINKED_DATA: &[LinkedData] = &[];

/// The `(table, column)` pairs of `links` that reference `target`.
pub(crate) fn columns_of(links: &[LinkedData], target: &str) -> Vec<(&'static str, &'static str)> {
    links
        .iter()
        .filter(|l| l.target == target)
        .map(|l| (l.table, l.column))
        .collect()
}
