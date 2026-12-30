//! What the tests of several modules share, besides [`startup::testing`](crate::startup::testing).

use std::sync::Arc;

use harvey_core::SystemClock;
use harvey_db::{Db, MaintenanceGuard, MaintenanceOp};
use serde::de::DeserializeOwned;
use serde_json::Value;

/// A command argument as the webview sends it.
pub fn parse<T: DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).unwrap()
}

/// A restore that starts on `db`, until the guard's `finish`.
pub async fn restore_guard(db: &Db) -> MaintenanceGuard {
    MaintenanceGuard::acquire(db, MaintenanceOp::Restore, Arc::new(SystemClock))
        .await
        .unwrap()
}
