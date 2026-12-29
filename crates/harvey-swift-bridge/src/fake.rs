//! Fake implementation, also used by tests: the status lives in memory, with the raw values of the real one.

use std::sync::atomic::{AtomicIsize, Ordering};

const NOT_REGISTERED: isize = 0;
const ENABLED: isize = 1;

static STATUS: AtomicIsize = AtomicIsize::new(NOT_REGISTERED);

pub fn status() -> isize {
    STATUS.load(Ordering::SeqCst)
}

pub fn register() -> isize {
    STATUS.store(ENABLED, Ordering::SeqCst);
    0
}

pub fn unregister() -> isize {
    STATUS.store(NOT_REGISTERED, Ordering::SeqCst);
    0
}

pub fn open_settings() {}

/// There is no AppKit to ask anything.
pub fn install_should_terminate(_callback: extern "C" fn() -> isize) -> isize {
    0
}

pub fn reply_should_terminate() {}
