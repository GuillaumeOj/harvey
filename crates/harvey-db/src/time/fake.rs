//! `FakeClock`: a clock tests set and move by hand.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use jiff::SignedDuration;
use jiff::civil::DateTime;
use jiff::tz::TimeZone;

use super::{Clock, UtcInstant, fixtures};

/// A clock that only moves when told to (feature `test-util`).
///
/// Clones share their state: a test keeps one handle and gives another to the code under test (as
/// `Arc<dyn Clock>`), then moves time with [`set`](Self::set) / [`advance`](Self::advance). The time zone starts as
/// `Europe/Paris`.
#[derive(Debug, Clone)]
pub struct FakeClock {
    state: Arc<Mutex<State>>,
}

#[derive(Debug)]
struct State {
    now: UtcInstant,
    time_zone: TimeZone,
}

impl FakeClock {
    /// A clock stopped at `now`, in `Europe/Paris`.
    #[must_use]
    pub fn new(now: UtcInstant) -> Self {
        Self {
            state: Arc::new(Mutex::new(State {
                now,
                time_zone: fixtures::paris(),
            })),
        }
    }

    /// A clock stopped at the local date-time `local` (`2026-03-29T01:59:00`) in `Europe/Paris`; see
    /// [`set_local`](Self::set_local) for how gaps and folds resolve.
    ///
    /// # Panics
    ///
    /// As [`set_local`](Self::set_local).
    #[must_use]
    pub fn at_local(local: &str) -> Self {
        let clock = Self::new(UtcInstant::MIN);
        clock.set_local(local);
        clock
    }

    /// Moves the clock to `now`.
    pub fn set(&self, now: UtcInstant) {
        self.lock().now = now;
    }

    /// Moves the clock to the local date-time `local` (`2026-10-25T02:30:00`) in the clock's current zone.
    ///
    /// Resolved with jiff's `compatible` disambiguation: a local time in a gap (it does not exist, as 02:30 on a DST
    /// start night) gives the later reading, the one after the gap; a local time in a fold (it happens twice, as
    /// 02:30 on a DST end night) gives the earlier instant.
    ///
    /// # Panics
    ///
    /// If `local` is not a civil date-time jiff can parse, or lies outside years 0001–9999.
    pub fn set_local(&self, local: &str) {
        let dt: DateTime = local
            .parse()
            .expect("a civil date-time such as 2026-03-29T01:59:00");
        let mut state = self.lock();
        let ts = state
            .time_zone
            .to_ambiguous_timestamp(dt)
            .compatible()
            .expect("a local time in range");
        state.now = UtcInstant::from_timestamp(ts).expect("a local time in years 0001-9999");
    }

    /// Moves the clock by `duration`; a negative duration moves it back ("the clock went backwards").
    ///
    /// # Panics
    ///
    /// If the result is outside years 0001–9999.
    pub fn advance(&self, duration: SignedDuration) {
        let mut state = self.lock();
        state.now = state
            .now
            .checked_add(duration)
            .expect("FakeClock::advance stays in years 0001-9999");
    }

    /// Changes the time zone. `now()` does not change; `today()` may.
    pub fn set_time_zone(&self, time_zone: TimeZone) {
        self.lock().time_zone = time_zone;
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        // A test that panicked while holding the lock left a valid state: there is no partial update.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Clock for FakeClock {
    fn now(&self) -> UtcInstant {
        self.lock().now
    }

    fn time_zone(&self) -> TimeZone {
        self.lock().time_zone.clone()
    }
}
