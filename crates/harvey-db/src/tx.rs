//! `write` and `read`: short transactions with a bounded retry on `BUSY`, so a user never sees "database locked".
//! `read_stream`: one long read that is never re-run.

use std::cell::Cell;
use std::future::Future;
use std::marker::PhantomData;
use std::pin::Pin;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sqlx::{Connection, Sqlite, SqliteConnection, SqlitePool, Transaction};

use crate::connect::Db;
use crate::error::DbError;

/// A source of uniform values in `[0, 1)`; injectable so tests are deterministic.
pub type JitterSource = fn() -> f64;

#[derive(Debug, Clone, Copy)]
pub struct Jitter {
    /// Each delay is multiplied by `1 ± ratio` (0.5 → between 0.5× and 1.5×).
    pub ratio: f64,
    pub source: JitterSource,
}

impl Default for Jitter {
    fn default() -> Self {
        Self {
            ratio: 0.5,
            source: clock_xorshift,
        }
    }
}

/// A tiny xorshift64 seeded from the clock: enough to de-synchronise two retrying processes, no `rand` dependency.
fn clock_xorshift() -> f64 {
    thread_local! { static STATE: Cell<u64> = const { Cell::new(0) }; }
    STATE.with(|s| {
        let mut x = s.get();
        if x == 0 {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(1, |d| d.as_nanos());
            #[allow(clippy::cast_possible_truncation)]
            // Seed only: the low bits are the ones that vary.
            let seed = nanos as u64;
            x = seed | 1;
        }
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        s.set(x);
        #[allow(clippy::cast_precision_loss)] // 53 random bits are plenty.
        let unit = (x >> 11) as f64 / (1u64 << 53) as f64;
        unit
    })
}

/// Retries after SQLite's own busy timeout has already expired: default 3 retries at 50 ms → 200 ms → 800 ms, ±50 %.
#[derive(Debug, Clone)]
pub struct RetryPolicy {
    pub max_retries: u32,
    pub backoff: Vec<Duration>,
    pub jitter: Jitter,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            max_retries: 3,
            backoff: vec![
                Duration::from_millis(50),
                Duration::from_millis(200),
                Duration::from_millis(800),
            ],
            jitter: Jitter::default(),
        }
    }
}

impl RetryPolicy {
    /// Delay before retry number `retry` (0-based). Past the end of `backoff`, the last step repeats.
    #[must_use]
    pub fn delay(&self, retry: u32) -> Duration {
        let base = self
            .backoff
            .get(retry as usize)
            .or(self.backoff.last())
            .copied()
            .unwrap_or_default();
        let unit = (self.jitter.source)().clamp(0.0, 1.0);
        let factor = 1.0 + self.jitter.ratio * (2.0 * unit - 1.0);
        // `Duration::mul_f64` panics on overflow or NaN; the fields are public, so degrade to the base delay instead.
        Duration::try_from_secs_f64(base.as_secs_f64() * factor.max(0.0)).unwrap_or(base)
    }

    /// Counts one more retry and returns the delay before it; `None` when the retries are spent.
    pub(crate) fn next_delay(&self, retries: &mut u32) -> Option<Duration> {
        if *retries >= self.max_retries {
            return None;
        }
        let delay = self.delay(*retries);
        *retries += 1;
        Some(delay)
    }

    /// Counts one more retry and waits for its delay. `false`, at once, when the retries are spent.
    async fn wait(&self, retries: &mut u32) -> bool {
        let Some(delay) = self.next_delay(retries) else {
            return false;
        };
        tokio::time::sleep(delay).await;
        true
    }
}

/// What a transaction closure returns: `Box::pin(async move { … })`, a boxed `Send` future that borrows the
/// connection for `'c` and may borrow the caller's data for `'env`. So [`write`](fn@write) and [`read`] futures (and
/// harvey-core's `Ctx` ones) are `Send`: they run in `tokio::spawn`, a Tauri command or an rmcp handler.
///
/// A plain `Pin<Box<dyn Future + Send + 'c>>` under `for<'c>` would force every captured reference to be
/// `'static`; [`ScopedFuture`] adds the bound `'env: 'c`, so the closure can capture `&'env` data.
pub type TxFuture<'env, 'c, T> = Pin<Box<dyn ScopedFuture<'env, 'c, Output = T> + Send + 'c>>;

/// A future that lives for `'c` within `'env`. Implemented for every such future: never implement or name it.
///
/// The default parameter is the trick: it makes `'env: 'c` an implied bound of every [`TxFuture`].
pub trait ScopedFuture<'env, 'c, Bound = PhantomData<&'c &'env ()>>: Future {}

impl<'env: 'c, 'c, F: Future + 'c> ScopedFuture<'env, 'c> for F {}

/// The error of a transaction closure: any type built from [`DbError`] that can say whether the database was busy.
pub trait TxError: From<DbError> + Send {
    /// True when the attempt should be rolled back and re-run after the next backoff step.
    fn is_busy(&self) -> bool;
}

impl TxError for DbError {
    fn is_busy(&self) -> bool {
        Self::is_busy(self)
    }
}

/// Runs `f` in a `BEGIN IMMEDIATE` transaction on the writer and commits.
///
/// ```ignore
/// let n: i64 = write(&db, |c| Box::pin(async move {
///     Ok(sqlx::query_scalar("SELECT count(*) FROM t WHERE name = ?").bind(name).fetch_one(c).await?)
/// }))
/// .await?;
/// ```
///
/// `f` may capture references (`name` above is a `&str`); see [`TxFuture`].
///
/// **`f` is pure database work: no external I/O (EventKit, filesystem, network), no user interaction, no channel
/// awaits. It may run more than once**: on `BUSY` / `LOCKED` at `BEGIN`, at `COMMIT`, or an error of `f` for which
/// [`TxError::is_busy`] holds, the transaction is rolled back and the whole closure is re-run after the next backoff
/// step. After `max_retries` retries the result is `DbError::Busy` (converted to `E`). Any other error rolls back and
/// is returned at once, unchanged.
pub async fn write<'env, T, E, F>(db: &Db, f: F) -> Result<T, E>
where
    F: for<'c> FnMut(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, E>> + Send,
    T: Send,
    E: TxError,
{
    run(
        &db.writer,
        "BEGIN IMMEDIATE",
        Some(&db.commit_faults),
        &db.retry,
        f,
    )
    .await
}

/// [`write`](fn@write) on a writer pool held without its `Db`: a maintenance guard's `finish` write, which may also
/// run from a task spawned by its `Drop`, after the `Db` is gone. No commit-fault seam: that one belongs to the `Db`.
#[cfg(feature = "maintenance-holder")]
pub(crate) async fn write_on<'env, T, E, F>(
    pool: &SqlitePool,
    retry: &RetryPolicy,
    f: F,
) -> Result<T, E>
where
    F: for<'c> FnMut(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, E>> + Send,
    T: Send,
    E: TxError,
{
    run(pool, "BEGIN IMMEDIATE", None, retry, f).await
}

/// Runs `f` in a deferred transaction on the reader pool (a consistent snapshot for several statements).
///
/// **`f` is pure database work and may run more than once**; see [`write`](fn@write). The reader connections are
/// `query_only`: a write fails.
pub async fn read<'env, T, E, F>(db: &Db, f: F) -> Result<T, E>
where
    F: for<'c> FnMut(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, E>> + Send,
    T: Send,
    E: TxError,
{
    run(&db.reader, "BEGIN", None, &db.retry, f).await
}

/// Runs `f` once in a deferred transaction on one reader connection, for a caller that streams rows out while the
/// transaction is open (the full export of harvey-core).
///
/// Unlike [`read`], `f` **may await a channel** (it holds its reader, one of the pool's, meanwhile) and **runs at
/// most once**. The snapshot is taken before `f` is called; only that step (acquire, `BEGIN`, a first `SELECT` on
/// `sqlite_schema`, since a deferred `BEGIN` takes no snapshot) is retried on `BUSY` / `LOCKED`, with the `Db`'s retry
/// policy, then fails with `DbError::Busy`. Once `f` has started nothing is retried: any error of `f`, a busy one
/// included, rolls back and is returned unchanged.
///
/// `f` still does no blocking I/O itself: it would stall an async worker. While it runs, the WAL cannot be fully
/// checkpointed; writers are not blocked. The connection is `query_only`: a write fails.
///
/// Dropping the future rolls the transaction back and returns the connection to the pool.
pub async fn read_stream<'env, T, E, F>(db: &Db, f: F) -> Result<T, E>
where
    F: for<'c> FnOnce(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, E>> + Send,
    T: Send,
    E: From<DbError> + Send,
{
    let mut retries = 0;
    let mut tx = loop {
        match snapshot(&db.reader).await {
            Ok(tx) => break tx,
            Err(e) if !e.is_busy() => return Err(e.into()),
            Err(_) if db.retry.wait(&mut retries).await => {}
            Err(_) => return Err(DbError::Busy.into()),
        }
    };
    // Nothing was written, so ending the transaction cannot lose anything: `COMMIT` and `ROLLBACK` are the same here.
    // When it fails, the drop of the transaction queues another rollback before the pool reuses the connection.
    match f(&mut tx).await {
        Ok(value) => {
            tx.commit().await.map_err(DbError::from)?;
            Ok(value)
        }
        Err(e) => {
            let _ = tx.rollback().await;
            Err(e)
        }
    }
}

/// A deferred transaction whose snapshot is taken: the first read is done.
async fn snapshot(pool: &SqlitePool) -> Result<Transaction<'static, Sqlite>, DbError> {
    let mut tx = pool.begin_with("BEGIN").await?;
    sqlx::query("SELECT 1 FROM sqlite_schema LIMIT 1")
        .fetch_optional(&mut *tx)
        .await?;
    Ok(tx)
}

async fn run<'env, T, E, F>(
    pool: &SqlitePool,
    begin: &'static str,
    faults: Option<&AtomicU32>,
    retry: &RetryPolicy,
    mut f: F,
) -> Result<T, E>
where
    F: for<'c> FnMut(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, E>> + Send,
    T: Send,
    E: TxError,
{
    let mut retries = 0;
    loop {
        match attempt(pool, begin, faults, &mut f).await {
            Ok(value) => return Ok(value),
            Err(Failed { retry: true, .. }) if retry.wait(&mut retries).await => {}
            Err(Failed { retry: true, .. }) => return Err(DbError::Busy.into()),
            Err(Failed { error, .. }) => return Err(error),
        }
    }
}

/// A failed attempt, and whether it is worth re-running.
struct Failed<E> {
    error: E,
    retry: bool,
}

impl<E: TxError> Failed<E> {
    /// An error of the closure: [`TxError::is_busy`] decides.
    fn closure(error: E) -> Self {
        Self {
            retry: error.is_busy(),
            error,
        }
    }

    /// An error of the transaction itself (acquire, `BEGIN`, `COMMIT`): [`DbError::is_busy`] decides, before the
    /// conversion. `E` may be coarser (an I/O error and a busy database can both be `CoreError::Storage`), and an
    /// I/O error is never retried.
    fn own(error: impl Into<DbError>) -> Self {
        let error = error.into();
        Self {
            retry: error.is_busy(),
            error: error.into(),
        }
    }
}

async fn attempt<'env, T, E, F>(
    pool: &SqlitePool,
    begin: &'static str,
    faults: Option<&AtomicU32>,
    f: &mut F,
) -> Result<T, Failed<E>>
where
    F: for<'c> FnMut(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, E>> + Send,
    T: Send,
    E: TxError,
{
    let mut conn = pool.acquire().await.map_err(Failed::own)?;
    // sqlx rolls back on drop, so a cancelled future never leaves a transaction open on the pooled connection.
    let mut tx = conn.begin_with(begin).await.map_err(Failed::own)?;
    let value = match f(&mut tx).await {
        Ok(v) => v,
        Err(e) => {
            if tx.rollback().await.is_err() {
                conn.close_on_drop();
            }
            return Err(Failed::closure(e));
        }
    };
    if faults.is_some_and(take_fault) {
        if tx.rollback().await.is_err() {
            conn.close_on_drop();
        }
        return Err(Failed::own(DbError::Sqlite {
            code: 5,
            constraint: None,
        }));
    }
    if let Err(e) = tx.commit().await {
        // A failed COMMIT can leave the transaction open: roll back explicitly, and never return a connection
        // that is still inside one to the pool.
        if conn.is_in_transaction() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
            conn.close_on_drop();
        }
        return Err(Failed::own(e));
    }
    Ok(value)
}

fn take_fault(faults: &AtomicU32) -> bool {
    faults
        .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
        .is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixed(unit: f64) -> Jitter {
        // A fn pointer cannot capture, so pick one of three constants.
        fn lo() -> f64 {
            0.0
        }
        fn mid() -> f64 {
            0.5
        }
        fn hi() -> f64 {
            0.999_999
        }
        Jitter {
            ratio: 0.5,
            source: if unit < 0.25 {
                lo
            } else if unit < 0.75 {
                mid
            } else {
                hi
            },
        }
    }

    #[test]
    fn delay_maths() {
        let mut p = RetryPolicy {
            jitter: fixed(0.5),
            ..RetryPolicy::default()
        };
        assert_eq!(p.delay(0), Duration::from_millis(50));
        assert_eq!(p.delay(1), Duration::from_millis(200));
        assert_eq!(p.delay(2), Duration::from_millis(800));
        // Past the table the last step repeats.
        assert_eq!(p.delay(9), Duration::from_millis(800));
        p.jitter = fixed(0.0);
        assert_eq!(p.delay(1), Duration::from_millis(100));
        p.jitter = fixed(1.0);
        let d = p.delay(1);
        assert!(
            d > Duration::from_millis(299) && d <= Duration::from_millis(300),
            "{d:?}"
        );
        p.backoff.clear();
        assert_eq!(p.delay(0), Duration::ZERO);
    }

    #[test]
    fn default_jitter_stays_in_unit_range() {
        for _ in 0..1000 {
            let u = clock_xorshift();
            assert!((0.0..1.0).contains(&u));
        }
        let d = RetryPolicy::default().delay(0);
        assert!(
            d >= Duration::from_millis(25) && d <= Duration::from_millis(75),
            "{d:?}"
        );
    }

    /// An error type coarser than `DbError`: every database error is "busy" to it.
    #[derive(Debug, PartialEq)]
    struct Coarse;

    impl From<DbError> for Coarse {
        fn from(_: DbError) -> Self {
            Self
        }
    }

    impl TxError for Coarse {
        fn is_busy(&self) -> bool {
            true
        }
    }

    #[test]
    fn own_errors_retry_on_the_db_error_closure_errors_on_their_own() {
        let io = Failed::<Coarse>::own(DbError::Io(std::io::ErrorKind::NotFound));
        assert_eq!((io.error, io.retry), (Coarse, false));
        let busy = Failed::<Coarse>::own(sqlx::Error::PoolTimedOut);
        assert!(busy.retry);
        assert!(Failed::closure(Coarse).retry);
        assert!(!Failed::closure(DbError::Other("x")).retry);
    }

    #[test]
    fn fault_counter() {
        let c = AtomicU32::new(2);
        assert!(take_fault(&c) && take_fault(&c) && !take_fault(&c));
        assert_eq!(c.load(Ordering::SeqCst), 0);
    }
}
