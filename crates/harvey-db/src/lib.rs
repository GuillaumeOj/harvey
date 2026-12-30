//! Connection factory, migrations, SQL repositories, ids and clock primitives.
//!
//! Hosts `id::Id` and `time::Clock` (re-exported by `harvey-core`).
//!
//! Allowed workspace dependencies: none.

mod atomic_file;
pub mod connect;
pub mod error;
pub mod high_water_marks;
pub mod id;
pub mod local_settings;
pub mod maintenance;
#[cfg(feature = "migrate")]
pub mod migrate;
mod migration;
#[cfg(feature = "migrate")]
#[doc(hidden)]
pub mod migration_files;
pub mod paths;
pub mod repos;
#[cfg(feature = "restore")]
pub mod restore;
mod text_value;
pub mod time;
pub mod tx;

pub use connect::{Db, DbConfig, OpenRole, OpenStatus, read_only_pool};
pub use error::DbError;
pub use high_water_marks::HighWaterMarks;
pub use local_settings::LocalSettingsFile;
#[cfg(feature = "migrate")]
pub use maintenance::MaintenanceHooks;
pub use maintenance::{Generation, MaintenanceOp, MaintenanceStatus, ManagedDb};
#[cfg(feature = "maintenance-holder")]
pub use maintenance::{MaintenanceGuard, Recovery, recover};
pub use migration::{LATEST_SCHEMA_VERSION, MIGRATIONS, Migration};
pub use paths::{Channel, DataDir, LocalDir, real_home};
pub use tx::{Jitter, RetryPolicy, ScopedFuture, TxError, TxFuture, read, read_stream, write};

/// The crate's stderr log (migration runner, maintenance holder, `ManagedDb` reconnects), prefixed `harvey-db:`.
/// Callers pass versions, operation names, generation numbers and error keys only: `DbError`'s `Display` holds no SQL,
/// path or value.
pub(crate) fn log(message: &str) {
    eprintln!("harvey-db: {message}");
}
