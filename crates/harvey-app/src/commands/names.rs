/// Every app command, by its Tauri name. `build.rs` includes this file to declare them in the app manifest, and
/// tests check it against the specta builder and the capability files. Add a command here when you add one there.
pub const COMMANDS: &[&str] = &[
    "app_info",
    "app_quit",
    "app_ready",
    "settings_get",
    "settings_update",
    "main__settings_get",
    "main__settings_update",
    "settings_window_open",
    "settings_about",
    "maintenance_status",
    "ref_list",
    "ref_create",
    "ref_update",
    "ref_reorder",
    "ref_deactivate",
    "ref_delete",
];
