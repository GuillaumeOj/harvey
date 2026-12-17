//! The TypeScript mirror of the rich-text model: `ui/src/lib/richtext/document.ts`.
//!
//! Regenerate: `UPDATE_RICHTEXT_TYPES=1 cargo test -p harvey-core export_richtext_types`. Without the variable the
//! test fails when the committed file is stale.

use std::path::Path;

use harvey_core::links::ALLOWED_LINK_SCHEMES;
use harvey_core::richtext::{BLOCKNOTE_VERSION, Document, MAX_DEPTH, MAX_JSON_BYTES};

const HEADER: &str = "// Generated from harvey-core (richtext). Do not edit.\n// Regenerate: UPDATE_RICHTEXT_TYPES=1 cargo test -p harvey-core export_richtext_types";

fn render() -> String {
    let types = specta::Types::default().register::<Document>();
    let schemes = ALLOWED_LINK_SCHEMES
        .iter()
        .map(|s| format!("\"{s}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let constants = format!(
        "export const ALLOWED_LINK_SCHEMES = [{schemes}] as const;\nexport const BLOCKNOTE_VERSION = \"{BLOCKNOTE_VERSION}\";\nexport const MAX_JSON_BYTES = {MAX_JSON_BYTES};\nexport const MAX_DEPTH = {MAX_DEPTH};\n"
    );
    specta_typescript::Typescript::default()
        .header(HEADER)
        .with_raw(constants)
        .export(&types, specta_serde::Format)
        .expect("export the richtext types")
}

#[test]
fn export_richtext_types() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/src/lib/richtext/document.ts");
    let ts = render();
    if std::env::var_os("UPDATE_RICHTEXT_TYPES").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &ts).expect("write document.ts");
        return;
    }
    let committed = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        committed == ts,
        "ui/src/lib/richtext/document.ts is stale: run UPDATE_RICHTEXT_TYPES=1 cargo test -p harvey-core export_richtext_types"
    );
}
