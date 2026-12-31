//! What is wrong with the backups, if anything (decisions 1 to 3 of #66).

use jiff::SignedDuration;

use super::types::{BackupAlert, BackupFolderState, LiveDbIntegrity};
use crate::UtcInstant;

/// Older than this, what is covered by a backup is too old.
const MAX_AGE: SignedDuration = SignedDuration::from_hours(48);
/// What the backup that is due after a start or a wake gets before its lateness shows.
const GRACE: SignedDuration = SignedDuration::from_mins(5);
/// Longer than this between two of the checks that come every minute, the Mac slept: a timer does not count that time.
const ASLEEP: SignedDuration = SignedDuration::from_mins(3);

/// What [`alert`] looks at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct AlertFacts {
    pub integrity: LiveDbIntegrity,
    pub folder: BackupFolderState,
    /// When the data was last known to be in a backup: the end of the last attempt that wrote one, or that found nothing
    /// new to write. A date in the future (the clock was set back) says nothing: leave it out.
    pub covered_at: Option<UtcInstant>,
    pub last_attempt_failed: bool,
    /// Since when scheduled attempts are possible: [`Awake::since`].
    pub awake_since: UtcInstant,
}

/// The most serious problem at `now`: the variants of [`BackupAlert`] are in that order.
pub(super) fn alert(facts: &AlertFacts, now: UtcInstant) -> Option<BackupAlert> {
    if facts.integrity == LiveDbIntegrity::Failed {
        return Some(BackupAlert::IntegrityFailed);
    }
    match facts.folder {
        BackupFolderState::NotSet => return Some(BackupAlert::FolderNotSet),
        BackupFolderState::Unreachable => return Some(BackupAlert::FolderUnreachable),
        BackupFolderState::Ok => {}
    }
    let is_old = facts
        .covered_at
        .map_or(facts.last_attempt_failed, |at| elapsed(at, now) > MAX_AGE);
    let gets_time = elapsed(facts.awake_since, now) < GRACE;
    (is_old && !gets_time).then_some(BackupAlert::Stale)
}

fn elapsed(from: UtcInstant, to: UtcInstant) -> SignedDuration {
    to.as_timestamp().duration_since(from.as_timestamp())
}

/// Since when scheduled attempts are possible: the start of the app, or the last wake of the Mac. It reads no clock.
///
/// A wake is seen as a gap between two checks. Whatever else stops them for as long (a restore, a long attempt, a clock
/// set forward) counts as one: the alert is then only a few minutes late, even when the checks never come back.
#[derive(Debug, Clone, Copy)]
pub(super) struct Awake {
    checked_at: UtcInstant,
    since: UtcInstant,
    /// When a gap was first noticed, until the check that ends it. Not `now` each time: an attempt that never ends stops
    /// the checks for good, and would hide the alert for as long.
    noticed_at: Option<UtcInstant>,
}

impl Awake {
    /// The app started at `now`.
    pub fn new(now: UtcInstant) -> Self {
        Self {
            checked_at: now,
            since: now,
            noticed_at: None,
        }
    }

    /// The check of every minute, at `now`.
    pub fn check(&mut self, now: UtcInstant) {
        self.since = if self.is_gap(now) {
            now
        } else {
            self.since.min(now)
        };
        self.checked_at = now;
        self.noticed_at = None;
    }

    /// The answer at `now`, which may come before the first check that follows a wake. Never later than `now`, even when
    /// the clock was set back.
    pub fn since(&mut self, now: UtcInstant) -> UtcInstant {
        if !self.is_gap(now) {
            return self.since.min(now);
        }
        let noticed_at = self.noticed_at.map_or(now, |at| at.min(now));
        self.noticed_at = Some(noticed_at);
        noticed_at
    }

    fn is_gap(&self, now: UtcInstant) -> bool {
        elapsed(self.checked_at, now) > ASLEEP
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Clock, FakeClock};

    const HOUR: SignedDuration = SignedDuration::from_hours(1);
    const MINUTE: SignedDuration = SignedDuration::from_mins(1);
    const SECOND: SignedDuration = SignedDuration::from_secs(1);

    fn clock() -> FakeClock {
        FakeClock::at_local("2026-12-01T12:00:00")
    }

    fn ago(now: UtcInstant, age: SignedDuration) -> UtcInstant {
        now.checked_add(-age).unwrap()
    }

    /// Nothing wrong: awake for a day, and covered an hour ago.
    fn fine(now: UtcInstant) -> AlertFacts {
        AlertFacts {
            integrity: LiveDbIntegrity::Ok,
            folder: BackupFolderState::Ok,
            covered_at: Some(ago(now, HOUR)),
            last_attempt_failed: false,
            awake_since: ago(now, HOUR * 24),
        }
    }

    #[test]
    fn the_most_serious_problem_comes_first() {
        use BackupAlert::{FolderNotSet, FolderUnreachable, IntegrityFailed, Stale};
        let now = clock().now();
        assert_eq!(alert(&fine(now), now), None);
        for integrity in [
            LiveDbIntegrity::Ok,
            LiveDbIntegrity::Failed,
            LiveDbIntegrity::Unknown,
        ] {
            for (folder, folder_alert) in [
                (BackupFolderState::Ok, None),
                (BackupFolderState::NotSet, Some(FolderNotSet)),
                (BackupFolderState::Unreachable, Some(FolderUnreachable)),
            ] {
                for (age, late) in [(HOUR, None), (HOUR * 49, Some(Stale))] {
                    let facts = AlertFacts {
                        integrity,
                        folder,
                        covered_at: Some(ago(now, age)),
                        ..fine(now)
                    };
                    let damaged = (integrity == LiveDbIntegrity::Failed).then_some(IntegrityFailed);
                    let want = damaged.or(folder_alert).or(late);
                    assert_eq!(alert(&facts, now), want, "{facts:?}");
                }
            }
        }
    }

    #[test]
    fn stale_starts_after_48_hours() {
        let now = clock().now();
        for (age, want) in [
            (HOUR * 48 - SECOND, None),
            (HOUR * 48, None),
            (HOUR * 48 + SECOND, Some(BackupAlert::Stale)),
        ] {
            for last_attempt_failed in [false, true] {
                let facts = AlertFacts {
                    covered_at: Some(ago(now, age)),
                    last_attempt_failed,
                    ..fine(now)
                };
                assert_eq!(alert(&facts, now), want, "{age:?}");
            }
        }
    }

    #[test]
    fn without_any_success_a_failure_is_enough() {
        let now = clock().now();
        let never = AlertFacts {
            covered_at: None,
            ..fine(now)
        };
        assert_eq!(alert(&never, now), None);
        let failed = AlertFacts {
            last_attempt_failed: true,
            ..never
        };
        assert_eq!(alert(&failed, now), Some(BackupAlert::Stale));
    }

    #[test]
    fn a_start_or_a_wake_hides_stale_for_five_minutes() {
        let now = clock().now();
        for (awake, want) in [
            (SignedDuration::ZERO, None),
            (GRACE - SECOND, None),
            (GRACE, Some(BackupAlert::Stale)),
        ] {
            for covered_at in [None, Some(ago(now, HOUR * 72))] {
                let facts = AlertFacts {
                    covered_at,
                    last_attempt_failed: true,
                    awake_since: ago(now, awake),
                    ..fine(now)
                };
                assert_eq!(alert(&facts, now), want, "{awake:?}");
            }
            let unset = AlertFacts {
                folder: BackupFolderState::NotSet,
                awake_since: ago(now, awake),
                ..fine(now)
            };
            assert_eq!(alert(&unset, now), Some(BackupAlert::FolderNotSet));
        }
    }

    #[test]
    fn a_gap_between_two_checks_is_a_wake() {
        let clock = clock();
        let started = clock.now();
        let mut awake = Awake::new(started);
        for _ in 0..10 {
            clock.advance(MINUTE);
            assert_eq!(awake.since(clock.now()), started);
            awake.check(clock.now());
        }
        // Late, but not asleep.
        clock.advance(ASLEEP);
        awake.check(clock.now());
        assert_eq!(awake.since(clock.now()), started);

        // A status read before the first check already knows.
        clock.advance(HOUR * 60);
        let woken = clock.now();
        assert_eq!(awake.since(woken), woken);
        clock.advance(MINUTE);
        awake.check(clock.now());
        let checked = clock.now();
        clock.advance(MINUTE);
        awake.check(clock.now());
        assert_eq!(awake.since(clock.now()), checked);
    }

    #[test]
    fn checks_that_never_come_back_hide_stale_only_once() {
        let clock = clock();
        let mut awake = Awake::new(clock.now());
        clock.advance(HOUR);
        let noticed = clock.now();
        for _ in 0..3 {
            assert_eq!(awake.since(clock.now()), noticed);
            clock.advance(GRACE);
        }
        // They do come back, then stop again.
        awake.check(clock.now());
        assert_eq!(awake.since(clock.now()), clock.now());
        clock.advance(HOUR);
        assert_eq!(awake.since(clock.now()), clock.now());
    }

    #[test]
    fn a_clock_set_back_does_not_hide_stale_until_it_catches_up() {
        let clock = clock();
        let mut awake = Awake::new(clock.now());
        clock.advance(-(HOUR * 24));
        let back = clock.now();
        assert_eq!(awake.since(back), back);
        awake.check(back);
        clock.advance(MINUTE);
        awake.check(clock.now());
        assert_eq!(awake.since(clock.now()), back);
    }
}
