//! SPIKE(#27): strategy B, find the host app by bundle id with LaunchServices (macOS only).

use std::path::PathBuf;
use std::ptr::NonNull;

use objc2_core_foundation::{CFArray, CFError, CFRetained, CFString, CFURL};

#[link(name = "CoreServices", kind = "framework")]
#[allow(unsafe_code)]
unsafe extern "C-unwind" {
    fn LSCopyApplicationURLsForBundleIdentifier(
        bundle_id: &CFString,
        out_error: *mut *mut CFError,
    ) -> Option<NonNull<CFArray<CFURL>>>;
}

/// Application bundles registered for `bundle_id`, in LaunchServices preference order.
#[allow(unsafe_code)]
pub fn app_urls(bundle_id: &str) -> Vec<PathBuf> {
    let id = CFString::from_str(bundle_id);
    // SAFETY: `id` is a valid CFString; a null out-error pointer is allowed by the API.
    let raw = unsafe { LSCopyApplicationURLsForBundleIdentifier(&id, std::ptr::null_mut()) };
    let Some(raw) = raw else { return Vec::new() };
    // SAFETY: the function follows the Create rule, so we own the returned +1 reference, and
    // the array holds CFURLs.
    let urls = unsafe { CFRetained::from_raw(raw) };
    urls.iter().filter_map(|u| u.to_file_path()).collect()
}
