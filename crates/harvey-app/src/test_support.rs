//! What the tests of several modules share, besides [`startup::testing`](crate::startup::testing).

use std::path::Path;
use std::sync::Arc;

use harvey_core::SystemClock;
use harvey_db::{Db, MaintenanceGuard, MaintenanceOp};
use serde::de::DeserializeOwned;
use serde_json::Value;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};
use tauri::test::MockRuntime;
use tauri::utils::config::WindowConfig;
use tauri::{App, WebviewWindow};

use crate::startup::testing::data_dir;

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

/// Runs `sql` on the database of `root`, outside the app.
pub async fn sql(root: &Path, sql: &'static str) {
    let options = SqliteConnectOptions::new().filename(data_dir(root).database());
    let mut conn = options.connect().await.unwrap();
    sqlx::raw_sql(sql).execute(&mut conn).await.unwrap();
    conn.close().await.unwrap();
}

/// A mock window with only a label.
pub fn open_window(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    let config = WindowConfig {
        label: label.into(),
        ..WindowConfig::default()
    };
    crate::guarded_window(app.handle(), &config)
        .unwrap()
        .build()
        .unwrap()
}
