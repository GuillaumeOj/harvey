//! SPIKE(#27): stderr-only logger (FR-161).
//!
//! It takes a static event name and a [`Value`], never a free-form string: counts, flags, static
//! words, durations, and paths that went through [`crate::spike::paths::Redacted`] (home → `~`, user
//! name and team ID masked). Data values and row contents cannot reach it.

use std::fmt;
use std::io::Write;

use crate::spike::paths::Redacted;

/// What a log line may carry.
#[derive(Debug)]
pub enum Value {
    /// A yes/no fact.
    Flag(bool),
    /// A count or a status code. Never a data value.
    Count(i64),
    /// A word chosen by the code (an enum rendered as text).
    Word(&'static str),
    /// A path with the home, user name and team ID masked.
    Path(Redacted),
    /// A duration in milliseconds.
    Millis(u128),
}

impl Value {
    /// A count from a `usize` (saturates).
    pub fn count(n: usize) -> Self {
        Self::Count(i64::try_from(n).unwrap_or(i64::MAX))
    }
}

impl fmt::Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Flag(b) => write!(f, "{b}"),
            Self::Count(n) => write!(f, "{n}"),
            Self::Word(w) => f.write_str(w),
            Self::Path(p) => write!(f, "{p}"),
            Self::Millis(ms) => write!(f, "{ms}ms"),
        }
    }
}

/// Writes `harvey-mcp-spike: <event>=<value>` to stderr. Never to stdout.
#[allow(
    clippy::needless_pass_by_value,
    reason = "call sites build the value inline"
)]
pub fn log(event: &'static str, value: Value) {
    // Ignore write errors: stderr may be closed by the client, and the protocol must go on.
    let _ = writeln!(
        std::io::stderr().lock(),
        "harvey-mcp-spike: {event}={value}"
    );
}
