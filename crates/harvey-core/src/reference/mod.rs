//! Configurable reference lists (SPEC §3.2, #39): the `ref_value` table, its rules, the French defaults and the
//! helpers other services use to read a list inside their own transaction.
//!
//! - [`ReferenceService`]: list, create, update, reorder, (de)activate, delete, and the first-start seed.
//! - [`in_tx`]: helpers on an open transaction (`&mut SqliteConnection`); the functions of this module with the same
//!   names are their [`Ctx`](crate::Ctx) variants.
//! - [`REF_USAGES`]: the columns that reference a list, for `in_use` and the delete rule.
//!
//! Logs carry ids, list names and error keys only, never labels.

mod helpers;
mod seed;
mod service;
mod types;
mod usage;

pub use helpers::{
    RefAssignment, default_for, ensure_in_list, in_tx, semantic_of, values_with_semantic,
};
pub use seed::{SEED, SeedValue};
pub use service::ReferenceService;
pub use types::{
    ClientSemantic, InvoiceSemantic, MatterSemantic, ProspectSemantic, ProvisionSemantic, RefColor,
    RefCreate, RefList, RefPatch, RefSemantic, RefTag, RefValue, StatusSemantic,
};
pub use usage::{REF_USAGES, RefUsage};

/// The `change_log.entity` of every reference-list change.
pub const ENTITY: &str = "ref_value";

/// `NotFound` for a `ref_value` id.
pub(crate) const NOT_FOUND: crate::CoreError = crate::CoreError::NotFound { entity: ENTITY };
