//! Real macOS implementation: the `@_cdecl` functions of `swift/Sources/HarveySwiftBridge/`.

// SAFETY: the signatures match `LoginItem.swift` (Swift `Int` is `isize`). The functions are `safe`: they take no
// argument, return an integer or nothing, share no memory with Rust and catch their Swift errors.
unsafe extern "C" {
    #[link_name = "harvey_login_item_status"]
    pub safe fn status() -> isize;
    #[link_name = "harvey_login_item_register"]
    pub safe fn register() -> isize;
    #[link_name = "harvey_login_item_unregister"]
    pub safe fn unregister() -> isize;
    #[link_name = "harvey_open_login_items_settings"]
    pub safe fn open_settings();
}

// SAFETY: the signatures match `Terminate.swift`. The functions are `safe`: the only argument is a plain function
// pointer that lives as long as the process, and they check or hop to the main thread themselves.
unsafe extern "C" {
    #[link_name = "harvey_install_should_terminate"]
    pub safe fn install_should_terminate(callback: extern "C" fn() -> isize) -> isize;
    #[link_name = "harvey_reply_should_terminate"]
    pub safe fn reply_should_terminate();
}
