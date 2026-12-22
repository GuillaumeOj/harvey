//! Real macOS implementation: the `@_cdecl` functions of `swift/Sources/HarveySwiftBridge/`.

// Swift `Int` is `isize`. Keep in sync with `LoginItem.swift`.
unsafe extern "C" {
    fn harvey_login_item_status() -> isize;
    fn harvey_login_item_register() -> isize;
    fn harvey_login_item_unregister() -> isize;
    fn harvey_open_login_items_settings();
}

// SAFETY, for every call below: the function takes no argument, returns an integer or nothing, shares no memory with
// Rust and catches its Swift errors.

pub fn status() -> isize {
    unsafe { harvey_login_item_status() }
}

pub fn register() -> isize {
    unsafe { harvey_login_item_register() }
}

pub fn unregister() -> isize {
    unsafe { harvey_login_item_unregister() }
}

pub fn open_settings() {
    unsafe { harvey_open_login_items_settings() }
}
