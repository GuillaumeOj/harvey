//! Connection factory, migrations, SQL repositories, ids and clock primitives.
//!
//! Hosts `Id` and `Clock` (re-exported by `harvey-core`).
//!
//! Allowed workspace dependencies: none.

pub mod connect;
pub mod error;
pub mod paths;
pub mod tx;

pub use connect::{Db, DbConfig, OpenRole, OpenStatus};
pub use error::DbError;
pub use paths::{Channel, DataDir, LocalDir};
pub use tx::{Jitter, RetryPolicy, read, write};
