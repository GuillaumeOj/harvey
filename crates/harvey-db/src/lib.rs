//! Connection factory, migrations, SQL repositories, ids and clock primitives.
//!
//! Hosts `id::Id` and `time::Clock` (re-exported by `harvey-core`).
//!
//! Allowed workspace dependencies: none.

pub mod connect;
pub mod error;
pub mod id;
pub mod maintenance;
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

pub use connect::{Db, DbConfig, OpenRole, OpenStatus};
pub use error::DbError;
#[cfg(feature = "migrate")]
pub use maintenance::MaintenanceHooks;
pub use maintenance::{Generation, MaintenanceOp, MaintenanceStatus};
#[cfg(feature = "maintenance-holder")]
pub use maintenance::{MaintenanceGuard, Recovery, recover};
pub use migration::{LATEST_SCHEMA_VERSION, MIGRATIONS, Migration};
pub use paths::{Channel, DataDir, LocalDir};
pub use tx::{Jitter, RetryPolicy, ScopedFuture, TxError, TxFuture, read, write};

/// The crate's stderr log (migration runner, maintenance holder), prefixed `harvey-db:`. Callers pass versions,
/// operation names, generation numbers and error keys only: `DbError`'s `Display` holds no SQL, path or value.
#[cfg(feature = "maintenance-holder")] // `migrate` enables `maintenance-holder`.
pub(crate) fn log(message: &str) {
    eprintln!("harvey-db: {message}");
}
