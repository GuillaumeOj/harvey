# API contract: rich-text model (#49)

What `back` exposes and what `front` produces, so both sides can work in parallel. Behaviour is in `spec.md`.

## 1. Rust API (`harvey-core`)

```rust
// harvey_core::links  — shared with #48
pub const ALLOWED_LINK_SCHEMES: [&str; 4] = ["https", "mailto", "tel", "harvey"];
pub fn is_allowed_href(href: &str) -> bool;

// harvey_core::richtext
pub const BLOCKNOTE_VERSION: &str = "0.57.0";
pub const MAX_JSON_BYTES: usize = 8 * 1024 * 1024;       // raw input and canonical JSON
pub const MAX_STORED_JSON_BYTES: usize = 2 * MAX_JSON_BYTES; // from_column only (#644)
pub const MAX_DEPTH: usize = 16;
pub const MAX_BLOCKS: usize = 100_000;
pub const MAX_TABLE_COLUMNS: usize = 64;
pub const MAX_TABLE_ROWS: usize = 2_000;
pub const MAX_TABLE_CELLS: usize = 20_000;

#[derive(Clone, PartialEq)]            // Debug is hand-written: counts and sizes only
pub struct RichText { /* document: Document, text: String */ }

impl RichText {
    pub fn empty() -> Self;
    pub fn from_json(raw: &str) -> Result<Self, RichTextError>;
    pub fn from_markdown(md: &str) -> Result<Self, RichTextError>;
    pub fn from_column(json: Option<&str>) -> Result<Self, RichTextError>;
    pub fn to_json(&self) -> String;            // canonical, byte-stable
    pub fn to_markdown(&self) -> String;
    pub fn to_columns(&self) -> RichTextColumns; // None/None when empty
    pub fn text(&self) -> &str;
    pub fn document(&self) -> &Document;
    pub fn blocks(&self) -> &[Block];
    pub fn is_empty(&self) -> bool;
    pub fn append(&mut self, other: &RichText) -> Result<(), RichTextError>; // too_large: self unchanged (#644)
    pub fn is_append_of(base: &RichText, candidate: &RichText) -> Option<Vec<Block>>;
}

pub struct RichTextColumns { pub json: Option<String>, pub text: Option<String> }

#[derive(Clone, Copy, PartialEq, Eq, Debug, thiserror::Error)]
#[error("{key}")]
pub struct RichTextError { key: &'static str }
impl RichTextError {
    pub fn key(self) -> &'static str;
    pub fn for_field(self, field: &'static str) -> CoreError; // CoreError::Validation { field, key }
}
```

`Document`, `Block`, the per-type props structs, `InlineContent`, `Styles`, `Colour`, `TextAlignment`,
`CalloutVariant`, `MentionEntity`, `TableContent`, `TableRow`, `TableCell` are public, `serde` + `specta::Type`,
with hand-written `Debug` (no content). Exact Rust names are `back`'s call; the JSON shape below is fixed.

Error keys: `rich_text.invalid_json`, `rich_text.too_large`, `rich_text.too_deep`, `rich_text.unsupported_block`,
`rich_text.unsupported_inline`, `rich_text.invalid_props`, `rich_text.invalid_heading_level`,
`rich_text.invalid_mention`, `rich_text.invalid_date`, `rich_text.invalid_block_id`, `rich_text.table_too_large`,
`rich_text.invalid_table`.

## 2. JSON shape (canonical form, BlockNote 0.57.0)

Exactly the shape of `docs/adr/evidence/006-blocknote/json-sample.json`: an array of
`{ id, type, props, content?, children }`, props per block type in full, `content` an inline array, a
`tableContent` object (table) or absent (divider). Inline: `{ type: "text", text, styles }`,
`{ type: "link", href, content }`, `{ type: "mention", props: { entity, id, label } }`,
`{ type: "date", props: { date } }`. A table's `content` is `{ type: "tableContent", columnWidths, headerRows?, headerCols?, rows }`: `headerRows` /
`headerCols` are optional non-negative integers (at most the row / column count), written only when set, in that key
order, and `null` reads as unset (#645). The model must accept that sample unchanged and re-emit it byte for byte apart
from key order, which is the canonical order listed in `spec.md` decision 2 (expected identical to BlockNote's).

## 3. Generated TypeScript (`ui/src/lib/richtext/document.ts`)

- Written by `cargo test -p harvey-core export_richtext_types` (`UPDATE_RICHTEXT_TYPES=1` or the same pattern
  `ui/src/bindings.ts` uses); a test fails when the committed file differs. Header: `// Generated from
  harvey-core (richtext). Do not edit.` plus the regenerate command.
- Exports the types of §1 as TypeScript (`Document`, `Block`, `InlineContent`, …), and constants:
  `ALLOWED_LINK_SCHEMES` (`as const`), `BLOCKNOTE_VERSION`, `MAX_JSON_BYTES`, `MAX_DEPTH`.
- `Document` must accept what BlockNote's `editor.document` gives for the Harvey schema (literal unions for `type`,
  colours, variants; optional `start`; `columnWidths: (number | null)[]`). `front` checks this in §5.
- Formatted by biome (the generator output passes `lint-ui` as committed, or the file is listed in biome's ignore with
  a comment, like `bindings.ts`).

## 4. 50-page fixture (`front` → `back`)

- `ui/tests/fixtures/long-note-50p.json`: a BlockNote 0.57.0 `editor.document` (ids and default props as the editor
  writes them) of the spike generator's document (`ui/spike/fixtures/generate.ts`, seed 29, ~25 000 words, ~2 270
  blocks, tables, nested lists, check lists, quotes, callouts, code, mentions and dates). Fictional data only.
- Deterministic: running the generator twice gives the same bytes (block ids replaced by ids from the seeded random,
  in UUID v4 text form). Size ≈ 0.8 MB, far under `MAX_JSON_BYTES`.
- Generator: `ui/scripts/gen-long-note.ts` (the path #53 names), runnable with a bun/`package.json` script, plus a
  Vitest test that regenerates in memory and compares with the committed file (like `json-sample.test.ts`).
- Rust tests read it from `../../ui/tests/fixtures/long-note-50p.json` (relative to `CARGO_MANIFEST_DIR`).

## 5. Type-level drift check (`front`, after `back`)

A Vitest/`tsc` test that the spike editor's document type (`typeof editor.document` for `ui/spike/editor/schema.ts`)
is assignable to the generated `Document`, and that the TS `ALLOWED_LINK_SCHEMES` of the spike paste filter equals
the generated one. #50 will repeat the first check against the production schema.
