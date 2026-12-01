//! Trailing-edge debounce for `EKEventStoreChangedNotification` ticks.
//!
//! Pure Tokio code, unit-tested on every platform with a paused clock.

use std::time::Duration;

use tokio::sync::mpsc;
use tokio::time::{Instant, sleep_until};

/// Quiet window used by the spike (#25). Production (#100) may pick 1 s.
pub const WINDOW: Duration = Duration::from_millis(500);

/// One coalesced burst, forwarded after `WINDOW` without a new raw tick.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Coalesced {
    /// Raw notifications folded into this burst.
    pub raw_count: usize,
}

/// Forwards one [`Coalesced`] per burst of raw ticks.
///
/// A burst ends when `window` passes without a new tick (trailing edge: each
/// tick restarts the window). Returns when the input closes, after flushing a
/// pending burst, or when the output is dropped.
///
/// A never-ending stream of ticks closer than `window` would never flush;
/// production code should add a max-wait cap (noted in ADR-002).
pub async fn run<T>(
    mut raw: mpsc::UnboundedReceiver<T>,
    window: Duration,
    out: mpsc::UnboundedSender<Coalesced>,
) {
    while raw.recv().await.is_some() {
        let mut raw_count = 1;
        let mut deadline = Instant::now() + window;
        let mut closed = false;
        loop {
            tokio::select! {
                tick = raw.recv() => match tick {
                    Some(_) => {
                        raw_count += 1;
                        deadline = Instant::now() + window;
                    }
                    None => {
                        closed = true;
                        break;
                    }
                },
                () = sleep_until(deadline) => break,
            }
        }
        if out.send(Coalesced { raw_count }).is_err() || closed {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn advance(ms: u64) {
        // Let the debounce task receive what was sent before time moves.
        tokio::task::yield_now().await;
        tokio::time::advance(Duration::from_millis(ms)).await;
        // Let the debounce task observe the new time.
        tokio::task::yield_now().await;
    }

    #[tokio::test(start_paused = true)]
    async fn burst_is_coalesced_into_one_forward() {
        let (tx, rx) = mpsc::unbounded_channel();
        let (out_tx, mut out_rx) = mpsc::unbounded_channel();
        tokio::spawn(run(rx, WINDOW, out_tx));

        for _ in 0..5 {
            tx.send(()).unwrap();
            advance(100).await;
        }
        assert!(
            out_rx.try_recv().is_err(),
            "must not fire inside the window"
        );
        // Last tick at 400 ms: the window ends at 900 ms, not 500 ms.
        advance(399).await;
        assert!(out_rx.try_recv().is_err(), "window restarts on each tick");
        advance(2).await;
        assert_eq!(out_rx.recv().await, Some(Coalesced { raw_count: 5 }));
    }

    #[tokio::test(start_paused = true)]
    async fn separated_bursts_forward_separately() {
        let (tx, rx) = mpsc::unbounded_channel();
        let (out_tx, mut out_rx) = mpsc::unbounded_channel();
        tokio::spawn(run(rx, WINDOW, out_tx));

        tx.send(()).unwrap();
        tx.send(()).unwrap();
        advance(600).await;
        tx.send(()).unwrap();
        advance(600).await;

        assert_eq!(out_rx.recv().await, Some(Coalesced { raw_count: 2 }));
        assert_eq!(out_rx.recv().await, Some(Coalesced { raw_count: 1 }));
    }

    #[tokio::test(start_paused = true)]
    async fn pending_burst_is_flushed_when_input_closes() {
        let (tx, rx) = mpsc::unbounded_channel();
        let (out_tx, mut out_rx) = mpsc::unbounded_channel();
        let task = tokio::spawn(run(rx, WINDOW, out_tx));

        tx.send(()).unwrap();
        drop(tx);
        task.await.unwrap();
        assert_eq!(out_rx.recv().await, Some(Coalesced { raw_count: 1 }));
        assert_eq!(out_rx.recv().await, None);
    }
}
