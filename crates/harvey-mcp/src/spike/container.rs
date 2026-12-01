//! SPIKE(#27): compares the computed group directory with
//! `NSFileManager.containerURLForSecurityApplicationGroupIdentifier` (macOS only).
//!
//! Note: the API may create the container directory. `HARVEY_SPIKE_SKIP_CONTAINER_API=1` skips it,
//! to tell apart a macOS prompt caused by the API call from one caused by opening the DB.

use std::path::{Path, PathBuf};

use objc2_foundation::{NSFileManager, NSString};

/// Set to `1` to skip the API call.
pub const SKIP_ENV: &str = "HARVEY_SPIKE_SKIP_CONTAINER_API";

/// Result of the comparison, for logs.
pub fn compare(expected_group_dir: &Path, group: &str) -> &'static str {
    if std::env::var(SKIP_ENV).is_ok_and(|v| v == "1") {
        return "skipped";
    }
    match container_dir(group) {
        None => "nil",
        Some(dir) if dir == expected_group_dir => "same",
        Some(_) => "different",
    }
}

/// The App Group container directory macOS reports, if any.
pub fn container_dir(group: &str) -> Option<PathBuf> {
    let manager = NSFileManager::defaultManager();
    let url =
        manager.containerURLForSecurityApplicationGroupIdentifier(&NSString::from_str(group))?;
    url.path().map(|p| PathBuf::from(p.to_string()))
}
