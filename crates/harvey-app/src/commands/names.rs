/// Every app command, by its Tauri name. `build.rs` includes this file to declare them in the app manifest, and
/// tests check it against the specta builder and the capability files. Add a command here when you add one there.
pub const COMMANDS: &[&str] = &[
    "app_info",
    "app_quit",
    "app_ready",
    "app_quit_ready",
    "settings__app_quit_ready",
    "rich_text_rebase",
    "rich_text_to_markdown",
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
