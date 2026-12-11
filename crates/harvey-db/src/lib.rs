//! Connection factory, migrations, SQL repositories, ids and clock primitives.
//!
//! Hosts `id::Id` and `time::Clock` (re-exported by `harvey-core`).
//!
//! Allowed workspace dependencies: none.

pub mod connect;
pub mod error;
pub mod id;
#[cfg(feature = "migrate")]
pub mod migrate;
mod migration;
#[cfg(feature = "migrate")]
#[doc(hidden)]
pub mod migration_files;
pub mod paths;
mod text_value;
pub mod time;
pub mod tx;

pub use connect::{Db, DbConfig, OpenRole, OpenStatus, read_only_pool};
pub use error::DbError;
pub use migration::{LATEST_SCHEMA_VERSION, MIGRATIONS, Migration};
pub use paths::{Channel, DataDir, LocalDir};
pub use tx::{Jitter, RetryPolicy, ScopedFuture, TxError, TxFuture, read, write};
