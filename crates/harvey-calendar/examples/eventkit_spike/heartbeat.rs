//! Caller-side heartbeat: proves the Tokio thread never blocks on EventKit.
//!
//! A task sleeps `PERIOD` in a loop and records how late each wake-up is. If
//! any EventKit call ran (or blocked) on the caller thread, the delay would
//! show up here.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::time::Instant;

pub const PERIOD: Duration = Duration::from_millis(1);
/// Spike target (#25, ADR-002): p99 of tick delays within this.
pub const TARGET: Duration = Duration::from_millis(5);

/// Tick delays, in microseconds.
#[derive(Debug, Default, Clone)]
pub struct Stats {
    delays_us: Vec<u64>,
    /// (time since start, delay) of every tick later than [`TARGET`].
    outliers: Vec<(Duration, Duration)>,
}

impl Stats {
    pub fn record_at(&mut self, since_start: Duration, delay: Duration) {
        if delay > TARGET {
            self.outliers.push((since_start, delay));
        }
        self.record(delay);
    }

    pub fn record(&mut self, delay: Duration) {
        self.delays_us
            .push(u64::try_from(delay.as_micros()).unwrap_or(u64::MAX));
    }

    pub fn ticks(&self) -> usize {
        self.delays_us.len()
    }

    pub fn max(&self) -> Duration {
        Duration::from_micros(self.delays_us.iter().copied().max().unwrap_or(0))
    }

    /// Nearest-rank percentile (`p` in 0..=100).
    pub fn percentile(&self, p: u8) -> Duration {
        Duration::from_micros(percentile_us(&self.delays_us, p))
    }

    /// Ticks later than [`TARGET`]: tells one OS-scheduling outlier from a
    /// caller that really blocks (which delays every tick during a command).
    pub fn over_target(&self) -> usize {
        let target = u64::try_from(TARGET.as_micros()).unwrap_or(u64::MAX);
        self.delays_us.iter().filter(|&&d| d > target).count()
    }

    /// ADR-002 criterion: p99 within [`TARGET`]. A strict max fails on OS
    /// scheduling jitter; outliers are listed so they can be checked against
    /// actor calls by hand.
    pub fn passes(&self) -> bool {
        self.percentile(99) <= TARGET
    }

    pub fn summary(&self) -> String {
        format!(
            "{} ticks, p50 {:?}, p99 {:?}, max {:?}, {} over target (target p99 <= {TARGET:?}): {}",
            self.ticks(),
            self.percentile(50),
            self.percentile(99),
            self.max(),
            self.over_target(),
            if self.passes() { "PASS" } else { "FAIL" }
        )
    }

    /// When the over-target ticks happened, to line them up with commands.
    pub fn outliers(&self) -> String {
        let list: Vec<String> = self
            .outliers
            .iter()
            .map(|(at, delay)| format!("+{:.3}s {delay:?}", at.as_secs_f64()))
            .collect();
        if list.is_empty() {
            "none".into()
        } else {
            list.join(", ")
        }
    }
}

/// Nearest-rank percentile over unsorted samples; 0 when empty.
pub fn percentile_us(samples: &[u64], p: u8) -> u64 {
    if samples.is_empty() {
        return 0;
    }
    let mut sorted = samples.to_vec();
    sorted.sort_unstable();
    let p = usize::from(p.min(100));
    let rank = (p * sorted.len()).div_ceil(100).max(1);
    sorted[rank - 1]
}

/// Running heartbeat; stop it with [`Heartbeat::stop`].
#[derive(Debug)]
pub struct Heartbeat {
    stats: Arc<Mutex<Stats>>,
    task: tokio::task::JoinHandle<()>,
}

impl Heartbeat {
    pub fn start() -> Self {
        let stats = Arc::new(Mutex::new(Stats::default()));
        let shared = Arc::clone(&stats);
        let task = tokio::spawn(async move {
            let started = Instant::now();
            loop {
                let expected = Instant::now() + PERIOD;
                tokio::time::sleep_until(expected).await;
                let late = Instant::now().saturating_duration_since(expected);
                shared
                    .lock()
                    .expect("heartbeat lock")
                    .record_at(started.elapsed(), late);
            }
        });
        Self { stats, task }
    }

    pub fn stop(self) -> Stats {
        self.task.abort();
        self.stats.lock().expect("heartbeat lock").clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percentile_uses_nearest_rank() {
        let samples: Vec<u64> = (1..=100).rev().collect();
        assert_eq!(percentile_us(&samples, 50), 50);
        assert_eq!(percentile_us(&samples, 99), 99);
        assert_eq!(percentile_us(&samples, 100), 100);
        assert_eq!(percentile_us(&samples, 0), 1);
        assert_eq!(percentile_us(&[], 50), 0);
        assert_eq!(percentile_us(&[7], 95), 7);
    }

    #[test]
    fn stats_pass_only_under_target() {
        let mut stats = Stats::default();
        stats.record(Duration::from_millis(1));
        stats.record(TARGET);
        assert!(stats.passes());
        stats.record(TARGET + Duration::from_micros(1));
        assert!(!stats.passes());
        assert_eq!(stats.ticks(), 3);
        assert_eq!(stats.over_target(), 1);
        stats.record_at(Duration::from_secs(2), TARGET * 2);
        assert_eq!(stats.outliers(), "+2.000s 10ms");
        assert!(stats.summary().ends_with("FAIL"));
    }

    #[test]
    fn one_outlier_in_many_ticks_still_passes() {
        let mut stats = Stats::default();
        for _ in 0..199 {
            stats.record(Duration::from_millis(1));
        }
        stats.record(TARGET * 3);
        assert_eq!(stats.over_target(), 1);
        assert!(stats.passes(), "p99 is within target");
    }

    #[tokio::test(start_paused = true)]
    async fn heartbeat_records_ticks() {
        let hb = Heartbeat::start();
        tokio::time::sleep(Duration::from_millis(20)).await;
        let stats = hb.stop();
        assert!(stats.ticks() >= 10, "got {} ticks", stats.ticks());
        assert!(stats.passes());
    }
}
