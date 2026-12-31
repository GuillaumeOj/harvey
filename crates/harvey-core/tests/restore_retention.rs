//! [`KeepRetention`]: what a restore does to the three retention settings.

mod backup_common;
mod restore_common;

use std::sync::Arc;
use std::sync::atomic::Ordering;

use harvey_core::backup::restore::{AlwaysLocal, KeepRetention, RestoreHook, RestoreRegistry};
use restore_common::*;
use sqlx::{Connection, Row};

const ALL_HOURS: &str = "backup.retention.all_hours";
const DAILY_DAYS: &str = "backup.retention.daily_days";
const MONTHLY_MONTHS: &str = "backup.retention.monthly_months";

/// The value of `key` is `value`, as `updated_at` says.
fn set(key: &str, value: &str, updated_at: &str) -> String {
    format!(
        "INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by) \
         SELECT '{key}', '{value}', '{updated_at}', '{updated_at}', id, id FROM user WHERE true \
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"
    )
}

async fn env() -> Env {
    let mut registry = RestoreRegistry::default();
    registry.register_hook(Arc::new(KeepRetention));
    let env = Env::with(registry, Arc::new(AlwaysLocal)).await;
    env.hook.quiet.store(true, Ordering::SeqCst);
    env
}

/// The retention rows of the live database: key, value and date of the last change.
async fn rows(env: &Env) -> Vec<(String, String, String)> {
    let mut conn = env.live_conn().await;
    let rows = sqlx::query(
        "SELECT key, value_json, updated_at FROM settings WHERE key LIKE 'backup.retention.%' ORDER BY key",
    )
    .fetch_all(&mut conn)
    .await
    .unwrap();
    conn.close().await.unwrap();
    rows.iter()
        .map(|row| (row.get(0), row.get(1), row.get(2)))
        .collect()
}

fn row(key: &str, value: &str, updated_at: &str) -> (String, String, String) {
    (key.into(), value.into(), updated_at.into())
}

#[tokio::test]
async fn a_restore_keeps_the_live_values() {
    let env = env().await;
    // In the backup: the first two are set, the third is not.
    env.exec(&set(ALL_HOURS, "2", "then")).await;
    env.exec(&set(DAILY_DAYS, "3", "then")).await;
    let path = env.backup().await;
    // Since: one changed, one as it was, one set for the first time.
    env.exec(&set(ALL_HOURS, "200", "now")).await;
    env.exec(&set(MONTHLY_MONTHS, "24", "now")).await;

    env.commit(&env.prepared(&path).await).await.unwrap();
    assert_eq!(
        rows(&env).await,
        [
            row(ALL_HOURS, "200", "now"),
            row(DAILY_DAYS, "3", "then"),
            row(MONTHLY_MONTHS, "24", "now")
        ]
    );
}

#[tokio::test]
async fn a_new_mac_takes_the_values_of_the_backup() {
    let env = env().await;
    env.exec(&set(ALL_HOURS, "2", "then")).await;
    env.exec(&set(DAILY_DAYS, "3", "then")).await;
    env.exec(&set(MONTHLY_MONTHS, "4", "then")).await;
    let path = env.backup().await;
    let chosen = rows(&env).await;
    env.exec("DELETE FROM settings WHERE key LIKE 'backup.retention.%'")
        .await;

    env.commit(&env.prepared(&path).await).await.unwrap();
    assert_eq!(rows(&env).await, chosen);
    assert_eq!(chosen.len(), 3);
}

#[tokio::test]
async fn a_live_value_that_is_not_valid_leaves_the_restored_one() {
    let env = env().await;
    env.exec(&set(ALL_HOURS, "2", "then")).await;
    env.exec(&set(DAILY_DAYS, "3", "then")).await;
    let path = env.backup().await;
    env.exec(&set(ALL_HOURS, "0", "now")).await;
    env.exec(&set(DAILY_DAYS, "90", "now")).await;

    env.commit(&env.prepared(&path).await).await.unwrap();
    let expected = [row(ALL_HOURS, "2", "then"), row(DAILY_DAYS, "90", "now")];
    assert_eq!(rows(&env).await, expected);
}

#[tokio::test]
async fn live_values_that_cannot_be_read_do_not_stop_the_restore() {
    let env = env().await;
    env.exec(&set(ALL_HOURS, "2", "then")).await;
    let path = env.backup().await;
    env.exec("ALTER TABLE settings RENAME TO damaged").await;

    env.commit(&env.prepared(&path).await).await.unwrap();
    assert_eq!(rows(&env).await, [row(ALL_HOURS, "2", "then")]);
}

#[tokio::test]
async fn the_hook_stands_a_second_run() {
    let live = env().await;
    live.exec(&set(ALL_HOURS, "200", "now")).await;
    let prepared = env().await;
    prepared.exec(&set(ALL_HOURS, "2", "then")).await;
    prepared.exec(&set(DAILY_DAYS, "3", "then")).await;

    let (mut from, mut to) = (live.live_conn().await, prepared.live_conn().await);
    for _ in 0..2 {
        KeepRetention.before_copy(&mut from, &mut to).await.unwrap();
    }
    to.close().await.unwrap();
    let expected = [row(ALL_HOURS, "200", "now"), row(DAILY_DAYS, "3", "then")];
    assert_eq!(rows(&prepared).await, expected);
}
