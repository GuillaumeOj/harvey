//! When the next automatic backup is due (decisions 16 and 17 of #63).

use jiff::SignedDuration;

use super::BackupTrigger;
use crate::UtcInstant;

/// Between the start of the app and the launch backup.
const LAUNCH_DELAY: SignedDuration = SignedDuration::from_secs(30);
/// Older than this, the last good backup is not enough at launch.
const LAUNCH_MAX_AGE: SignedDuration = SignedDuration::from_hours(24);

/// What the backup log says about the past. Either date may be in the future: the user can set the clock back.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BackupHistory {
    /// The end of the last attempt of any kind, whatever its outcome.
    pub last_attempt_at: Option<UtcInstant>,
    /// The end of the last attempt that wrote a file.
    pub last_success_at: Option<UtcInstant>,
}

/// Decides when a launch or an interval backup is due. It reads no clock and starts nothing: ask it every minute. One
/// long timer would not count the time that the Mac sleeps.
///
/// The interval is not a state: until an attempt ends, [`due`](Self::due) keeps giving the same answer.
#[derive(Debug, Clone, Copy)]
pub struct BackupScheduler {
    /// `None` once the launch backup was decided, either way.
    launch_at: Option<UtcInstant>,
    /// The interval counts from here, or from the last attempt when that is later.
    counts_from: UtcInstant,
    /// An attempt that was in the future when it was first seen. It still says nothing once the clock has passed it.
    ignored_attempt: Option<UtcInstant>,
}

impl BackupScheduler {
    /// The app started at `now`.
    #[must_use]
    pub fn new(now: UtcInstant) -> Self {
        Self {
            launch_at: Some(after(now, LAUNCH_DELAY)),
            counts_from: now,
            ignored_attempt: None,
        }
    }

    /// What is due at `now`, if anything. The launch backup is decided once, at the first call after its delay.
    pub fn due(
        &mut self,
        now: UtcInstant,
        interval: SignedDuration,
        history: BackupHistory,
    ) -> Option<BackupTrigger> {
        let interval_at = after(self.interval_start(now, history), interval);
        if self.launch_at.is_some_and(|at| at <= now) {
            self.launch_at = None;
            if is_old(history.last_success_at, now) {
                return Some(BackupTrigger::Launch);
            }
        }
        (interval_at <= now).then_some(BackupTrigger::Interval)
    }

    /// When the next automatic backup should run. Slightly in the past when it is due and the app has not asked yet.
    #[must_use]
    pub fn next_scheduled_at(
        &self,
        now: UtcInstant,
        interval: SignedDuration,
        history: BackupHistory,
    ) -> UtcInstant {
        let mut seen = *self;
        let interval_at = after(seen.interval_start(now, history), interval);
        match seen.launch_at {
            Some(at) if is_old(history.last_success_at, at.max(now)) => at.min(interval_at),
            _ => interval_at,
        }
    }

    /// Where the interval starts, after taking note of a clock that was set back.
    fn interval_start(&mut self, now: UtcInstant, history: BackupHistory) -> UtcInstant {
        self.counts_from = self.counts_from.min(now);
        self.launch_at = self.launch_at.map(|at| at.min(after(now, LAUNCH_DELAY)));
        let attempt = history
            .last_attempt_at
            .filter(|at| self.ignored_attempt != Some(*at));
        match attempt {
            Some(at) if at > now => {
                self.ignored_attempt = Some(at);
                self.counts_from = now;
                now
            }
            Some(at) => at.max(self.counts_from),
            None => self.counts_from,
        }
    }
}

/// A success in the future says nothing about its age.
fn is_old(success: Option<UtcInstant>, now: UtcInstant) -> bool {
    success.is_none_or(|at| at > now || after(at, LAUNCH_MAX_AGE) < now)
}

fn after(at: UtcInstant, duration: SignedDuration) -> UtcInstant {
    at.checked_add(duration).unwrap_or(UtcInstant::MAX)
}

#[cfg(test)]
mod tests {
    use harvey_db::time::fixtures::{DST_END, DST_START};

    use super::*;
    use crate::{Clock, FakeClock};

    const FOUR_HOURS: SignedDuration = SignedDuration::from_hours(4);
    const MINUTE: SignedDuration = SignedDuration::from_mins(1);
    const LAUNCH: Option<BackupTrigger> = Some(BackupTrigger::Launch);
    const INTERVAL: Option<BackupTrigger> = Some(BackupTrigger::Interval);

    /// The scheduler as the app uses it.
    struct App {
        clock: FakeClock,
        scheduler: BackupScheduler,
        interval: SignedDuration,
        history: BackupHistory,
    }

    impl App {
        /// Started at `clock`'s time, `success_age` after the last good backup.
        fn start(clock: FakeClock, success_age: Option<SignedDuration>) -> Self {
            let at = success_age.map(|age| clock.now().checked_add(-age).unwrap());
            Self {
                scheduler: BackupScheduler::new(clock.now()),
                clock,
                interval: FOUR_HOURS,
                history: BackupHistory {
                    last_attempt_at: at,
                    last_success_at: at,
                },
            }
        }

        /// Started with a recent backup, and past the launch decision.
        fn running() -> Self {
            let mut app = Self::start(noon(), Some(SignedDuration::from_hours(1)));
            assert_eq!(app.after(MINUTE), None);
            app
        }

        fn after(&mut self, duration: SignedDuration) -> Option<BackupTrigger> {
            self.clock.advance(duration);
            self.due()
        }

        fn due(&mut self) -> Option<BackupTrigger> {
            self.scheduler
                .due(self.clock.now(), self.interval, self.history)
        }

        fn attempt_ends(&mut self, success: bool) {
            let now = Some(self.clock.now());
            self.history.last_attempt_at = now;
            if success {
                self.history.last_success_at = now;
            }
        }

        /// From now to the next backup.
        fn next_in(&self) -> SignedDuration {
            let now = self.clock.now();
            self.scheduler
                .next_scheduled_at(now, self.interval, self.history)
                .as_timestamp()
                .duration_since(now.as_timestamp())
        }
    }

    fn noon() -> FakeClock {
        FakeClock::at_local("2026-12-01T12:00:00")
    }

    #[test]
    fn launch_waits_thirty_seconds() {
        let mut app = App::start(noon(), None);
        assert_eq!(app.due(), None);
        assert_eq!(app.next_in(), LAUNCH_DELAY);
        assert_eq!(app.after(SignedDuration::from_millis(29_999)), None);
        assert_eq!(app.after(SignedDuration::from_millis(1)), LAUNCH);
        // Once, even if nothing was written.
        assert_eq!(app.due(), None);
        app.attempt_ends(false);
        assert_eq!(app.after(MINUTE), None);
        assert_eq!(app.next_in(), FOUR_HOURS - MINUTE);
    }

    #[test]
    fn launch_needs_an_old_success() {
        let day = SignedDuration::from_hours(24);
        for (age, want) in [
            (SignedDuration::from_hours(1), None),
            (day - LAUNCH_DELAY, None),
            (day - LAUNCH_DELAY + SignedDuration::from_millis(1), LAUNCH),
            (day * 30, LAUNCH),
        ] {
            let mut app = App::start(noon(), Some(age));
            let next = if want.is_some() {
                LAUNCH_DELAY
            } else {
                FOUR_HOURS
            };
            assert_eq!(app.next_in(), next, "{age:?}");
            assert_eq!(app.after(LAUNCH_DELAY), want, "{age:?}");
        }
        // A failure since then does not make the success younger.
        let mut app = App::start(noon(), Some(day * 2));
        app.attempt_ends(false);
        assert_eq!(app.after(LAUNCH_DELAY), LAUNCH);
    }

    #[test]
    fn the_interval_counts_from_the_launch_of_the_app() {
        let mut app = App::start(noon(), Some(SignedDuration::from_hours(10)));
        assert_eq!(app.after(LAUNCH_DELAY), None);
        assert_eq!(app.next_in(), FOUR_HOURS - LAUNCH_DELAY);
        assert_eq!(app.after(FOUR_HOURS - LAUNCH_DELAY - MINUTE), None);
        assert_eq!(app.after(MINUTE), INTERVAL);
        // Until an attempt ends: a dropped trigger comes back.
        assert_eq!(app.after(MINUTE), INTERVAL);
        assert_eq!(app.next_in(), -MINUTE);
    }

    #[test]
    fn the_interval_counts_from_the_end_of_any_attempt() {
        for success in [true, false] {
            let mut app = App::running();
            app.clock.advance(SignedDuration::from_hours(3));
            app.attempt_ends(success);
            assert_eq!(app.next_in(), FOUR_HOURS);
            assert_eq!(app.after(FOUR_HOURS - MINUTE), None);
            assert_eq!(app.after(MINUTE), INTERVAL);
        }
    }

    #[test]
    fn one_backup_after_a_long_sleep() {
        let mut app = App::running();
        assert_eq!(app.after(SignedDuration::from_hours(50)), INTERVAL);
        app.attempt_ends(true);
        assert_eq!(app.due(), None);
        assert_eq!(app.after(FOUR_HOURS), INTERVAL);

        // Asleep since the launch: one as well, whichever it is.
        for (age, want) in [(1, INTERVAL), (100, LAUNCH)] {
            let mut app = App::start(noon(), Some(SignedDuration::from_hours(age)));
            assert_eq!(app.after(SignedDuration::from_hours(9)), want);
            app.attempt_ends(true);
            assert_eq!(app.due(), None);
        }
    }

    #[test]
    fn a_new_interval_applies_at_once() {
        let mut app = App::running();
        assert_eq!(app.after(SignedDuration::from_hours(2)), None);
        app.interval = SignedDuration::from_hours(1);
        assert_eq!(app.due(), INTERVAL);
        app.interval = SignedDuration::from_hours(168);
        assert_eq!(app.due(), None);
        assert_eq!(app.after(FOUR_HOURS), None);
    }

    #[test]
    fn a_clock_set_back_counts_again_from_now() {
        let mut app = App::running();
        app.attempt_ends(true);
        app.clock.advance(-SignedDuration::from_hours(2));
        assert_eq!(app.next_in(), FOUR_HOURS);
        assert_eq!(app.due(), None);
        // The clock passes the last attempt meanwhile, which changes nothing.
        assert_eq!(app.after(SignedDuration::from_hours(3)), None);
        assert_eq!(app.next_in(), SignedDuration::from_hours(1));
        assert_eq!(app.after(SignedDuration::from_hours(1)), INTERVAL);
        app.attempt_ends(true);
        assert_eq!(app.due(), None);
        assert_eq!(app.next_in(), FOUR_HOURS);
    }

    #[test]
    fn a_clock_set_back_before_the_launch_of_the_app() {
        let mut app = App::start(noon(), Some(SignedDuration::from_hours(1)));
        app.clock.advance(-SignedDuration::from_hours(24 * 365));
        assert_eq!(app.due(), None);
        // The success is in the future: it counts as old.
        assert_eq!(app.next_in(), LAUNCH_DELAY);
        assert_eq!(app.after(LAUNCH_DELAY), LAUNCH);
        assert_eq!(app.after(FOUR_HOURS - LAUNCH_DELAY), INTERVAL);
    }

    #[test]
    fn a_future_success_is_old_at_launch() {
        let mut app = App::start(noon(), Some(-SignedDuration::from_hours(48)));
        assert_eq!(app.after(LAUNCH_DELAY), LAUNCH);
        app.attempt_ends(true);
        assert_eq!(app.after(MINUTE), None);
        assert_eq!(app.after(FOUR_HOURS), INTERVAL);
    }

    #[test]
    fn four_hours_are_four_hours_across_a_dst_change() {
        for switch in [DST_START, DST_END] {
            let clock = FakeClock::new(switch);
            clock.advance(-SignedDuration::from_hours(2));
            let mut app = App::start(clock, Some(SignedDuration::from_hours(1)));
            assert_eq!(app.after(FOUR_HOURS - MINUTE), None);
            assert_eq!(app.after(MINUTE), INTERVAL);
        }
    }

    #[test]
    fn the_end_of_time_is_no_overflow() {
        let scheduler = BackupScheduler::new(UtcInstant::MAX);
        let next = scheduler.next_scheduled_at(UtcInstant::MAX, FOUR_HOURS, Default::default());
        assert_eq!(next, UtcInstant::MAX);
    }
}
