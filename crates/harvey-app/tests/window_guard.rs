//! Webview lock guard (§6.10, #48): every window goes through `guarded_window`, which denies external navigation and
//! `window.open`. Tauri itself builds a window declared without `create: false`, and it would have no guard.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

fn files(dir: &Path, extension: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for entry in fs::read_dir(dir).expect("read dir") {
        let path = entry.expect("dir entry").path();
        if path.is_dir() {
            found.extend(files(&path, extension));
        } else if path.extension().is_some_and(|e| e == extension) {
            found.push(path);
        }
    }
    found
}

#[test]
fn only_guarded_window_makes_a_window_builder() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut calls = Vec::new();
    for path in files(&root.join("src"), "rs") {
        let source = fs::read_to_string(&path).expect("read source");
        // Covers `WebviewWindowBuilder::`, `WindowBuilder::` and `WebviewBuilder::`, whatever the constructor.
        for (at, _) in source.match_indices("Builder::") {
            let name = source[..at]
                .rsplit(|c: char| !c.is_alphanumeric())
                .next()
                .unwrap_or_default();
            if name.ends_with("Window") || name.ends_with("Webview") {
                let function = source[..at]
                    .rmatch_indices("fn ")
                    .next()
                    .map(|(start, _)| source[start + 3..].split(['<', '(']).next().unwrap());
                calls.push((
                    path.strip_prefix(root).unwrap().display().to_string(),
                    function.unwrap_or_default().to_owned(),
                ));
            }
        }
    }
    assert_eq!(
        calls,
        [("src/lib.rs".to_owned(), "guarded_window".to_owned())]
    );
}

#[test]
fn tauri_never_builds_a_window_itself() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut windows = 0;
    for entry in fs::read_dir(root).expect("read crate dir") {
        let path = entry.expect("dir entry").path();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        if !(name.starts_with("tauri.") && name.ends_with(".json")) {
            continue;
        }
        let text = fs::read_to_string(&path).expect("read config");
        let config: Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{name}: {e}"));
        for window in config
            .pointer("/app/windows")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            windows += 1;
            assert_eq!(
                window["create"],
                Value::Bool(false),
                "{name}: window {} needs `create: false`",
                window["label"]
            );
        }
    }
    assert!(windows > 0, "no window found");
}
