//! The pinned and the recent matters on a temporary database (#74): the order of the pins, the 20 recent matters, the
//! archive hook, what a privacy hides, and the audit rows.

mod common;

use std::io::{self, Write};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::T0;
use common::contacts::{Fixture, Log, invalid, not_found};
use harvey_core::contacts::{Client, ClientArchiveOptions, ContactService};
use harvey_core::matters::{
    ArchiveHooks, DisplayPrivacy, HookFuture, MATTER_ARCHIVED_HOOKS, Matter, MatterArchivedHook,
    MatterPatch, MatterService,
};
use harvey_core::reference::RefList;
use harvey_core::{CoreError, Id, UtcInstant, WriteTx};
use serde_json::{Value, json};
use tokio::sync::Notify;

const NO_MATTER: CoreError = not_found("matter");
const MISMATCH: CoreError = invalid("ids", "matter.pins_mismatch");
const CASCADE: ClientArchiveOptions = ClientArchiveOptions {
    archive_open_matters: true,
};

/// `T0` and `minutes`.
fn minute(minutes: i64) -> UtcInstant {
    UtcInstant::from_millisecond_unchecked(T0.as_millisecond() + minutes * 60_000)
}

/// A seeded database with one client.
struct World {
    f: Fixture,
    client: Client,
    matters: MatterService,
}

impl World {
    async fn new() -> Self {
        let f = Fixture::seeded().await;
        let input = json!({
            "stage": "client", "new_person": { "first_name": "Jeanne", "last_name": "Dupont" },
        });
        let input = serde_json::from_value(input).unwrap();
        let client = f.svc.client_create(input).await.unwrap();
        let matters = MatterService::new(f.ctx.clone());
        Self { f, client, matters }
    }

    async fn matter(&self) -> Matter {
        let input = json!({ "client_id": self.client.id, "title": "Divorce" });
        let input = serde_json::from_value(input).unwrap();
        self.matters.create(input).await.unwrap()
    }

    async fn ids<const N: usize>(&self) -> [Id; N] {
        let mut ids = [Id::new(); N];
        for id in &mut ids {
            *id = self.matter().await.id;
        }
        ids
    }

    /// New matters, pinned in this order.
    async fn pinned<const N: usize>(&self) -> [Id; N] {
        let ids = self.ids().await;
        for id in ids {
            self.matters.pin(id).await.unwrap();
        }
        ids
    }

    /// `(matter_id, position)` of every pin, in their order.
    async fn pins(&self) -> Vec<(Id, i64)> {
        self.rows("SELECT matter_id, position FROM pinned_matter ORDER BY position")
            .await
    }

    /// The recent matters, the latest used first.
    async fn recents(&self) -> Vec<(Id, UtcInstant)> {
        self.rows("SELECT matter_id, last_used_at FROM recent_matter ORDER BY last_used_at DESC")
            .await
    }

    async fn rows<T>(&self, sql: &'static str) -> Vec<(Id, T)>
    where
        T: Send + Unpin + for<'r> sqlx::Decode<'r, sqlx::Sqlite> + sqlx::Type<sqlx::Sqlite>,
    {
        self.f
            .ctx
            .read(|c| Box::pin(async move { Ok(sqlx::query_as(sql).fetch_all(c).await?) }))
            .await
            .unwrap()
    }

    /// The matters of `quick_matters`.
    async fn quick(&self, limit: u32) -> Vec<Id> {
        let found = self.matters.quick_matters(limit, DisplayPrivacy::Full);
        let found = found.await.unwrap();
        found.into_iter().map(|line| line.matter_id).collect()
    }

    /// The `change_log` rows after the first `skip`.
    async fn since(&self, skip: usize) -> Vec<Log> {
        self.f.log().await.split_off(skip)
    }

    async fn log_len(&self) -> usize {
        self.f.log().await.len()
    }
}

/// `(what, matter)` of each row.
fn summary(log: &[Log]) -> Vec<(&str, &str)> {
    log.iter()
        .map(|row| (row.what.as_str(), row.id.as_str()))
        .collect()
}

fn positions(ids: &[Id]) -> Vec<(Id, i64)> {
    ids.iter().copied().zip(0..).collect()
}

// --- pins ---------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn pin_adds_last_and_twice_writes_once() {
    let w = World::new().await;
    let [a, b] = w.ids().await;
    let before = w.matters.get(a, false).await.unwrap();
    assert!(!before.pinned);
    let skip = w.log_len().await;

    let pinned = w.matters.pin(a).await.unwrap();
    assert!(pinned.pinned);
    assert_eq!(pinned.updated_at, before.updated_at);
    assert!(w.matters.pin(b).await.unwrap().pinned);
    assert!(w.matters.pin(a).await.unwrap() == pinned);
    assert_eq!(w.pins().await, positions(&[a, b]));

    let log = w.since(skip).await;
    assert_eq!(
        summary(&log),
        [
            ("pinned_matter create", a.to_string().as_str()),
            ("pinned_matter create", b.to_string().as_str()),
        ]
    );
    assert_eq!(log[0].before, None);
    let user = harvey_db::id::SEEDED_USER_ID.to_string();
    assert_eq!(
        log[1].after,
        Some(json!({
            "matter_id": b, "position": 1, "created_at": T0, "updated_at": T0, "created_by": user, "updated_by": user,
        }))
    );
}

#[tokio::test]
async fn unpin_closes_the_gap_and_twice_writes_once() {
    let w = World::new().await;
    let [a, b, c] = w.pinned().await;
    let updated_at = w.matters.get(b, false).await.unwrap().updated_at;
    let skip = w.log_len().await;

    let unpinned = w.matters.unpin(b).await.unwrap();
    assert!(!unpinned.pinned);
    assert_eq!(unpinned.updated_at, updated_at);
    assert!(w.matters.unpin(b).await.unwrap() == unpinned);
    assert_eq!(w.pins().await, positions(&[a, c]));

    let log = w.since(skip).await;
    assert_eq!(
        summary(&log),
        [
            ("pinned_matter delete", b.to_string().as_str()),
            ("pinned_matter update", c.to_string().as_str()),
        ]
    );
    assert_eq!(log[0].before.as_ref().unwrap()["position"], 1);
    assert_eq!(log[0].after, None);
    let side =
        |position: i64, updated_at| json!({ "position": position, "updated_at": updated_at });
    assert_eq!(log[1].before, Some(side(2, minute(0))));
    let after = UtcInstant::from_millisecond_unchecked(T0.as_millisecond() + 1);
    assert_eq!(log[1].after, Some(side(1, after)));
}

#[tokio::test]
async fn an_unknown_or_archived_matter_is_not_pinned() {
    let w = World::new().await;
    let id = w.matter().await.id;
    w.matters.archive(id).await.unwrap();
    let skip = w.log_len().await;
    for done in [
        w.matters.pin(Id::new()).await,
        w.matters.unpin(Id::new()).await,
    ] {
        assert_eq!(done.unwrap_err(), NO_MATTER);
    }
    assert_eq!(
        w.matters.pin(id).await.unwrap_err(),
        invalid("matter_id", "matter.archived")
    );
    assert!(!w.matters.unpin(id).await.unwrap().pinned);
    assert_eq!(w.pins().await, []);
    assert_eq!(w.log_len().await, skip);
}

#[tokio::test]
async fn reorder_takes_every_pin_exactly_once() {
    let w = World::new().await;
    let [a, b, c] = w.pinned().await;
    let other = w.matter().await.id;
    let skip = w.log_len().await;
    for wrong in [
        vec![],
        vec![a, b],
        vec![a, b, b],
        vec![a, b, other],
        vec![a, b, c, other],
        vec![a, b, c, c],
    ] {
        let refused = w.matters.reorder_pins(&wrong).await;
        assert_eq!(refused, Err(MISMATCH), "{wrong:?}");
    }
    w.matters.reorder_pins(&[a, b, c]).await.unwrap();
    assert_eq!(w.log_len().await, skip, "nothing moved");

    w.matters.reorder_pins(&[b, a, c]).await.unwrap();
    assert_eq!(w.pins().await, positions(&[b, a, c]));
    assert_eq!(
        summary(&w.since(skip).await),
        [
            ("pinned_matter update", b.to_string().as_str()),
            ("pinned_matter update", a.to_string().as_str()),
        ]
    );
}

// --- recents ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn touch_keeps_the_latest_instant() {
    let w = World::new().await;
    let matter = w.matter().await;
    let skip = w.log_len().await;
    for (at, want) in [(5, 5), (5, 5), (3, 5), (8, 8)] {
        w.matters.touch_recent(matter.id, minute(at)).await.unwrap();
        assert_eq!(w.recents().await, [(matter.id, minute(want))]);
    }
    let log = w.since(skip).await;
    let id = matter.id.to_string();
    assert_eq!(
        summary(&log),
        [
            ("recent_matter touch", id.as_str()),
            ("recent_matter touch", id.as_str())
        ]
    );
    assert_eq!(log[0].before, None);
    let after = log[0].after.as_ref().unwrap();
    assert_eq!(after["matter_id"], json!(matter.id));
    assert_eq!(after["last_used_at"], json!(minute(5)));
    assert_eq!(
        log[1].before.as_ref().unwrap()["last_used_at"],
        json!(minute(5))
    );
    assert_eq!(
        log[1].after.as_ref().unwrap()["last_used_at"],
        json!(minute(8))
    );
    assert!(w.matters.get(matter.id, false).await.unwrap() == matter);

    let unknown = w.matters.touch_recent(Id::new(), T0).await;
    assert_eq!(unknown, Err(NO_MATTER));
}

#[tokio::test]
async fn twenty_recents_are_kept() {
    let w = World::new().await;
    let ids = w.ids::<22>().await;
    for (id, at) in ids.into_iter().zip(1..).take(20) {
        w.matters.touch_recent(id, minute(at)).await.unwrap();
    }
    let skip = w.log_len().await;
    // Older than the 20: it would be dropped at once.
    w.matters.touch_recent(ids[20], minute(0)).await.unwrap();
    assert_eq!(w.log_len().await, skip);

    w.matters.touch_recent(ids[20], minute(21)).await.unwrap();
    let kept: Vec<Id> = w.recents().await.into_iter().map(|(id, _)| id).collect();
    let want: Vec<Id> = ids[1..=20].iter().rev().copied().collect();
    assert_eq!(kept, want);
    let log = w.since(skip).await;
    assert_eq!(
        summary(&log),
        [
            ("recent_matter touch", ids[20].to_string().as_str()),
            ("recent_matter delete", ids[0].to_string().as_str()),
        ]
    );
    assert_eq!(
        log[1].before.as_ref().unwrap()["last_used_at"],
        json!(minute(1))
    );

    // One of the 20 again: none goes.
    w.matters.touch_recent(ids[1], minute(22)).await.unwrap();
    assert_eq!(w.recents().await.len(), 20);
    assert_eq!(w.log_len().await, skip + 3);
}

#[tokio::test]
async fn get_records_an_opening_when_asked() {
    let w = World::new().await;
    let matter = w.matter().await;
    w.f.clock.set(minute(7));
    let skip = w.log_len().await;
    assert!(w.matters.get(matter.id, false).await.unwrap() == matter);
    assert_eq!(w.log_len().await, skip);
    assert!(w.matters.get(matter.id, true).await.unwrap() == matter);
    assert_eq!(w.recents().await, [(matter.id, minute(7))]);
    assert_eq!(w.f.logged(skip).await, ["recent_matter touch"]);
    let unknown = w.matters.get(Id::new(), true).await;
    assert_eq!(unknown.unwrap_err(), NO_MATTER);
}

#[tokio::test]
async fn an_archived_matter_is_not_recorded() {
    let w = World::new().await;
    let id = w.matter().await.id;
    w.matters.archive(id).await.unwrap();
    let skip = w.log_len().await;
    assert!(w.matters.get(id, true).await.unwrap().archived_at.is_some());
    w.matters.touch_recent(id, minute(1)).await.unwrap();
    assert_eq!(w.recents().await, []);
    assert_eq!(w.log_len().await, skip);
}

/// What the subscriber of a test writes.
#[derive(Clone, Default)]
struct Logs(Arc<Mutex<Vec<u8>>>);

impl Write for Logs {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn a_failed_recording_returns_the_matter_and_logs_its_kind_only() {
    // A test running beside this one, without a subscriber, would else leave a log statement disabled.
    let _ = tracing::subscriber::set_global_default(tracing_subscriber::registry());
    let logs = Logs::default();
    let writer = logs.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_ansi(false)
        .with_writer(move || writer.clone())
        .finish();

    let w = World::new().await;
    let matter = w.matter().await;
    w.f.exec("DROP TABLE recent_matter", &[]).await;
    let _guard = tracing::subscriber::set_default(subscriber);
    assert!(w.matters.get(matter.id, true).await.unwrap() == matter);

    let text = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    assert!(
        text.contains(r#"matter opening not recorded kind="internal""#),
        "{text}"
    );
    let id = matter.id.to_string();
    for value in [id.as_str(), &matter.reference, "Divorce", "Dupont"] {
        assert!(!text.contains(value), "{value} in {text}");
    }
}

#[tokio::test]
async fn a_busy_database_does_not_hold_up_the_matter() {
    let w = World::new().await;
    let matter = w.matter().await;
    let (held, release) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
    let writing = tokio::spawn({
        let (ctx, held, release) = (w.f.ctx.clone(), held.clone(), release.clone());
        async move {
            let done: Result<(), CoreError> = ctx
                .write(|_| {
                    let (held, release) = (held.clone(), release.clone());
                    Box::pin(async move {
                        held.notify_one();
                        release.notified().await;
                        Err(CoreError::Internal)
                    })
                })
                .await;
            done
        }
    });
    held.notified().await;
    // Without a limit of its own, the recording waits for more than 20 s.
    let read = tokio::time::timeout(Duration::from_secs(10), w.matters.get(matter.id, true)).await;
    assert!(read.expect("held up").unwrap() == matter);
    release.notify_one();
    assert_eq!(writing.await.unwrap(), Err(CoreError::Internal));
    assert_eq!(w.recents().await, []);

    // The writer still works.
    w.matters.get(matter.id, true).await.unwrap();
    assert_eq!(w.recents().await, [(matter.id, T0)]);
}

// --- the list -----------------------------------------------------------------------------------------------------

#[tokio::test]
async fn quick_matters_lists_pins_then_recents() {
    let w = World::new().await;
    assert_eq!(w.quick(8).await, []);
    let [a, b, c, d, closed] = w.ids().await;
    for id in [b, a] {
        w.matters.pin(id).await.unwrap();
    }
    for (id, at) in [(a, 9), (c, 1), (d, 3), (closed, 2)] {
        w.matters.touch_recent(id, minute(at)).await.unwrap();
    }
    let matter = w.matters.get(closed, false).await.unwrap();
    let patch = MatterPatch {
        status_id: Some(w.f.value(RefList::MatterStatus, "Clos").await.id),
        ..MatterPatch::default()
    };
    let matter = w.matters.update(closed, &patch, matter.updated_at).await;
    assert!(matter.unwrap().closed_at.is_some());

    assert_eq!(w.quick(8).await, [b, a, d, closed, c]);
    assert_eq!(w.quick(3).await, [b, a, d]);
    assert_eq!(w.quick(1).await, [b]);
    assert_eq!(w.quick(0).await, []);

    let lines = w.matters.quick_matters(3, DisplayPrivacy::Full).await;
    let lines: Vec<_> = lines
        .unwrap()
        .into_iter()
        .map(|line| (line.pinned, line.last_used_at))
        .collect();
    assert_eq!(
        lines,
        [
            (true, None),
            (true, Some(minute(9))),
            (false, Some(minute(3)))
        ]
    );
}

#[tokio::test]
async fn a_privacy_hides_the_title_and_the_client() {
    let w = World::new().await;
    let matter = w.matter().await;
    w.matters.pin(matter.id).await.unwrap();
    let line = async |reference_only| {
        let privacy = DisplayPrivacy::from_reference_only(reference_only);
        w.matters.quick_matters(8, privacy).await.unwrap().remove(0)
    };
    let full = line(false).await;
    assert_eq!(full.reference, matter.reference);
    assert_eq!(full.title.as_deref(), Some("Divorce"));
    assert_eq!(full.client_name.as_deref(), Some("Jeanne Dupont"));
    let hidden = line(true).await;
    assert_eq!(hidden.reference, matter.reference);
    assert_eq!((hidden.title, hidden.client_name), (None, None));
    assert!(hidden.pinned);
}

// --- archive ------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn an_archive_unpins_and_forgets() {
    let w = World::new().await;
    let [a, b, c] = w.pinned().await;
    for id in [a, b] {
        w.matters.touch_recent(id, minute(1)).await.unwrap();
    }
    let skip = w.log_len().await;

    assert!(!w.matters.archive(a).await.unwrap().pinned);
    assert_eq!(w.pins().await, positions(&[b, c]));
    assert_eq!(w.recents().await, [(b, minute(1))]);
    let log = w.since(skip).await;
    let (first, second, third) = (a.to_string(), b.to_string(), c.to_string());
    assert_eq!(
        summary(&log),
        [
            ("matter archive", first.as_str()),
            ("pinned_matter delete", first.as_str()),
            ("pinned_matter update", second.as_str()),
            ("pinned_matter update", third.as_str()),
            ("recent_matter delete", first.as_str()),
        ]
    );

    assert!(!w.matters.restore(a).await.unwrap().pinned);
    assert_eq!(w.quick(8).await, [b, c]);
}

#[tokio::test]
async fn the_client_cascade_unpins_too() {
    let w = World::new().await;
    let [a, b] = w.pinned().await;
    w.matters.touch_recent(a, minute(1)).await.unwrap();
    // The service of `Fixture` has the hooks of production.
    let archived = w.f.svc.client_archive(w.client.id, CASCADE).await.unwrap();
    assert_eq!(archived.matter_ids, [a, b]);
    assert_eq!(w.pins().await, []);
    assert_eq!(w.recents().await, []);
    let restored = w.f.svc.client_restore(w.client.id, &[a, b]).await;
    assert!(restored.unwrap().archived_at.is_none());
    assert_eq!(w.quick(8).await, []);
}

/// Refuses every archive.
#[derive(Debug)]
struct Refuse;

impl MatterArchivedHook for Refuse {
    fn on_archived<'a>(&'a self, _tx: &'a mut WriteTx<'_>, _matter_id: Id) -> HookFuture<'a> {
        Box::pin(async { Err(CoreError::Internal) })
    }
}

#[tokio::test]
async fn a_refused_archive_leaves_the_pin_and_the_recent() {
    let w = World::new().await;
    let [id] = w.pinned().await;
    w.matters.touch_recent(id, minute(1)).await.unwrap();
    let skip = w.log_len().await;
    // After the hooks of production, so that they ran already.
    let refuse: &'static dyn MatterArchivedHook = &Refuse;
    let hooks: ArchiveHooks = Box::leak(
        [MATTER_ARCHIVED_HOOKS, &[refuse]]
            .concat()
            .into_boxed_slice(),
    );

    let matters = MatterService::with_archive_hooks(w.f.ctx.clone(), hooks);
    assert_eq!(matters.archive(id).await.unwrap_err(), CoreError::Internal);
    let contacts = ContactService::with_archive_hooks(w.f.ctx.clone(), hooks);
    let refused = contacts.client_archive(w.client.id, CASCADE).await;
    assert_eq!(refused.unwrap_err(), CoreError::Internal);

    assert_eq!(w.pins().await, positions(&[id]));
    assert_eq!(w.recents().await, [(id, minute(1))]);
    assert_eq!(w.log_len().await, skip);
}

#[tokio::test]
async fn the_log_holds_no_title_and_no_name() {
    let w = World::new().await;
    let [a, b] = w.pinned().await;
    w.matters.get(a, true).await.unwrap();
    w.matters.reorder_pins(&[b, a]).await.unwrap();
    w.matters.archive(a).await.unwrap();
    let allowed = [
        "matter_id",
        "position",
        "last_used_at",
        "created_at",
        "updated_at",
        "created_by",
        "updated_by",
    ];
    let log = w.f.log().await;
    let sides = log
        .iter()
        .filter(|row| {
            row.what.starts_with("pinned_matter") || row.what.starts_with("recent_matter")
        })
        .flat_map(|row| [&row.before, &row.after]);
    for side in sides.flatten() {
        let Value::Object(side) = side else {
            panic!("not an object")
        };
        for key in side.keys() {
            assert!(allowed.contains(&key.as_str()), "{key}");
        }
    }
}
