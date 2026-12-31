//! When the app asks for a backup by itself (#63): every minute, whether one is due, and on quit. What is due, and the
//! attempt with its log line, are [`BackupRunner`]'s.

use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use harvey_core::Ctx;
use harvey_core::backup::{BackupOutcome, BackupRunner};
use tokio::time::{Instant, MissedTickBehavior, interval_at};

use crate::app_db::AppDb;
use crate::error::AppError;
use crate::on_quit::OnQuitHooks;
use crate::startup::AppState;

/// Before the first question: the launch backup is due 30 s after the start of the app.
const FIRST_CHECK: Duration = Duration::from_secs(30);

/// Between two questions. Short, because a timer does not count the time that the Mac sleeps.
const PERIOD: Duration = Duration::from_secs(60);

/// What the backup may take of the time that the on-quit hooks have together.
const ON_QUIT_LIMIT: Duration = Duration::from_secs(8);

/// The backups that the app makes by itself. Clones share the same one.
#[derive(Debug, Clone)]
pub struct BackupSchedule {
    runner: BackupRunner,
    db: Arc<AppDb>,
    /// For a database that no longer answers: it is backed up all the same, if it can be copied.
    last_ctx: Arc<Mutex<Option<Ctx>>>,
}

impl BackupSchedule {
    /// Nothing starts before [`run`](Self::run).
    pub fn new(state: &AppState) -> Self {
        Self {
            runner: state.backup_runner().clone(),
            db: Arc::clone(state.db()),
            last_ctx: Arc::default(),
        }
    }

    /// Makes the launch and the interval backups. Never returns: spawn it once, after startup succeeded.
    pub async fn run(self) {
        every_minute(|| {
            let schedule = self.clone();
            async move { schedule.check().await }
        })
        .await;
    }

    /// Registers the backup of the on-quit hooks. It waits for the attempt that is running, if any.
    pub fn register_on_quit(&self, hooks: &OnQuitHooks) {
        let schedule = self.clone();
        hooks.register("backup", ON_QUIT_LIMIT, move || {
            let schedule = schedule.clone();
            async move {
                if let Err(kind) = schedule.back_up_on_quit().await {
                    tracing::warn!(%kind, "no backup on quit");
                }
            }
        });
    }

    pub(crate) async fn check(&self) -> Result<Option<BackupOutcome>, AppError> {
        Ok(self.runner.run_due(&self.ctx().await?).await?)
    }

    async fn back_up_on_quit(&self) -> Result<Option<BackupOutcome>, AppError> {
        Ok(self.runner.back_up_on_quit(&self.ctx().await?).await?)
    }

    /// A new one each time: a restore closes the connections of the one before.
    async fn ctx(&self) -> Result<Ctx, AppError> {
        let current = self.db.ctx().await;
        let mut last = self.last_ctx.lock().unwrap_or_else(PoisonError::into_inner);
        match current {
            Ok(ctx) => Ok(last.insert(ctx).clone()),
            Err(AppError::Maintenance) => Err(AppError::Maintenance),
            Err(kind) => last.clone().ok_or(kind),
        }
    }
}

async fn every_minute<F, Fut>(make_due: F)
where
    F: Fn() -> Fut,
    Fut: Future<Output = Result<Option<BackupOutcome>, AppError>> + Send + 'static,
{
    let mut checks = interval_at(Instant::now() + FIRST_CHECK, PERIOD);
    // An attempt may take longer than a minute.
    checks.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        checks.tick().await;
        // Its own task: a panic stays in it.
        match tokio::spawn(make_due()).await {
            Ok(Ok(_)) => {}
            Ok(Err(kind)) => tracing::warn!(%kind, "backup schedule not checked"),
            Err(_) => tracing::error!("backup check panicked"),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::mpsc::Sender;

    use harvey_core::backup::{BackupHistory, BackupScheduler, BackupTrigger, FakePlatform};
    use harvey_core::{Actor, Clock, FakeClock};
    use jiff::SignedDuration;
    use sqlx::sqlite::SqliteConnectOptions;
    use sqlx::{ConnectOptions, Connection};
    use tempfile::TempDir;

    use super::*;
    use crate::events::BackupNotice;
    use crate::quit::{QuitHold, Step};
    use crate::startup::Platform;
    use crate::startup::testing::{boot_in, data_dir, fake_platform};

    const FOUR_HOURS: SignedDuration = SignedDuration::from_hours(4);

    /// The real scheduler on a clock of the test, with attempts that take no time and always succeed.
    #[derive(Clone)]
    struct Schedule {
        clock: FakeClock,
        started: Instant,
        scheduler: Arc<Mutex<BackupScheduler>>,
        history: Arc<Mutex<BackupHistory>>,
        /// Seconds of the Tokio clock since the start.
        attempts: Arc<Mutex<Vec<(u64, BackupTrigger)>>>,
    }

    impl Schedule {
        fn start() -> Self {
            let clock = FakeClock::at_local("2026-12-01T12:00:00");
            Self {
                started: Instant::now(),
                scheduler: Arc::new(Mutex::new(BackupScheduler::new(clock.now()))),
                clock,
                history: Arc::default(),
                attempts: Arc::default(),
            }
        }

        async fn make_due(self) -> Result<Option<BackupOutcome>, AppError> {
            let now = self.clock.now();
            let mut history = self.history.lock().unwrap();
            let due = self
                .scheduler
                .lock()
                .unwrap()
                .due(now, FOUR_HOURS, *history);
            Ok(due.map(|trigger| {
                *history = BackupHistory {
                    last_attempt_at: Some(now),
                    last_success_at: Some(now),
                };
                let at = self.started.elapsed().as_secs();
                self.attempts.lock().unwrap().push((at, trigger));
                BackupOutcome::Ok
            }))
        }

        /// Both clocks go on.
        async fn pass(&self, seconds: u32) {
            for _ in 0..seconds {
                self.clock.advance(SignedDuration::from_secs(1));
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }

        fn attempts(&self) -> Vec<(u64, BackupTrigger)> {
            self.attempts.lock().unwrap().clone()
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_launch_backup_then_one_every_interval() {
        let schedule = Schedule::start();
        let asked = schedule.clone();
        let task = tokio::spawn(every_minute(move || asked.clone().make_due()));
        schedule.pass(29).await;
        assert!(schedule.attempts().is_empty());
        schedule.pass(2).await;
        let launch = (30, BackupTrigger::Launch);
        assert_eq!(schedule.attempts(), [launch]);
        schedule.pass(4 * 3600).await;
        let interval = (30 + 4 * 3600, BackupTrigger::Interval);
        assert_eq!(schedule.attempts(), [launch, interval]);

        // The Mac sleeps for two days: only the wall clock goes on. One backup, within a minute.
        schedule.clock.advance(SignedDuration::from_hours(48));
        schedule.pass(3600).await;
        let after_sleep = (interval.0 + 60, BackupTrigger::Interval);
        assert_eq!(schedule.attempts(), [launch, interval, after_sleep]);
        task.abort();
    }

    #[tokio::test(start_paused = true)]
    async fn an_error_or_a_panic_does_not_stop_the_checks() {
        let asked = Arc::new(AtomicU32::new(0));
        let count = Arc::clone(&asked);
        let task = tokio::spawn(every_minute(move || {
            let n = count.fetch_add(1, Ordering::SeqCst);
            async move {
                match n {
                    0 => Err(AppError::Storage),
                    1 => panic!("expected by the test"),
                    _ => Ok(None),
                }
            }
        }));
        tokio::time::sleep(FIRST_CHECK + 3 * PERIOD + Duration::from_secs(1)).await;
        assert_eq!(asked.load(Ordering::SeqCst), 4);
        assert!(!task.is_finished());
        task.abort();
    }

    /// Runs `sql` on the database of `root`, outside the app.
    async fn sql(root: &TempDir, sql: &'static str) {
        let options = SqliteConnectOptions::new().filename(data_dir(root.path()).database());
        let mut conn = options.connect().await.unwrap();
        sqlx::query(sql).execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    }

    /// A damaged database cannot say its generation: it is backed up all the same. Before the first good check, the next
    /// one tries again.
    #[tokio::test]
    async fn a_database_that_stops_answering_is_still_backed_up() {
        let app = App::quitting().await;
        app.choose_folder().await;
        let schedule = BackupSchedule::new(&app.state);
        sql(&app.root, "ALTER TABLE maintenance RENAME TO damaged").await;
        schedule.check().await.unwrap_err();
        sql(&app.root, "ALTER TABLE damaged RENAME TO maintenance").await;
        assert_eq!(schedule.check().await, Ok(None));
        sql(&app.root, "ALTER TABLE maintenance RENAME TO damaged").await;
        assert_eq!(schedule.check().await, Ok(None));
        let outcome = schedule.back_up_on_quit().await;
        assert_eq!(outcome, Ok(Some(BackupOutcome::Ok)));
    }

    /// A started app whose hook is registered, during its quit.
    struct App {
        state: AppState,
        platform: Arc<FakePlatform>,
        outcomes: Arc<Mutex<Vec<BackupOutcome>>>,
        hooks: OnQuitHooks,
        hold: QuitHold,
        /// Last: the database closes before its directory goes.
        root: TempDir,
    }

    impl App {
        async fn quitting() -> Self {
            let root = tempfile::tempdir().unwrap();
            let platform = Arc::new(FakePlatform::new());
            let outcomes = Arc::new(Mutex::new(Vec::new()));
            let sink = Arc::clone(&outcomes);
            let parts = Platform {
                folders: Arc::clone(&platform) as _,
                ..fake_platform()
            };
            let on_backup = move |notice| {
                if let BackupNotice::Finished(outcome) = notice {
                    sink.lock().unwrap().push(outcome);
                }
            };
            let state = boot_in(root.path(), parts, |_| {}, on_backup)
                .await
                .unwrap();
            let hooks = OnQuitHooks::default();
            BackupSchedule::new(&state).register_on_quit(&hooks);
            let hold = QuitHold::default();
            assert_eq!(hold.request(Vec::new()), Some(Step::RunHooks));
            Self {
                state,
                platform,
                outcomes,
                hooks,
                hold,
                root,
            }
        }

        async fn choose_folder(&self) {
            let folder = self.root.path().join("backups");
            std::fs::create_dir(&folder).unwrap();
            let runner = self.state.backup_runner();
            runner.choose_folder(Actor::app(), folder).await.unwrap();
        }

        /// A manual backup in the middle of its write, until the sender is dropped.
        async fn hold_a_backup(&self) -> Sender<()> {
            let (is_entered, open) = self.platform.hold_next_write();
            let (runner, ctx) = (
                self.state.backup_runner().clone(),
                self.state.ctx().await.unwrap(),
            );
            tokio::spawn(async move { runner.back_up_now(&ctx).await });
            tokio::task::spawn_blocking(move || is_entered.recv().unwrap())
                .await
                .unwrap();
            open
        }

        fn outcomes(&self) -> Vec<BackupOutcome> {
            self.outcomes.lock().unwrap().clone()
        }
    }

    #[tokio::test]
    async fn a_quit_makes_a_backup() {
        let app = App::quitting().await;
        // No folder: nothing to do, and nothing to announce.
        app.hooks.run(&app.hold).await;
        assert!(app.outcomes().is_empty());
        app.choose_folder().await;
        app.hooks.run(&app.hold).await;
        assert_eq!(app.outcomes(), [BackupOutcome::Ok]);
    }

    #[tokio::test]
    async fn a_quit_waits_for_the_running_backup() {
        let app = App::quitting().await;
        app.choose_folder().await;
        let open = app.hold_a_backup().await;
        let release = async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            assert!(app.outcomes().is_empty());
            drop(open);
        };
        tokio::join!(app.hooks.run(&app.hold), release);
        // Then its own turn: nothing changed since.
        assert_eq!(
            app.outcomes(),
            [BackupOutcome::Ok, BackupOutcome::SkippedNoChange]
        );
    }

    #[tokio::test]
    async fn a_quit_gives_up_on_a_stuck_backup() {
        let app = App::quitting().await;
        app.choose_folder().await;
        let open = app.hold_a_backup().await;
        // It does not go on by itself: the held write is a blocking task.
        tokio::time::pause();
        let started = Instant::now();
        let pass = async {
            tokio::task::yield_now().await;
            // Timers fire on the next whole millisecond.
            tokio::time::advance(ON_QUIT_LIMIT + Duration::from_millis(10)).await;
        };
        tokio::join!(app.hooks.run(&app.hold), pass);
        assert!(started.elapsed() < ON_QUIT_LIMIT + Duration::from_secs(1));
        assert!(app.outcomes().is_empty());
        tokio::time::resume();

        // Not cut off by the hook's end: had the process lived on, the file would be there.
        drop(open);
        while app.outcomes().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(app.outcomes(), [BackupOutcome::Ok]);
    }
}
