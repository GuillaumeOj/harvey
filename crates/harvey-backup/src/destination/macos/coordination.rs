//! One coordinated write with `NSFileCoordinator`, given up when its turn does not come.

use std::any::Any;
use std::cell::{Cell, RefCell};
use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
use std::path::Path;
use std::ptr::NonNull;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use std::{io, thread};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2_foundation::{NSError, NSFileCoordinator, NSFileCoordinatorWritingOptions, NSURL};

use crate::destination::platform::{CoordinatedWrite, CoordinationError, Renamer};
use crate::sys::rename_exclusive;

const CANCEL_AGAIN: Duration = Duration::from_millis(100);

/// Blocks until `write` has returned, or will never run.
pub(super) fn write(
    folder: &Path,
    limit: Duration,
    write: CoordinatedWrite<'_>,
) -> Result<(), CoordinationError> {
    let url = NSURL::from_directory_path(folder).ok_or(CoordinationError::Failed)?;
    let coordinator = NSFileCoordinator::new();
    let turn = Turn::default();
    let write = RefCell::new(write);
    let panic: Cell<Option<Box<dyn Any + Send>>> = Cell::new(None);

    let accessor = RcBlock::new(|current: NonNull<NSURL>| {
        // SAFETY: the coordinator passes a valid `NSURL`, alive for as long as this block runs.
        #[allow(unsafe_code, reason = "a block gets raw pointers")]
        let current = unsafe { current.as_ref() };
        // Before `start`: without a path, the write must count as never run.
        let Some(folder) = current.to_file_path() else {
            return;
        };
        if !turn.start() {
            return;
        }
        let renamer = AnnouncedRename(&coordinator);
        // A panic must not unwind through Foundation, which would keep the folder claimed.
        let run = AssertUnwindSafe(|| (write.borrow_mut())(&folder, &renamer));
        panic.set(catch_unwind(run).err());
    });

    let mut error: Option<Retained<NSError>> = None;
    let phase = thread::scope(|scope| {
        let canceller = Canceller(&coordinator);
        let turn = &turn;
        thread::Builder::new()
            .name("backup-coordination-limit".to_owned())
            .spawn_scoped(scope, move || {
                if turn.expire_after(limit) {
                    // Again until it returns: Apple only promises to cancel a request that is already active.
                    loop {
                        canceller.cancel();
                        if turn.has_ended_within(CANCEL_AGAIN) {
                            break;
                        }
                    }
                }
            })
            // Without it, the wait could last for ever.
            .map_err(|_| CoordinationError::Failed)?;
        // No option: this waits for whoever coordinates the folder itself. The others would also wait for each file in
        // it, such as an older backup that iCloud is still sending.
        coordinator.coordinateWritingItemAtURL_options_error_byAccessor(
            &url,
            NSFileCoordinatorWritingOptions::empty(),
            Some(&mut error),
            &accessor,
        );
        Ok(turn.end())
    })?;

    if let Some(panic) = panic.take() {
        resume_unwind(panic);
    }
    match phase {
        Phase::Started => Ok(()),
        Phase::Expired => Err(CoordinationError::TimedOut),
        // Refused, or the block was not called for a reason of its own: never a success.
        Phase::Waiting | Phase::Ended => {
            // The code only: the rest of the error holds the path.
            let code = error.map(|e| e.code());
            tracing::warn!(code, "file coordination failed");
            Err(CoordinationError::Failed)
        }
    }
}

/// Lets another thread cancel, and nothing else.
struct Canceller<'a>(&'a NSFileCoordinator);

// SAFETY: a coordinator belongs to one thread, except for `cancel`, which Apple documents as callable from any thread.
// It is all that this type gives access to, and the borrow keeps the coordinator alive.
#[allow(
    unsafe_code,
    reason = "the binding cannot know the exception for `cancel`"
)]
unsafe impl Send for Canceller<'_> {}

impl Canceller<'_> {
    fn cancel(&self) {
        self.0.cancel();
    }
}

struct AnnouncedRename<'a>(&'a NSFileCoordinator);

impl Renamer for AnnouncedRename<'_> {
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        let urls = NSURL::from_file_path(from).zip(NSURL::from_file_path(to));
        if let Some((from, to)) = &urls {
            self.0.itemAtURL_willMoveToURL(from, to);
        }
        rename_exclusive(from, to)?;
        if let Some((from, to)) = &urls {
            self.0.itemAtURL_didMoveToURL(from, to);
        }
        Ok(())
    }
}

/// Decides once between the write and the limit: when both come together, only one of them wins.
#[derive(Default)]
struct Turn {
    phase: Mutex<Phase>,
    changed: Condvar,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum Phase {
    #[default]
    Waiting,
    /// The write runs, or has run. Nothing cancels it any more.
    Started,
    /// Too late: the write must not run any more.
    Expired,
    /// The coordinator has returned.
    Ended,
}

impl Turn {
    /// Whether the write may run. True once at most.
    fn start(&self) -> bool {
        self.leave_waiting(self.lock(), Phase::Started)
    }

    /// Waits for `limit` at most. True: the turn did not come, and never will.
    fn expire_after(&self, limit: Duration) -> bool {
        let (phase, _) = self
            .changed
            .wait_timeout_while(self.lock(), limit, |phase| *phase == Phase::Waiting)
            .unwrap_or_else(PoisonError::into_inner);
        self.leave_waiting(phase, Phase::Expired)
    }

    /// The coordinator has returned: releases the thread of the limit, and tells how far it went.
    fn end(&self) -> Phase {
        let phase = std::mem::replace(&mut *self.lock(), Phase::Ended);
        self.changed.notify_all();
        phase
    }

    fn has_ended_within(&self, wait: Duration) -> bool {
        let (phase, _) = self
            .changed
            .wait_timeout_while(self.lock(), wait, |phase| *phase != Phase::Ended)
            .unwrap_or_else(PoisonError::into_inner);
        *phase == Phase::Ended
    }

    fn leave_waiting(&self, mut phase: MutexGuard<'_, Phase>, next: Phase) -> bool {
        let waiting = *phase == Phase::Waiting;
        if waiting {
            *phase = next;
            self.changed.notify_all();
        }
        waiting
    }

    fn lock(&self) -> MutexGuard<'_, Phase> {
        self.phase.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_write_starts_once() {
        let turn = Turn::default();
        assert!(turn.start());
        assert!(!turn.start());
        assert!(!turn.expire_after(Duration::ZERO));
        assert_eq!(turn.end(), Phase::Started);
        assert!(!turn.start());
    }

    #[test]
    fn nothing_starts_after_the_limit() {
        let turn = Turn::default();
        assert!(turn.expire_after(Duration::ZERO));
        assert!(!turn.start());
        assert!(!turn.has_ended_within(Duration::ZERO));
        assert_eq!(turn.end(), Phase::Expired);
        assert!(turn.has_ended_within(Duration::ZERO));
    }

    #[test]
    fn the_end_releases_the_limit() {
        let turn = Turn::default();
        thread::scope(|scope| {
            let limit = scope.spawn(|| turn.expire_after(Duration::from_secs(600)));
            assert_eq!(turn.end(), Phase::Waiting);
            assert!(!limit.join().unwrap());
        });
        assert!(!turn.start());
    }

    #[test]
    fn the_write_and_the_limit_never_both_win() {
        for _ in 0..2000 {
            let turn = Turn::default();
            let (started, expired) = thread::scope(|scope| {
                let expired = scope.spawn(|| turn.expire_after(Duration::ZERO));
                (turn.start(), expired.join().unwrap())
            });
            assert_ne!(started, expired);
        }
    }
}
