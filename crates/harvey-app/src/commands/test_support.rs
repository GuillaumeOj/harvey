//! What the command tests of the entities share: an app over a temporary database.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use harvey_core::{CoreError, Id};
use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::test::{MockRuntime, mock_app};
use tauri::{App, Manager, State};

use crate::events::EntityChanged;
use crate::startup::testing::{boot_in, data_dir, fake_platform};
use crate::startup::{Startup, take_app_lock};

/// An app over a temporary database, so that the commands are called as they are, and the events of its change feed.
pub(super) struct Fixture {
    app: App<MockRuntime>,
    events: Arc<Mutex<Vec<EntityChanged>>>,
    /// Last: fields drop in order, and the database must close before its directory goes.
    _tmp: tempfile::TempDir,
}

impl Fixture {
    pub(super) async fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let startup = Startup::pending(take_app_lock(&data_dir(tmp.path())).unwrap());
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&events);
        startup.finish(
            boot_in(
                tmp.path(),
                fake_platform(),
                move |event| sink.lock().unwrap().push(event),
                |_| {},
            )
            .await,
        );
        let app = mock_app();
        app.manage(startup);
        Self {
            app,
            events,
            _tmp: tmp,
        }
    }

    pub(super) fn startup(&self) -> State<'_, Startup> {
        self.app.state()
    }

    /// The events so far, once one for each of `entities` has arrived.
    pub(super) async fn events_for(&self, entities: &[&str]) -> Vec<EntityChanged> {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let seen = self.events.lock().unwrap().clone();
                if entities
                    .iter()
                    .all(|entity| seen.iter().any(|e| e.entity == *entity))
                {
                    return seen;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("no entity_changed event")
    }

    /// Creates a table with `create` and makes it reference the record `id` with `insert`.
    pub(super) async fn reference(&self, create: &'static str, insert: &'static str, id: Id) {
        let ctx = self.startup().services().await.unwrap().ctx();
        harvey_db::write(ctx.db(), |c| {
            Box::pin(async move {
                sqlx::raw_sql(create).execute(&mut *c).await?;
                sqlx::query(insert).bind(id).execute(c).await?;
                Ok::<_, CoreError>(())
            })
        })
        .await
        .unwrap();
    }
}

/// An argument as the webview sends it.
pub(super) fn parse<T: DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).unwrap()
}
