//! `applicationShouldTerminate:`, which tao's app delegate does not implement: Dock › Quitter, logout and shutdown ask
//! the app through it before they end the process.

/// `NSApplication.TerminateReply`, without « cancel »: Harvey never cancels a logout.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TerminateReply {
    /// End the process.
    Now,
    /// Wait for the app's reply, then end the process.
    Later,
}
