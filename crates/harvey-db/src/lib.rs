//! Connection factory, migrations, SQL repositories, ids and clock primitives.
//!
//! Hosts `Id` and `Clock` (re-exported by `harvey-core`).
//!
//! Allowed workspace dependencies: none.

pub mod connect;
pub mod error;
#[cfg(feature = "migrate")]
pub mod migrate;
mod migration;
#[cfg(feature = "migrate")]
#[doc(hidden)]
pub mod migration_files;
pub mod paths;
pub mod tx;

pub use connect::{Db, DbConfig, OpenRole, OpenStatus};
pub use error::DbError;
pub use migration::{LATEST_SCHEMA_VERSION, MIGRATIONS, Migration};
pub use paths::{Channel, DataDir, LocalDir};
pub use tx::{Jitter, RetryPolicy, read, write};
