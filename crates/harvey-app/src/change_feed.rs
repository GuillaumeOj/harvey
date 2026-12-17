//! The change feed: polls `change_log` and turns new rows into [`EntityChanged`] events (§6.9, #36).
//!
//! Every [`PERIOD`] the feed probes `(MAX(change_log.id), maintenance.generation)` on its own read-only connection,
//! reads the rows after the last one it saw, and emits one event per `(entity, source)` group. A burst of [`BURST`]
//! rows, ids going down (a restore) or a new generation (a restore or a migration) emit one wildcard instead. It
//! starts at the current `MAX(id)`: history is never replayed.
//!
//! No Tauri here: the runner takes an `emit` callback, and [`ChangeLog`] has an in-memory fake in the tests.

use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use harvey_db::{DataDir, DbError, read_only_pool};
use sqlx::{Row, SqlitePool};
use tokio::sync::{Mutex, OwnedMutexGuard};
use tokio::task::JoinHandle;
use tokio::time::MissedTickBehavior;

use crate::events::{EntityChanged, EntitySource};

/// The poll period of the app.
pub const PERIOD: Duration = Duration::from_secs(1);

/// The most rows one poll reads. Reading that many emits one wildcard instead of the groups.
pub const BURST: u32 = 1000;

/// What a poll reads first: where `change_log` ends, and which database generation this is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Probe {
    /// `COALESCE(MAX(change_log.id), 0)`.
    pub max_id: i64,
    /// `maintenance.generation`: a restore or a migration bumps it.
    pub generation: i64,
}

/// One `change_log` row, as far as the feed cares: no values (NFR-02).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChangeRow {
    pub id: i64,
    pub entity: String,
    pub entity_id: String,
    pub source: EntitySource,
}

/// The two queries of a poll.
pub trait ChangeLog: Send + Sync + 'static {
    fn probe(&self) -> impl Future<Output = Result<Probe, DbError>> + Send;
    /// Up to `limit` rows with `id > after`, in id order.
    fn rows_after(
        &self,
        after: i64,
        limit: u32,
    ) -> impl Future<Output = Result<Vec<ChangeRow>, DbError>> + Send;
}

/// [`ChangeLog`] over a dedicated read-only pool of one connection ([`read_only_pool`]).
#[derive(Debug, Clone)]
pub struct PoolChangeLog {
    pool: SqlitePool,
}

impl PoolChangeLog {
    /// Opens the dedicated pool on the database of `data_dir`, with the `Db` busy timeout.
    pub async fn open(data_dir: &DataDir, busy_timeout: Duration) -> Result<Self, DbError> {
        Ok(Self {
            pool: read_only_pool(data_dir, busy_timeout).await?,
        })
    }
}

impl ChangeLog for PoolChangeLog {
    async fn probe(&self) -> Result<Probe, DbError> {
        let row = sqlx::query(
            "SELECT (SELECT COALESCE(MAX(id), 0) FROM change_log), \
                    (SELECT COALESCE(MAX(generation), 0) FROM maintenance WHERE id = 1)",
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(Probe {
            max_id: row.try_get(0)?,
            generation: row.try_get(1)?,
        })
    }

    async fn rows_after(&self, after: i64, limit: u32) -> Result<Vec<ChangeRow>, DbError> {
        let rows = sqlx::query(
            "SELECT id, entity, entity_id, source FROM change_log WHERE id > ? ORDER BY id LIMIT ?",
        )
        .bind(after)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|row| {
                let source: String = row.try_get(3)?;
                Ok(ChangeRow {
                    id: row.try_get(0)?,
                    entity: row.try_get(1)?,
                    entity_id: row.try_get(2)?,
                    // `ck_change_log_source` makes this unreachable.
                    source: EntitySource::parse(&source)
                        .ok_or(DbError::Other("change_log.source_unknown"))?,
                })
            })
            .collect()
    }
}

/// Where the feed is: the last id it reported, and the generation it saw.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cursor {
    pub last_seen: i64,
    pub generation: i64,
}

impl Cursor {
    /// The baseline: the current end of `change_log`, so nothing before it is replayed.
    pub fn start(probe: Probe) -> Self {
        Self {
            last_seen: probe.max_id,
            generation: probe.generation,
        }
    }

    /// The database was restored or migrated under the feed: the ids it saw mean nothing any more.
    fn is_reset(self, probe: Probe) -> bool {
        probe.generation != self.generation || probe.max_id < self.last_seen
    }

    /// Whether this poll must read rows: only when there are new ones and no reset.
    pub fn needs_rows(self, probe: Probe) -> bool {
        !self.is_reset(probe) && probe.max_id > self.last_seen
    }
}

/// One poll, without I/O: the next cursor and the events for `probe` and the `rows` read after it (empty when
/// [`Cursor::needs_rows`] said so).
///
/// - Reset (new generation, or `max_id < last_seen`): one wildcard with source `app`, the rows are ignored and the
///   cursor moves to the probe.
/// - [`BURST`] rows: one wildcard with the source of the last row, and the cursor moves to the probe's `max_id`.
/// - Otherwise: one event per `(entity, source)`, in first-seen order, with unique ids in first-seen order; the cursor
///   moves to the last row.
pub fn step(cursor: Cursor, probe: Probe, rows: &[ChangeRow]) -> (Cursor, Vec<EntityChanged>) {
    if cursor.is_reset(probe) {
        return (
            Cursor::start(probe),
            vec![EntityChanged::wildcard(EntitySource::App)],
        );
    }
    let Some(last) = rows.last() else {
        return (cursor, Vec::new());
    };
    if rows.len() >= BURST as usize {
        // A row can commit between the probe and the read, so `last.id` may be past `probe.max_id`: never go back.
        let next = Cursor {
            last_seen: probe.max_id.max(last.id),
            ..cursor
        };
        return (next, vec![EntityChanged::wildcard(last.source)]);
    }
    let next = Cursor {
        last_seen: last.id,
        ..cursor
    };
    (next, group(rows))
}

fn group(rows: &[ChangeRow]) -> Vec<EntityChanged> {
    let mut events: Vec<EntityChanged> = Vec::new();
    let mut index: HashMap<(&str, EntitySource), usize> = HashMap::new();
    let mut seen: HashSet<(usize, &str)> = HashSet::new();
    for row in rows {
        let at = match index.entry((row.entity.as_str(), row.source)) {
            Entry::Occupied(entry) => *entry.get(),
            Entry::Vacant(entry) => {
                events.push(EntityChanged {
                    entity: row.entity.clone(),
                    ids: Vec::new(),
                    source: row.source,
                });
                *entry.insert(events.len() - 1)
            }
        };
        if seen.insert((at, row.entity_id.as_str())) {
            events[at].ids.push(row.entity_id.clone());
        }
    }
    events
}

/// The running feed. Dropping it stops the poll task.
#[derive(Debug)]
pub struct ChangeFeed {
    gate: Arc<Mutex<()>>,
    task: JoinHandle<()>,
}

/// While it lives, the feed skips its polls (no query, no event). [`Paused::resume`] or dropping it resumes.
#[derive(Debug)]
#[must_use = "the feed resumes when the guard is dropped"]
pub struct Paused(#[allow(dead_code, reason = "held for its drop")] OwnedMutexGuard<()>);

impl Paused {
    /// Resumes the feed: the next poll reads what changed meanwhile.
    pub fn resume(self) {}
}

impl ChangeFeed {
    /// Probes once for the baseline, then polls every `period` on the current Tokio runtime and passes each event to
    /// `emit`. Fails only when the baseline probe fails; later failures are logged and retried on the next poll.
    pub async fn start<L, E>(log: L, period: Duration, emit: E) -> Result<Self, DbError>
    where
        L: ChangeLog,
        E: Fn(EntityChanged) + Send + 'static,
    {
        let cursor = Cursor::start(log.probe().await?);
        let gate = Arc::new(Mutex::new(()));
        let task = tokio::spawn(poll_loop(log, cursor, period, emit, Arc::clone(&gate)));
        Ok(Self { gate, task })
    }

    /// Pauses the feed for a maintenance operation (#65). Waits for a poll in progress to finish, so no query runs
    /// once it returns.
    pub async fn pause(&self) -> Paused {
        Paused(Arc::clone(&self.gate).lock_owned().await)
    }
}

impl Drop for ChangeFeed {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn poll_loop<L, E>(
    log: L,
    mut cursor: Cursor,
    period: Duration,
    emit: E,
    gate: Arc<Mutex<()>>,
) where
    L: ChangeLog,
    E: Fn(EntityChanged),
{
    let mut interval = tokio::time::interval(period);
    interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
    // The first tick completes at once, and `start` just probed.
    interval.tick().await;
    let mut failing = false;
    loop {
        interval.tick().await;
        let Ok(_running) = gate.try_lock() else {
            continue;
        };
        match poll(&log, cursor).await {
            Ok((next, events)) => {
                if failing {
                    tracing::info!("change feed recovered");
                    failing = false;
                }
                cursor = next;
                for event in events {
                    emit(event);
                }
            }
            // Once per failure streak: a missing file would otherwise log every second. `DbError` holds no values.
            Err(error) if !failing => {
                tracing::warn!(%error, "change feed poll failed, retrying");
                failing = true;
            }
            Err(_) => {}
        }
    }
}

async fn poll<L: ChangeLog>(
    log: &L,
    cursor: Cursor,
) -> Result<(Cursor, Vec<EntityChanged>), DbError> {
    let probe = log.probe().await?;
    let rows = if cursor.needs_rows(probe) {
        log.rows_after(cursor.last_seen, BURST).await?
    } else {
        Vec::new()
    };
    Ok(step(cursor, probe, &rows))
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex as StdMutex};
    use std::time::Duration;

    use harvey_db::DbError;
    use tokio::sync::mpsc;

    use super::{
        BURST, ChangeFeed, ChangeLog, ChangeRow, Cursor, EntityChanged, EntitySource, Probe, step,
    };

    fn row(id: i64, entity: &str, entity_id: &str, source: EntitySource) -> ChangeRow {
        ChangeRow {
            id,
            entity: entity.into(),
            entity_id: entity_id.into(),
            source,
        }
    }

    fn event(entity: &str, ids: &[&str], source: EntitySource) -> EntityChanged {
        EntityChanged {
            entity: entity.into(),
            ids: ids.iter().map(|&id| id.to_owned()).collect(),
            source,
        }
    }

    const fn probe(max_id: i64, generation: i64) -> Probe {
        Probe { max_id, generation }
    }

    #[test]
    fn starts_at_the_end_of_the_log() {
        let cursor = Cursor::start(probe(42, 3));
        assert_eq!(
            cursor,
            Cursor {
                last_seen: 42,
                generation: 3
            }
        );
        assert!(!cursor.needs_rows(probe(42, 3)));
        assert_eq!(step(cursor, probe(42, 3), &[]), (cursor, vec![]));
    }

    #[test]
    fn groups_by_entity_and_source_with_unique_ids_in_first_seen_order() {
        use EntitySource::{App, Mcp, Widget};
        let cursor = Cursor::start(probe(10, 0));
        assert!(cursor.needs_rows(probe(17, 0)));
        let rows = [
            row(11, "person", "p2", App),
            row(12, "matter", "m1", Mcp),
            row(13, "person", "p1", App),
            row(14, "person", "p2", App),
            row(15, "person", "p2", Mcp),
            row(16, "matter", "m1", Mcp),
            row(17, "time_entry", "t1", Widget),
        ];
        let (next, events) = step(cursor, probe(17, 0), &rows);
        assert_eq!(next.last_seen, 17);
        assert_eq!(
            events,
            vec![
                event("person", &["p2", "p1"], App),
                event("matter", &["m1"], Mcp),
                event("person", &["p2"], Mcp),
                event("time_entry", &["t1"], Widget),
            ]
        );
    }

    #[test]
    fn moves_to_the_last_row_read_even_past_the_probe() {
        // A row committed between the probe and the read is reported now, and not again.
        let cursor = Cursor::start(probe(1, 0));
        let rows = [
            row(2, "person", "p", EntitySource::App),
            row(3, "person", "q", EntitySource::App),
        ];
        let (next, _) = step(cursor, probe(2, 0), &rows);
        assert_eq!(next.last_seen, 3);
    }

    #[test]
    fn rows_gone_between_probe_and_read_change_nothing() {
        let cursor = Cursor::start(probe(1, 0));
        assert_eq!(step(cursor, probe(5, 0), &[]), (cursor, vec![]));
    }

    #[test]
    fn a_burst_is_one_wildcard_with_the_last_source() {
        let cursor = Cursor::start(probe(0, 0));
        let mut rows: Vec<ChangeRow> = (1..i64::from(BURST))
            .map(|id| row(id, "person", &id.to_string(), EntitySource::App))
            .collect();
        rows.push(row(i64::from(BURST), "matter", "m", EntitySource::Mcp));
        let (next, events) = step(cursor, probe(1500, 0), &rows);
        assert_eq!(events, vec![EntityChanged::wildcard(EntitySource::Mcp)]);
        // The rest of the burst is covered by the wildcard: the next poll starts after the probe.
        assert_eq!(next.last_seen, 1500);

        // Rows committed after the probe are read: the cursor never goes back to the probe.
        let (next, _) = step(cursor, probe(900, 0), &rows);
        assert_eq!(next.last_seen, i64::from(BURST));

        // One row short of a burst: groups.
        let (_, events) = step(cursor, probe(999, 0), &rows[..rows.len() - 1]);
        assert_eq!(events.len(), 1);
        assert!(!events[0].is_wildcard());
    }

    #[test]
    fn ids_going_down_reset_with_a_wildcard() {
        let cursor = Cursor::start(probe(50, 0));
        assert!(!cursor.needs_rows(probe(20, 0)));
        let (next, events) = step(cursor, probe(20, 0), &[]);
        assert_eq!(events, vec![EntityChanged::wildcard(EntitySource::App)]);
        assert_eq!(next, Cursor::start(probe(20, 0)));
        // Recovered: later rows are grouped as usual.
        let (_, events) = step(
            next,
            probe(21, 0),
            &[row(21, "person", "p", EntitySource::Mcp)],
        );
        assert_eq!(events, vec![event("person", &["p"], EntitySource::Mcp)]);
    }

    #[test]
    fn a_new_generation_resets_with_a_wildcard_and_ignores_rows() {
        let cursor = Cursor::start(probe(50, 1));
        assert!(!cursor.needs_rows(probe(60, 2)));
        let rows = [row(51, "person", "p", EntitySource::Mcp)];
        let (next, events) = step(cursor, probe(60, 2), &rows);
        assert_eq!(events, vec![EntityChanged::wildcard(EntitySource::App)]);
        assert_eq!(next, Cursor::start(probe(60, 2)));
    }

    /// An in-memory `change_log` and `maintenance.generation`.
    #[derive(Debug, Clone, Default)]
    struct FakeLog(Arc<StdMutex<FakeState>>);

    #[derive(Debug, Default)]
    struct FakeState {
        rows: Vec<ChangeRow>,
        generation: i64,
        failing: bool,
        probes: usize,
    }

    impl FakeLog {
        fn push(&self, entity: &str, entity_id: &str, source: EntitySource) {
            let mut state = self.0.lock().unwrap();
            let id = state.rows.last().map_or(1, |r| r.id + 1);
            state.rows.push(row(id, entity, entity_id, source));
        }

        fn set_failing(&self, failing: bool) {
            self.0.lock().unwrap().failing = failing;
        }

        fn probes(&self) -> usize {
            self.0.lock().unwrap().probes
        }
    }

    impl ChangeLog for FakeLog {
        async fn probe(&self) -> Result<Probe, DbError> {
            let mut state = self.0.lock().unwrap();
            state.probes += 1;
            if state.failing {
                return Err(DbError::Busy);
            }
            Ok(probe(
                state.rows.last().map_or(0, |r| r.id),
                state.generation,
            ))
        }

        async fn rows_after(&self, after: i64, limit: u32) -> Result<Vec<ChangeRow>, DbError> {
            let state = self.0.lock().unwrap();
            Ok(state
                .rows
                .iter()
                .filter(|r| r.id > after)
                .take(limit as usize)
                .cloned()
                .collect())
        }
    }

    const TICK: Duration = Duration::from_millis(10);
    const WAIT: Duration = Duration::from_secs(5);

    async fn started(log: &FakeLog) -> (ChangeFeed, mpsc::UnboundedReceiver<EntityChanged>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let feed = ChangeFeed::start(log.clone(), TICK, move |e| {
            let _ = tx.send(e);
        })
        .await
        .unwrap();
        (feed, rx)
    }

    async fn next(rx: &mut mpsc::UnboundedReceiver<EntityChanged>) -> EntityChanged {
        tokio::time::timeout(WAIT, rx.recv())
            .await
            .expect("an event in time")
            .expect("feed alive")
    }

    async fn ticks(n: u32) {
        tokio::time::sleep(TICK * n).await;
    }

    #[tokio::test]
    async fn emits_new_rows_and_never_replays_old_ones() {
        let log = FakeLog::default();
        log.push("person", "old", EntitySource::App);
        let (_feed, mut rx) = started(&log).await;
        log.push("person", "new", EntitySource::Widget);
        assert_eq!(
            next(&mut rx).await,
            event("person", &["new"], EntitySource::Widget)
        );
        ticks(5).await;
        assert!(rx.try_recv().is_err(), "nothing else, and never `old`");
    }

    #[tokio::test]
    async fn pause_skips_polls_and_resume_catches_up() {
        let log = FakeLog::default();
        let (feed, mut rx) = started(&log).await;
        let paused = feed.pause().await;
        let before = log.probes();
        log.push("person", "p", EntitySource::Mcp);
        ticks(5).await;
        assert_eq!(log.probes(), before, "no query while paused");
        assert!(rx.try_recv().is_err());
        paused.resume();
        assert_eq!(
            next(&mut rx).await,
            event("person", &["p"], EntitySource::Mcp)
        );
    }

    #[tokio::test]
    async fn a_failed_poll_is_retried() {
        let log = FakeLog::default();
        let (_feed, mut rx) = started(&log).await;
        log.set_failing(true);
        log.push("matter", "m", EntitySource::App);
        let before = log.probes();
        // Generous: a loaded CI runner can delay ticks, and two probes are enough.
        ticks(30).await;
        assert!(log.probes() > before + 1, "keeps polling while failing");
        assert!(rx.try_recv().is_err());
        log.set_failing(false);
        assert_eq!(
            next(&mut rx).await,
            event("matter", &["m"], EntitySource::App)
        );
    }

    #[tokio::test]
    async fn a_failed_baseline_probe_fails_the_start() {
        let log = FakeLog::default();
        log.set_failing(true);
        let started = ChangeFeed::start(log, TICK, |_| {}).await;
        assert_eq!(started.unwrap_err(), DbError::Busy);
    }

    #[tokio::test]
    async fn dropping_the_feed_stops_it() {
        let log = FakeLog::default();
        let (feed, _rx) = started(&log).await;
        drop(feed);
        ticks(2).await;
        let after = log.probes();
        ticks(5).await;
        assert_eq!(log.probes(), after);
    }
}
