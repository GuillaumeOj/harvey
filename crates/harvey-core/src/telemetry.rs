//! Logging and the panic hook.
//!
//! Logs go to stderr only: `harvey-mcp` uses stdout for the MCP protocol. See [`crate::privacy`] for what may be
//! logged.

use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};

use tracing::level_filters::LevelFilter;

/// Name of the environment variable that sets the log level (`error`, `warn`, `info`, `debug`, `trace`, `off`).
pub const LOG_ENV: &str = "HARVEY_LOG";

static LOGGING: AtomicBool = AtomicBool::new(false);

/// Installs the stderr logger for the binary `target`. The level comes from `HARVEY_LOG` (default `info`; an
/// unknown value falls back to `info`). Calling it again, or after another subscriber is set, does nothing.
pub fn init(target: &'static str) {
    let level = std::env::var(LOG_ENV)
        .ok()
        .and_then(|v| LevelFilter::from_str(v.trim()).ok())
        .unwrap_or(LevelFilter::INFO);
    let installed = tracing_subscriber::fmt()
        .with_max_level(level)
        .with_writer(std::io::stderr)
        .with_ansi(false)
        .try_init()
        .is_ok();
    if installed {
        // At `off` the tracing line is dropped, so the hook keeps its stderr fallback.
        LOGGING.store(level != LevelFilter::OFF, Ordering::Release);
        tracing::debug!(binary = target, "logging started");
    }
}

/// Replaces the default panic hook: logs `panicked at <file>:<line>` and the thread name, never the payload (it may
/// hold a personal value), so no backtrace is printed even with `RUST_BACKTRACE`. Does not abort: each binary keeps its own `panic` strategy.
pub fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        let (file, line) = info
            .location()
            .map_or(("<unknown>", 0), |l| (l.file(), l.line()));
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("<unnamed>");
        tracing::error!(thread = name, "panicked at {file}:{line}");
        // Without a subscriber the line above goes nowhere.
        if !LOGGING.load(Ordering::Acquire) {
            eprintln!("panicked at {file}:{line} (thread {name})");
        }
    }));
}
