//! The log lines of one test, to check that nothing personal is in them.

use std::cell::RefCell;
use std::io;

use tracing::subscriber::DefaultGuard;

thread_local! {
    static LOGS: RefCell<Vec<u8>> = RefCell::default();
}

struct ThreadLogs;

impl io::Write for ThreadLogs {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        LOGS.with_borrow_mut(|logs| logs.extend_from_slice(buf));
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Captures every level of this thread, until [`finish`](Self::finish).
pub(crate) struct CapturedLogs(#[allow(dead_code, reason = "a guard")] DefaultGuard);

impl CapturedLogs {
    pub(crate) fn start() -> Self {
        // As in `links`: without a global subscriber, a test running beside this one can reach a log statement first
        // and leave it disabled. Whichever test comes first sets it.
        let _ = tracing::subscriber::set_global_default(tracing_subscriber::registry());
        LOGS.take();
        let subscriber = tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_writer(|| ThreadLogs)
            .finish();
        Self(tracing::subscriber::set_default(subscriber))
    }

    pub(crate) fn finish(self) -> String {
        String::from_utf8(LOGS.take()).unwrap()
    }
}
