//! `SMAppService.mainApp`: the app as a login item. The calls may block on a system service: never make them on the
//! main thread.

use crate::platform;

/// `SMAppService.Status`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    NotRegistered,
    Enabled,
    /// Registered, waiting for the user in System Settings.
    RequiresApproval,
    /// macOS cannot find the app's login item.
    NotFound,
}

impl Status {
    /// From the raw `SMAppService.Status`. A value this crate does not know is [`Status::NotFound`].
    fn from_raw(raw: isize) -> Self {
        match raw {
            0 => Self::NotRegistered,
            1 => Self::Enabled,
            2 => Self::RequiresApproval,
            _ => Self::NotFound,
        }
    }
}

/// The `NSError` code of a failed call. Its text stays in Swift: it may name paths.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ErrorCode(pub isize);

/// 0 is success, anything else the `NSError` code.
fn check(code: isize) -> Result<(), ErrorCode> {
    if code == 0 {
        Ok(())
    } else {
        Err(ErrorCode(code))
    }
}

/// The current status.
#[must_use]
pub fn status() -> Status {
    Status::from_raw(platform::status())
}

/// Registers the app to open at login.
///
/// # Errors
///
/// The `NSError` code of `SMAppService.register()`.
pub fn register() -> Result<(), ErrorCode> {
    check(platform::register())
}

/// Stops opening the app at login.
///
/// # Errors
///
/// The `NSError` code of `SMAppService.unregister()`.
pub fn unregister() -> Result<(), ErrorCode> {
    check(platform::unregister())
}

/// Opens System Settings › General › Login Items.
pub fn open_settings() {
    platform::open_settings();
}

#[cfg(test)]
mod tests {
    use super::{ErrorCode, Status, check, status};

    #[test]
    fn raw_statuses_map_and_unknown_ones_are_not_found() {
        for (raw, expected) in [
            (0, Status::NotRegistered),
            (1, Status::Enabled),
            (2, Status::RequiresApproval),
            (3, Status::NotFound),
            (4, Status::NotFound),
            (-1, Status::NotFound),
        ] {
            assert_eq!(Status::from_raw(raw), expected, "{raw}");
        }
    }

    #[test]
    fn zero_is_success_and_anything_else_an_error_code() {
        assert_eq!(check(0), Ok(()));
        assert_eq!(check(1), Err(ErrorCode(1)));
        assert_eq!(check(-1), Err(ErrorCode(-1)));
    }

    /// Links and calls the Swift function on macOS. Read only: a test must never register a real login item. The test
    /// binary is not in a bundle, so it is never enabled.
    #[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
    #[test]
    fn the_real_status_is_readable() {
        assert_ne!(status(), Status::Enabled);
    }

    #[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
    #[test]
    fn the_fake_keeps_its_status_in_memory() {
        use super::{open_settings, register, unregister};

        assert_eq!(status(), Status::NotRegistered);
        assert_eq!(register(), Ok(()));
        assert_eq!(status(), Status::Enabled);
        assert_eq!(unregister(), Ok(()));
        assert_eq!(status(), Status::NotRegistered);
        open_settings();
        assert_eq!(status(), Status::NotRegistered);
    }
}
