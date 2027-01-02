//! Domain model, services and business rules.
//!
//! No Tauri, no EventKit, no direct filesystem access. Owns the `FileResolver`
//! and the `Repository` unit-of-work traits.
//!
//! Allowed workspace dependencies: `harvey-db`, `harvey-calendar`, `harvey-backup` (feature `backup`, Harvey.app only).

#![warn(missing_docs)]

pub mod actor;
pub mod ctx;
pub mod error;
mod fields;
pub mod fold;
pub mod harvey_url;
mod identifiers;
pub mod linked_data;
pub mod links;
mod order;
pub mod privacy;
pub mod repo;
pub mod telemetry;
mod text_enum;
pub mod units;
pub mod versioned;

#[cfg(feature = "backup")]
pub mod backup;
pub mod billing;
pub mod calendar;
pub mod contacts;
pub mod dashboard;
pub mod files;
pub mod matters;
pub mod mcp_policy;
pub mod notes;
pub mod numbering;
pub mod onboarding;
pub mod reference;
pub mod richtext;
pub mod search;
pub mod settings;
pub mod time;

pub use actor::{Actor, Source};
pub use ctx::Ctx;
pub use error::CoreError;
pub use harvey_db::id::{Entity, EntityId, Id, SEEDED_USER_ID, UserId};
/// The migration runner (feature `migrate`, Harvey.app only).
#[cfg(feature = "migrate")]
pub use harvey_db::migrate;
#[cfg(feature = "test-util")]
pub use harvey_db::time::FakeClock;
pub use harvey_db::time::{Clock, LocalDate, SystemClock, UtcInstant};
pub use harvey_db::{Db, TxFuture};
pub use repo::{
    Action, Change, EntityKey, Repository, WriteTx, ensure_version, redact_change_log, touch,
};
pub use versioned::{Patch, PatchValue, update_if_unmodified};
