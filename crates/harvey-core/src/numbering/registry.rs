//! Where the references of each target are stored, so that a number already used is not given again.

use super::NumberingTarget;

/// A column that holds references of one target.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReferenceColumn {
    /// Whose references it holds.
    pub target: NumberingTarget,
    /// The table, `[a-z_][a-z0-9_]*`.
    pub table: &'static str,
    /// The column, `[a-z_][a-z0-9_]*`.
    pub column: &'static str,
}

/// Every reference column: each feature that stores references appends its column here (#70: `matter.reference`), or
/// [`allocate`](super::allocate) may give a number that a record already has.
pub const REFERENCE_COLUMNS: &[ReferenceColumn] = &[];
