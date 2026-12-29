//! Webview lock guard (§6.10, #48): every window goes through `guarded_window`, which denies external navigation and
//! `window.open`. `window_config.rs` checks that Tauri never builds a window itself.

use std::fs;
use std::path::{Path, PathBuf};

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

/// Where `source` makes a window or webview builder: `WebviewWindowBuilder::new`, `Window::builder`, and the like.
fn window_builders(source: &str) -> Vec<usize> {
    let mut found: Vec<usize> = ["Builder::", "::builder("]
        .iter()
        .flat_map(|needle| source.match_indices(needle))
        .map(|(at, _)| at)
        .filter(|&at| {
            let name = source[..at]
                .rsplit(|c: char| !c.is_alphanumeric())
                .next()
                .unwrap_or_default();
            name.ends_with("Window") || name.ends_with("Webview")
        })
        .collect();
    found.sort_unstable();
    found
}

#[test]
fn every_way_to_build_a_window_is_seen() {
    for source in [
        "WebviewWindowBuilder::new(app, label, url)",
        "WebviewWindowBuilder::from_config(app, config)",
        "WindowBuilder::new(app, label)",
        "WebviewBuilder::new(label, url)",
        "tauri::WebviewWindow::builder(app, label, url)",
        "Window::builder(app, label)",
        "Webview::builder(label, url)",
    ] {
        assert_eq!(window_builders(source).len(), 1, "{source}");
    }
    for source in [
        "tauri::Builder::default()",
        "SubmenuBuilder::new(app, title)",
        "specta::Builder::<R>::new()",
    ] {
        assert!(window_builders(source).is_empty(), "{source}");
    }
}

#[test]
fn only_guarded_window_makes_a_window_builder() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut calls = Vec::new();
    for path in files(&root.join("src"), "rs") {
        let source = fs::read_to_string(&path).expect("read source");
        for at in window_builders(&source) {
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
    assert_eq!(
        calls,
        [("src/lib.rs".to_owned(), "guarded_window".to_owned())]
    );
}
