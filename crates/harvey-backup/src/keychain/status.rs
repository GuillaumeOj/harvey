//! `OSStatus` → [`KeyStoreError`]. The values are written out so that this compiles, and is tested, on every platform.

use crate::key_store::KeyStoreError;

pub(super) const USER_CANCELED: i32 = -128;
pub(super) const NO_ACCESS_FOR_ITEM: i32 = -25243;
pub(super) const AUTH_FAILED: i32 = -25293;
pub(super) const DUPLICATE_ITEM: i32 = -25299;
pub(super) const ITEM_NOT_FOUND: i32 = -25300;
pub(super) const INTERACTION_NOT_ALLOWED: i32 = -25308;
pub(super) const INTERACTION_REQUIRED: i32 = -25315;
pub(super) const IN_DARK_WAKE: i32 = -25320;
pub(super) const MISSING_ENTITLEMENT: i32 = -34018;
// Authorization Services, which the file-based keychain asks and whose codes it can return as they are.
pub(super) const AUTHORIZATION_DENIED: i32 = -60005;
pub(super) const AUTHORIZATION_CANCELED: i32 = -60006;
pub(super) const AUTHORIZATION_INTERACTION_NOT_ALLOWED: i32 = -60007;

/// Only "item not found" is [`Missing`](KeyStoreError::Missing): on that answer Harvey may create a new key, so a
/// refusal or a failure must never give it.
pub(super) fn to_error(status: i32) -> KeyStoreError {
    match status {
        ITEM_NOT_FOUND => KeyStoreError::Missing,
        USER_CANCELED
        | NO_ACCESS_FOR_ITEM
        | AUTH_FAILED
        | MISSING_ENTITLEMENT
        | AUTHORIZATION_DENIED
        | AUTHORIZATION_CANCELED => KeyStoreError::AccessDenied,
        // The system needed to ask (usually to unlock the keychain) and could not.
        INTERACTION_NOT_ALLOWED
        | INTERACTION_REQUIRED
        | IN_DARK_WAKE
        | AUTHORIZATION_INTERACTION_NOT_ALLOWED => KeyStoreError::Locked,
        code => KeyStoreError::Other { code },
    }
}
