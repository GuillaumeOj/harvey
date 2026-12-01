//! Connection factory, migrations, SQL repositories, ids and clock primitives.
//!
//! Hosts `Id` and `Clock` (re-exported by `harvey-core`).
//!
//! Allowed workspace dependencies: none.

pub mod error;
pub mod paths;

pub use error::DbError;
pub use paths::{Channel, DataDir, LocalDir};
