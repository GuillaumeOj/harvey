//! Owned by SPEC §3.4 Matter reference numbering (FR-30 – FR-34, Appendix B): the numbering pattern grammar, its
//! validation and the rendering of a reference. Nothing here does I/O.
//!
//! - [`Pattern`]: a parsed pattern; [`Pattern::parse`] reads it and `Display` prints it back.
//! - [`validate`]: every error of a pattern with its reset, scope and target.
//! - [`render`]: the reference of one sequence value; [`period_key`] and [`scope_key`] name its counter.
//! - [`PRESETS`]: the schemes offered to the user.
//!
//! Errors and logs never carry a pattern, a reference or a code, and `Debug` output never carries the user's (that of
//! a [`NumberingPreset`] shows its built-in pattern).

mod error;
mod pattern;
mod render;
mod types;
mod validate;

pub use error::NumberingError;
pub use pattern::{MAX_PATTERN_CHARS, Pattern};
pub use render::{RenderCtx, period_key, render, scope_key};
pub use types::{NumberingPreset, NumberingReset, NumberingScope, NumberingTarget, PRESETS};
pub use validate::validate;
