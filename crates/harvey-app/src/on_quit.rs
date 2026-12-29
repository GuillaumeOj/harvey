//! Work to do when the user quits (#47), after the editors are saved and before the process ends. The backup
//! ([`backup_schedule::register_on_quit`](crate::backup_schedule::register_on_quit), #63) is registered once startup
//! succeeded:
//!
//! ```ignore
//! hooks.register("backup", Duration::from_secs(8), move || {
//!     let (runner, ctx) = (runner.clone(), ctx.clone());
//!     async move {
//!         if let Err(e) = runner.back_up_on_quit(&ctx).await {
//!             tracing::warn!(kind = %AppError::from(e), "no backup on quit");
//!         }
//!     }
//! });
//! ```
//!
//! What a hook can count on, and what it must respect:
//!
//! - Hooks run one after the other, in registration order. The windows flushed their editors (or had [`HOLD`] to do
//!   so), so the hook sees the last edits.
//! - They run on every user-initiated quit: ⌘Q, « Quitter Harvey », Dock › Quitter, logout and shutdown. They do not
//!   run on a crash, a forced quit, a failed startup, or once the user insisted (a second ⌘Q).
//! - All of them together have [`BUDGET`] (10 s), because a logout waits for us. A hook gets its own timeout or what is
//!   left of the budget, whichever is shorter; with nothing left it is skipped.
//! - **A hook must leave nothing half-written if the process ends at any moment.** A timeout aborts its task at the next
//!   `.await` only: work already inside `spawn_blocking` goes on until the process ends under it. Write to a temporary
//!   file and rename it, or use a transaction.
//! - A timeout or a panic is logged with the hook's name and nothing else, and the next hook runs. A hook logs its own
//!   errors, without personal data.
//!
//! [`HOLD`]: crate::quit::HOLD

use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use tokio::time::Instant;

use crate::quit::QuitHold;

/// The time all the hooks have together.
pub const BUDGET: Duration = Duration::from_secs(10);

type HookFuture = Pin<Box<dyn Future<Output = ()> + Send>>;

struct Hook {
    name: &'static str,
    timeout: Duration,
    run: Box<dyn Fn() -> HookFuture + Send + Sync>,
}

/// The registered hooks. Managed by the app.
#[derive(Default)]
pub struct OnQuitHooks(Mutex<Vec<Arc<Hook>>>);

impl fmt::Debug for OnQuitHooks {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let names: Vec<_> = self.hooks().iter().map(|hook| hook.name).collect();
        f.debug_tuple("OnQuitHooks").field(&names).finish()
    }
}

impl OnQuitHooks {
    fn hooks(&self) -> MutexGuard<'_, Vec<Arc<Hook>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Adds a hook after those already registered. `name` is for the log. See the module doc for the rules.
    pub fn register<F, Fut>(&self, name: &'static str, timeout: Duration, hook: F)
    where
        F: Fn() -> Fut + Send + Sync + 'static,
        Fut: Future<Output = ()> + Send + 'static,
    {
        self.hooks().push(Arc::new(Hook {
            name,
            timeout,
            run: Box::new(move || Box::pin(hook())),
        }));
    }

    /// Runs the hooks while `hold` lets them start.
    pub(crate) async fn run(&self, hold: &QuitHold) {
        self.run_within(hold, BUDGET).await;
    }

    async fn run_within(&self, hold: &QuitHold, budget: Duration) {
        let deadline = Instant::now() + budget;
        let hooks = self.hooks().clone();
        for hook in hooks {
            let name = hook.name;
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                tracing::warn!(hook = name, "on-quit hook skipped: no time left");
                continue;
            }
            let limit = hook.timeout.min(left);
            // Its own task: a panic stays in it, wherever it happens.
            let started = hold.start_hook(|| tokio::spawn(async move { (hook.run)().await }));
            let Some(mut task) = started else {
                return;
            };
            match tokio::time::timeout(limit, &mut task).await {
                Ok(Ok(())) => {}
                Ok(Err(_)) => tracing::error!(hook = name, "on-quit hook panicked"),
                Err(_) => {
                    task.abort();
                    tracing::warn!(hook = name, "on-quit hook timed out");
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use super::{BUDGET, OnQuitHooks};
    use crate::quit::{Ending, QuitHold, Step};

    const LONG: Duration = Duration::from_secs(30);
    const SHORT: Duration = Duration::from_millis(30);

    type Log = Arc<Mutex<Vec<&'static str>>>;

    /// A hold whose hooks may run.
    fn in_hooks() -> QuitHold {
        let hold = QuitHold::default();
        assert_eq!(hold.request(Vec::new()), Some(Step::RunHooks));
        hold
    }

    /// Registers a hook that writes its name after `delay`.
    fn logs(
        hooks: &OnQuitHooks,
        name: &'static str,
        timeout: Duration,
        delay: Duration,
        log: &Log,
    ) {
        let log = log.clone();
        hooks.register(name, timeout, move || {
            let log = log.clone();
            async move {
                tokio::time::sleep(delay).await;
                log.lock().unwrap().push(name);
            }
        });
    }

    #[tokio::test]
    async fn hooks_run_one_after_the_other_in_registration_order() {
        let (hooks, log, hold) = (OnQuitHooks::default(), Log::default(), in_hooks());
        logs(&hooks, "slow", LONG, SHORT, &log);
        logs(&hooks, "second", LONG, Duration::ZERO, &log);
        logs(&hooks, "third", LONG, Duration::ZERO, &log);
        hooks.run(&hold).await;
        assert_eq!(*log.lock().unwrap(), ["slow", "second", "third"]);
        assert_eq!(hold.hooks_done(), Some(Ending::Exit));
        assert_eq!(
            format!("{hooks:?}"),
            r#"OnQuitHooks(["slow", "second", "third"])"#
        );
    }

    #[tokio::test]
    async fn a_timeout_or_a_panic_does_not_stop_the_next_hook() {
        let (hooks, log) = (OnQuitHooks::default(), Log::default());
        logs(&hooks, "stuck", SHORT, LONG, &log);
        hooks.register("panics", LONG, || async { panic!("on purpose") });
        // Before its future exists: still inside the hook's own task.
        hooks.register("panics early", LONG, || -> std::future::Ready<()> {
            panic!("on purpose")
        });
        logs(&hooks, "last", LONG, Duration::ZERO, &log);
        hooks.run(&in_hooks()).await;
        assert_eq!(*log.lock().unwrap(), ["last"]);
    }

    #[tokio::test]
    async fn the_budget_bounds_all_the_hooks_together() {
        let (hooks, log) = (OnQuitHooks::default(), Log::default());
        logs(&hooks, "stuck", LONG, LONG, &log);
        logs(&hooks, "too late", LONG, Duration::ZERO, &log);
        tokio::time::timeout(LONG / 2, hooks.run_within(&in_hooks(), SHORT))
            .await
            .expect("the budget cuts the hook's own timeout");
        assert!(log.lock().unwrap().is_empty());
        assert_eq!(BUDGET, Duration::from_secs(10));
    }

    #[tokio::test]
    async fn no_hook_starts_once_the_user_insisted() {
        let (hooks, log) = (OnQuitHooks::default(), Log::default());
        let hold = Arc::new(in_hooks());
        let insisting = hold.clone();
        hooks.register("first", LONG, move || {
            let hold = insisting.clone();
            async move {
                assert_eq!(hold.request(Vec::new()), Some(Step::Finish(Ending::Exit)));
            }
        });
        logs(&hooks, "later", LONG, Duration::ZERO, &log);
        hooks.run(&hold).await;
        assert!(log.lock().unwrap().is_empty());
        assert_eq!(hold.hooks_done(), None);
    }
}
