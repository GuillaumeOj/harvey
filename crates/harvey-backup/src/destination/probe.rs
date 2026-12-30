//! Questions about a folder whose volume may never answer.

use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use tokio::sync::{Mutex as AsyncMutex, oneshot};
use tokio::time::{Instant, timeout_at};

/// How long a status waits for the folder.
pub const PROBE_LIMIT: Duration = Duration::from_secs(5);

/// How long a backup waits for it: a disk that sleeps takes several seconds to answer again.
pub const WAKE_LIMIT: Duration = Duration::from_secs(30);

/// Runs blocking checks of the backup folder one at a time, each on a thread of its own, and gives up on one that does
/// not answer in time. Clones share the same slot; use one per folder.
///
/// A system call on a dead network volume cannot be interrupted, so the thread stays, and no other is started
/// meanwhile. Once it has stayed for the limit of a new question, that question is answered `None` at once.
#[derive(Debug, Clone, Default)]
pub struct FolderProbe {
    /// Held by the running check until it ends, even when nobody waits for it any more.
    slot: Arc<AsyncMutex<()>>,
    /// When the running check started.
    started: Arc<Mutex<Option<Instant>>>,
}

impl FolderProbe {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// [`run_within`](Self::run_within) [`PROBE_LIMIT`].
    pub async fn run<T: Send + 'static>(
        &self,
        check: impl FnOnce() -> T + Send + 'static,
    ) -> Option<T> {
        self.run_within(PROBE_LIMIT, check).await
    }

    /// The answer of `check`, or `None` when it takes longer than `limit`: the folder is unreachable. Waits for a check
    /// that is already running, within the same limit. Needs a Tokio runtime with its timer.
    pub async fn run_within<T: Send + 'static>(
        &self,
        limit: Duration,
        check: impl FnOnce() -> T + Send + 'static,
    ) -> Option<T> {
        if self.is_stuck_for(limit) {
            return None;
        }
        let deadline = Instant::now() + limit;
        let slot = timeout_at(deadline, Arc::clone(&self.slot).lock_owned())
            .await
            .ok()?;
        let running = Running(Arc::clone(&self.started));
        running.set(Some(Instant::now()));
        let (answer, answered) = oneshot::channel();
        // Not one of Tokio's blocking threads: a stuck one would keep the runtime from shutting down.
        thread::Builder::new()
            .name("backup-folder-probe".to_owned())
            .spawn(move || {
                let _slot = slot; // Dropped last: a new check never sees the mark of this one.
                let _running = running;
                let _ = answer.send(check());
            })
            .ok()?;
        timeout_at(deadline, answered).await.ok()?.ok()
    }

    /// By the limit of who asks: a disk too slow for a status may still wake up in time for a backup.
    fn is_stuck_for(&self, limit: Duration) -> bool {
        self.started
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .is_some_and(|started| started.elapsed() >= limit)
    }
}

/// Marks a check as running until dropped, also when it panics.
struct Running(Arc<Mutex<Option<Instant>>>);

impl Running {
    fn set(&self, started: Option<Instant>) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = started;
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.set(None);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::mpsc;

    use super::*;

    #[tokio::test]
    async fn an_answer_in_time() {
        let probe = FolderProbe::new();
        assert_eq!(probe.run(|| 1).await, Some(1));
        assert_eq!(probe.run(|| 2).await, Some(2));
    }

    #[tokio::test]
    async fn a_panic_is_no_answer_and_frees_the_slot() {
        let probe = FolderProbe::new();
        assert_eq!(
            probe.run(|| -> u8 { panic!("expected by the test") }).await,
            None
        );
        assert_eq!(probe.run(|| 2).await, Some(2));
    }

    #[tokio::test]
    async fn a_second_question_waits_for_a_healthy_check() {
        let probe = FolderProbe::new();
        let (release, blocked) = mpsc::channel::<()>();
        let first = tokio::spawn({
            let probe = probe.clone();
            async move { probe.run(move || blocked.recv().is_ok()).await }
        });
        while probe.slot.try_lock().is_ok() {
            tokio::task::yield_now().await;
        }
        let second = tokio::spawn({
            let probe = probe.clone();
            async move { probe.run(|| 2).await }
        });
        tokio::task::yield_now().await;
        release.send(()).unwrap();
        assert_eq!(first.await.unwrap(), Some(true));
        assert_eq!(second.await.unwrap(), Some(2));
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_disk_answers_a_longer_limit() {
        let probe = FolderProbe::new();
        let (release, blocked) = mpsc::channel::<()>();
        let slow = probe.run_within(WAKE_LIMIT, move || blocked.recv().is_ok());
        let wake = async {
            tokio::time::sleep(PROBE_LIMIT * 2).await;
            assert_eq!(probe.run(|| 2).await, None);
            // On the real clock: the paused one would run out before the thread answers.
            tokio::time::resume();
            release.send(()).unwrap();
        };
        assert_eq!(tokio::join!(slow, wake).0, Some(true));
    }

    #[tokio::test(start_paused = true)]
    async fn a_longer_limit_waits_for_a_slow_check() {
        let probe = FolderProbe::new();
        let (release, blocked) = mpsc::channel::<()>();
        assert_eq!(probe.run(move || blocked.recv().is_ok()).await, None);
        // A status gave up on the sleeping disk. A backup still has time to see it wake up.
        let backup = probe.run_within(WAKE_LIMIT, || 2);
        let wake = async {
            tokio::time::sleep(PROBE_LIMIT).await;
            // On the real clock: the paused one would run out before the thread answers.
            tokio::time::resume();
            release.send(()).unwrap();
        };
        assert_eq!(tokio::join!(backup, wake).0, Some(2));
    }

    #[tokio::test(start_paused = true)]
    async fn a_stuck_check_is_the_only_one() {
        let probe = FolderProbe::new();
        let started = Arc::new(AtomicU32::new(0));
        let (release, blocked) = mpsc::channel::<()>();
        let check = {
            let started = Arc::clone(&started);
            move || {
                started.fetch_add(1, Ordering::SeqCst);
                let _ = blocked.recv();
            }
        };
        let before = Instant::now();
        assert_eq!(probe.run(check).await, None);
        assert_eq!(before.elapsed(), PROBE_LIMIT);
        for _ in 0..3 {
            let started = Arc::clone(&started);
            let asked = Instant::now();
            let answer = probe
                .run(move || started.fetch_add(1, Ordering::SeqCst))
                .await;
            assert_eq!(answer, None);
            assert_eq!(asked.elapsed(), Duration::ZERO);
        }

        // The volume answers at last. On the real clock: the paused one would run out before a thread answers.
        tokio::time::resume();
        release.send(()).unwrap();
        drop(probe.slot.lock().await);
        assert_eq!(started.load(Ordering::SeqCst), 1);
        assert_eq!(probe.run(|| 2).await, Some(2));
    }
}
