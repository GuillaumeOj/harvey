//! Window config guard (ADR-006, Drag and drop; Consequences #79/#80).
//!
//! Tauri's native drag-drop handler (`dragDropEnabled`, default `true`) makes wry's WKWebView subclass answer every
//! drag itself, so WebKit never sees it: with the handler on, a BlockNote block drag starts and the drop never moves
//! the block. Every window that hosts the editor must therefore set `dragDropEnabled: false`; the editor then guards
//! Finder file drops itself. Windows without an editor keep the native handler (default), and are not listed here.
//!
//! Tauri merges a config overlay as an RFC 7396 patch, which replaces arrays wholesale: an overlay that declares
//! `app.windows` (dev, e2e, spike) drops the base window's keys, so each of them is checked as well as the base file.

use serde_json::Value;

/// Labels of the windows that host the editor. Add a label when a new window gets an editor.
const EDITOR_WINDOWS: &[&str] = &["main"];

/// Labels of the windows declared in `tauri.conf.json` that never host an editor (they keep the native drop handler).
/// A new window must be listed here or in `EDITOR_WINDOWS`, so the choice is made on purpose.
const NON_EDITOR_WINDOWS: &[&str] = &["settings"];

const CONFIGS: &[(&str, &str)] = &[
    ("tauri.conf.json", include_str!("../tauri.conf.json")),
    (
        "tauri.dev.conf.json",
        include_str!("../tauri.dev.conf.json"),
    ),
    (
        "tauri.e2e.conf.json",
        include_str!("../tauri.e2e.conf.json"),
    ),
    (
        "tauri.spike.conf.json",
        include_str!("../tauri.spike.conf.json"),
    ),
];

fn windows(config: &Value) -> &[Value] {
    config
        .pointer("/app/windows")
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

#[test]
fn editor_windows_disable_the_native_drag_drop_handler() {
    for (name, text) in CONFIGS {
        let config: Value = serde_json::from_str(text).unwrap_or_else(|e| panic!("{name}: {e}"));
        let windows = windows(&config);
        if *name == "tauri.conf.json" {
            for label in EDITOR_WINDOWS {
                assert!(
                    windows.iter().any(|w| w["label"] == *label),
                    "{name}: no window `{label}`"
                );
            }
            for window in windows {
                let label = window["label"].as_str().unwrap_or_default();
                assert!(
                    EDITOR_WINDOWS.contains(&label) || NON_EDITOR_WINDOWS.contains(&label),
                    "{name}: window `{label}` is in neither EDITOR_WINDOWS nor NON_EDITOR_WINDOWS"
                );
            }
        }
        for window in windows {
            let label = window["label"].as_str().unwrap_or_default();
            if EDITOR_WINDOWS.contains(&label) {
                assert_eq!(
                    window["dragDropEnabled"],
                    Value::Bool(false),
                    "{name}: window `{label}` hosts the editor and needs `dragDropEnabled: false` (ADR-006)"
                );
                // Closing `main` hides it (#47): a suspended webview could not save its editors on quit.
                assert_eq!(
                    window["backgroundThrottling"], "disabled",
                    "{name}: window `{label}` hosts the editor and needs `backgroundThrottling: disabled`"
                );
            }
        }
    }
}

/// Tauri itself builds a window declared without `create: false`, and it would have no navigation guard
/// (`guarded_window`, see `window_guard.rs`).
#[test]
fn tauri_never_builds_a_window_itself() {
    for (name, text) in CONFIGS {
        let config: Value = serde_json::from_str(text).unwrap_or_else(|e| panic!("{name}: {e}"));
        for window in windows(&config) {
            assert_eq!(
                window["create"],
                Value::Bool(false),
                "{name}: window {} needs `create: false`",
                window["label"]
            );
        }
    }
}
