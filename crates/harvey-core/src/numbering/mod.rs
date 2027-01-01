//! Owned by SPEC §3.4 Matter reference numbering (FR-30 – FR-34, Appendix B): the numbering pattern grammar, the
//! reference counters and the schemes.
//!
//! - [`Pattern`]: a parsed pattern; [`Pattern::parse`] reads it and `Display` prints it back.
//! - [`validate`]: every error of a pattern with its reset, scope and target.
//! - [`render`]: the reference of one sequence value; [`period_key`] and [`scope_key`] name its counter.
//! - [`PRESETS`]: the schemes offered to the user; [`NumberingPreset`] is one with an example of today.
//! - [`allocate`]: the next unique reference, in the transaction that inserts the record. [`REFERENCE_COLUMNS`] says
//!   where references are stored.
//! - [`NumberingService`]: get, change and preview a scheme, and set its next value.
//! - `NumberingCounters` (feature `backup`): the counters through a restore.
//!
//! Errors and logs never carry a pattern, a reference or a code, and `Debug` output never carries the user's (that of
//! a [`NumberingPreset`] shows its built-in pattern and its made-up example).

mod allocate;
mod counter;
mod error;
mod pattern;
mod registry;
mod render;
#[cfg(feature = "backup")]
mod restore;
mod service;
mod types;
mod validate;

#[cfg(any(test, feature = "test-util"))]
pub use allocate::allocate_with_columns;
pub use allocate::{AllocateCtx, allocate, creation_date};
pub use error::NumberingError;
pub use pattern::{MAX_PATTERN_CHARS, Pattern};
pub use registry::{REFERENCE_COLUMNS, ReferenceColumn};
pub use render::{RenderCtx, missing_codes, period_key, render, scope_key};
#[cfg(feature = "backup")]
pub use restore::NumberingCounters;
pub use service::NumberingService;
pub(crate) use service::{apply_scheme, current_scheme, preview_active};
pub use types::{
    NumberingIssue, NumberingPreset, NumberingPresetId, NumberingPreview, NumberingPreviewInput,
    NumberingReset, NumberingScheme, NumberingScope, NumberingSetNext, NumberingState,
    NumberingTarget, NumberingUpdate, PRESETS, PresetDef,
};
pub(crate) use types::{preset, presets};
pub use validate::validate;

use crate::Id;

/// The id of the matter scheme that the database is created with (migration `0010_numbering.sql`).
pub(crate) const SEEDED_MATTER_SCHEME_ID: Id =
    Id::from_u128_unchecked(0x0190_a5c0_0000_7000_8000_0000_0000_0002);

/// The `change_log.entity` of a scheme change, and the `NotFound` of a target without a scheme.
pub const SCHEME_ENTITY: &str = "numbering_scheme";

/// The `change_log.entity` of `set_next`; its entity id is the scheme's.
pub const COUNTER_ENTITY: &str = "numbering_counter";
