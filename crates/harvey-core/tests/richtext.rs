//! Integration tests of `harvey_core::richtext` against real BlockNote output and the spec's rules.

use std::path::{Path, PathBuf};

use harvey_core::richtext::{Block, Document, RichText};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read(rel: &str) -> String {
    std::fs::read_to_string(root().join(rel)).unwrap_or_else(|e| panic!("read {rel}: {e}"))
}

#[test]
fn adr_sample_validates_and_is_byte_identical() {
    let raw = read("docs/adr/evidence/006-blocknote/json-sample.json");
    let doc = RichText::from_json(&raw).expect("sample validates");
    // The sample is `JSON.stringify(document, null, 2)`: serde's pretty printer writes the same bytes.
    let pretty = serde_json::to_string_pretty(doc.document()).unwrap();
    assert_eq!(pretty, raw.trim_end());
    let again = RichText::from_json(&doc.to_json()).unwrap();
    assert_eq!(again, doc);
    assert_eq!(again.to_json(), doc.to_json());
}

#[test]
fn fixture_validates_and_is_byte_identical() {
    let raw = read("ui/tests/fixtures/long-note-50p.json");
    let doc = RichText::from_json(&raw).expect("fixture validates");
    assert_eq!(doc.to_json(), raw.trim_end());
    let again = RichText::from_json(&doc.to_json()).unwrap();
    assert_eq!(again, doc);
}

/// Compares `actual` with the golden file `tests/fixtures/richtext/{name}`; `UPDATE_GOLDEN=1` rewrites it.
fn golden(name: &str, actual: &str) {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/richtext")
        .join(name);
    if std::env::var_os("UPDATE_GOLDEN").is_some() {
        std::fs::write(&path, actual).unwrap();
        return;
    }
    let expected = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("read {name}: {e} (UPDATE_GOLDEN=1 to create it)"));
    assert_eq!(
        actual, expected,
        "{name} differs (UPDATE_GOLDEN=1 to update)"
    );
}

#[test]
fn golden_outputs_of_the_adr_sample() {
    let doc =
        RichText::from_json(&read("docs/adr/evidence/006-blocknote/json-sample.json")).unwrap();
    golden("json-sample.txt", doc.text());
    golden("json-sample.md", &doc.to_markdown());
}

#[test]
fn golden_outputs_of_the_markdown_sample() {
    let md = read("crates/harvey-core/tests/fixtures/richtext/markdown-sample.md");
    let doc = RichText::from_markdown(&md).unwrap();
    golden("markdown-sample.txt", doc.text());
    golden("markdown-sample.out.md", &doc.to_markdown());
    // Ids are fresh UUIDs: the golden JSON has them blanked.
    let mut blocks = doc.blocks().to_vec();
    blank_ids(&mut blocks);
    golden(
        "markdown-sample.json",
        &(serde_json::to_string_pretty(&Document(blocks)).unwrap() + "\n"),
    );
}

fn blank_ids(blocks: &mut [Block]) {
    for block in blocks {
        block.id.clear();
        blank_ids(&mut block.children);
    }
}

/// Validate + derive text of the 50-page fixture (about 0.8 MB, 2 275 blocks) in under 50 ms in release.
///
/// Release run: `cargo test -p harvey-core --release --features dev-ids --test richtext fixture_validates_within_budget -- --nocapture`.
/// Debug builds (and the coverage run) only check a loose bound.
#[test]
fn fixture_validates_within_budget() {
    let raw = read("ui/tests/fixtures/long-note-50p.json");
    let _ = RichText::from_json(&raw).unwrap();
    let runs = 5;
    let mut best = std::time::Duration::MAX;
    for _ in 0..runs {
        let start = std::time::Instant::now();
        let doc = RichText::from_json(&raw).unwrap();
        assert!(!doc.text().is_empty());
        best = best.min(start.elapsed());
    }
    println!(
        "50-page fixture ({} bytes): best of {runs} {best:?}",
        raw.len()
    );
    let budget = if cfg!(debug_assertions) {
        std::time::Duration::from_secs(5)
    } else {
        std::time::Duration::from_millis(50)
    };
    assert!(best < budget, "{best:?} over {budget:?}");
}

#[test]
fn malicious_markdown_is_neutralised() {
    let md = "<img src=x onerror=alert(1)>\n\nTexte <img src=\"x\" onerror=\"alert(1)\"> et <script>alert(1)</script> fin\n\n\
              <iframe src=\"https://a.test\"></iframe>\n\n[a](javascript:alert(1)) [b](JaVaScRiPt:alert(1)) [c](data:text/html,x) \
              [d](file:///etc/passwd) [e](http://a.test) [f](/relatif) ![g](javascript:alert(1))\n";
    let doc = RichText::from_markdown(md).unwrap();
    let json = doc.to_json();
    for bad in [
        "<img",
        "onerror",
        "<script",
        "<iframe",
        "javascript",
        "JaVaScRiPt",
        "data:",
        "file:",
        "http:",
        "/relatif",
    ] {
        assert!(!json.contains(bad), "{bad} in {json}");
        assert!(!doc.to_markdown().contains(bad), "{bad} in markdown");
    }
    assert_eq!(doc.text(), "Texte et alert(1) fin\na b c d e f g");
}
