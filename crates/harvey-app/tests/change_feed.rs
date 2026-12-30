//! The change feed end to end: `startup::boot` on a temp database, and a second `Db` (another process: MCP, the
//! widget) writing `change_log`.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use harvey_app::events::{EntityChanged, EntitySource};
use harvey_app::export::Exporter;
use harvey_app::restore::RestoreShell;
use harvey_app::startup::{AppState, Platform, boot};
use harvey_core::backup::{FakeKeyStore, FakePlatform};
use harvey_db::{DataDir, Db, DbConfig, DbError, LATEST_SCHEMA_VERSION, LocalDir, OpenRole, write};
use sqlx::AssertSqlSafe;
use tauri::Manager;
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

const PERIOD: Duration = Duration::from_millis(20);
const WAIT: Duration = Duration::from_secs(5);

struct Harness {
    _tmp: tempfile::TempDir,
    _state: AppState,
    other: Db,
    events: UnboundedReceiver<EntityChanged>,
}

fn data_dir(root: &Path) -> DataDir {
    DataDir::from_path(root.join("Harvey")).unwrap()
}

/// Boots the app on a fresh database (after `seed` ran on it), and opens a second `Db` as another writer.
async fn harness(seed: &[(&str, &str, &str)]) -> Harness {
    let tmp = tempfile::tempdir().unwrap();
    let dir = data_dir(tmp.path());
    // Migrate first so rows can be written before the feed starts.
    let other = Db::open(DbConfig::new(
        dir.clone(),
        OpenRole::App {
            latest_version: LATEST_SCHEMA_VERSION,
        },
    ))
    .await
    .unwrap();
    harvey_core::migrate::run(&other, &harvey_core::migrate::NoopHooks)
        .await
        .unwrap();
    insert(&other, seed).await;

    let (tx, events) = unbounded_channel();
    let platform = Platform {
        keys: Arc::new(FakeKeyStore::new()),
        folders: Arc::new(FakePlatform::new()),
        clock: Arc::new(harvey_core::SystemClock),
    };
    let local = LocalDir::from_path(tmp.path().join("Local")).unwrap();
    let emit = move |e| {
        let _ = tx.send(e);
    };
    let app = tauri::test::mock_app();
    app.manage(Arc::new(Exporter::platform(app.handle())));
    let shell = RestoreShell::new(app.handle());
    let state = boot(dir, local, platform, PERIOD, emit, |_| {}, shell)
        .await
        .unwrap();
    Harness {
        _tmp: tmp,
        _state: state,
        other,
        events,
    }
}

async fn exec(db: &Db, sql: &str) {
    write::<_, DbError, _>(db, |c| {
        Box::pin(async move {
            sqlx::query(AssertSqlSafe(sql.to_owned()))
                .execute(&mut *c)
                .await?;
            Ok(())
        })
    })
    .await
    .unwrap();
}

/// `(entity, entity_id, source)` rows, one transaction each.
async fn insert(db: &Db, rows: &[(&str, &str, &str)]) {
    for &(entity, id, source) in rows {
        exec(
            db,
            &format!(
                "INSERT INTO change_log (entity, entity_id, action, source, user_id, at) \
                 VALUES ('{entity}', '{id}', 'update', '{source}', (SELECT id FROM user LIMIT 1), \
                 '2026-01-01T00:00:00.000Z')"
            ),
        )
        .await;
    }
}

impl Harness {
    async fn next(&mut self) -> EntityChanged {
        tokio::time::timeout(WAIT, self.events.recv())
            .await
            .expect("an event in time")
            .expect("feed alive")
    }

    /// Asserts nothing arrives for a few periods.
    async fn quiet(&mut self) {
        tokio::time::sleep(PERIOD * 5).await;
        assert_eq!(self.events.try_recv().ok(), None);
    }
}

fn event(entity: &str, ids: &[&str], source: EntitySource) -> EntityChanged {
    EntityChanged {
        entity: entity.into(),
        ids: ids.iter().map(|&id| id.to_owned()).collect(),
        source,
    }
}

#[tokio::test]
async fn rows_from_another_writer_arrive_grouped_and_history_is_not_replayed() {
    let mut h = harness(&[("person", "old", "app")]).await;
    h.quiet().await;

    // One transaction, so one poll sees every row.
    exec(
        &h.other,
        "INSERT INTO change_log (entity, entity_id, action, source, user_id, at) \
         SELECT column1, column2, 'update', column3, (SELECT id FROM user LIMIT 1), '2026-01-01T00:00:00.000Z' \
         FROM (VALUES ('person', 'p1', 'mcp'), ('matter', 'm1', 'widget'), ('person', 'p2', 'mcp'), \
                      ('person', 'p1', 'mcp'))",
    )
    .await;
    assert_eq!(
        h.next().await,
        event("person", &["p1", "p2"], EntitySource::Mcp)
    );
    assert_eq!(
        h.next().await,
        event("matter", &["m1"], EntitySource::Widget)
    );
    h.quiet().await;
}

#[tokio::test]
async fn a_burst_is_one_wildcard() {
    let mut h = harness(&[]).await;
    exec(
        &h.other,
        "INSERT INTO change_log (entity, entity_id, action, source, user_id, at) \
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1001) \
         SELECT 'person', 'p' || i, 'update', 'mcp', (SELECT id FROM user LIMIT 1), '2026-01-01T00:00:00.000Z' \
         FROM n",
    )
    .await;
    assert_eq!(h.next().await, EntityChanged::wildcard(EntitySource::Mcp));
    h.quiet().await;
}

#[tokio::test]
async fn ids_going_down_emit_a_wildcard_and_the_feed_recovers() {
    let mut h = harness(&[("person", "a", "app"), ("person", "b", "app")]).await;
    exec(
        &h.other,
        "DELETE FROM change_log WHERE id = (SELECT MAX(id) FROM change_log)",
    )
    .await;
    assert_eq!(h.next().await, EntityChanged::wildcard(EntitySource::App));
    h.quiet().await;

    insert(&h.other, &[("matter", "m", "widget")]).await;
    assert_eq!(
        h.next().await,
        event("matter", &["m"], EntitySource::Widget)
    );
}

#[tokio::test]
async fn a_new_generation_emits_a_wildcard() {
    let mut h = harness(&[]).await;
    exec(
        &h.other,
        "UPDATE maintenance SET generation = generation + 1 WHERE id = 1",
    )
    .await;
    assert_eq!(h.next().await, EntityChanged::wildcard(EntitySource::App));
    h.quiet().await;

    insert(&h.other, &[("person", "p", "app")]).await;
    assert_eq!(h.next().await, event("person", &["p"], EntitySource::App));
}
