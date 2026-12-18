# Spec: rich-text model in `harvey-core` (#49)

Issue: GuillaumeOj/harvey#49 (epic #7). Spec refs: FR-40, FR-41, FR-42, FR-43, FR-44, §7.1, §6.10, NFR-02, §4.2.
Inputs: ADR-006 (`docs/adr/006-blocknote-wkwebview.md`) and its evidence `docs/adr/evidence/006-blocknote/json-sample.{json,md}`,
the spike serialiser `ui/spike/editor/serialise.ts`, the `harvey-core` skeleton of #34 (`CoreError`, `privacy`).

## Goal

One pure module, `harvey_core::richtext`, that every entity with a free-text field uses to turn untrusted input
(BlockNote JSON from the UI or MCP, Markdown from MCP) into a validated, canonical `RichText` (typed document + plain
text derived in Rust), to export it back to Markdown, and to reason about append-only changes (#52, #113). No Tauri,
no DB, no I/O.

## Decisions (settled here)

1. **Module path** stays `crates/harvey-core/src/richtext/` (the module #34 already created and documented), not
   `rich_text/`. Error keys still use the `rich_text.` prefix from the issue.
2. **Stored shape = BlockNote 0.57.0's own JSON**: the bare block array that `editor.document` produces and
   `initialContent` accepts, no wrapper. The canonical form writes every prop in full (the editor does too; stripping
   saves 22 % but makes the stored form differ from what the editor reads back). Key order is the Rust struct field
   order, chosen to match BlockNote's (`id, type, props, content, children`; props in schema order; inline
   `type, text, styles` / `type, href, content` / `type, props`).
3. **BlockNote upgrades (ADR-006 open question 3)**: the validator is strict (unknown props are errors), so a
   BlockNote upgrade that changes the shape fails the fixture tests. The upgrade PR then bumps
   `richtext::BLOCKNOTE_VERSION` and ships a DB migration that rewrites stored `_json` columns through Rust. No
   per-document version field.
4. **Block ids** are opaque strings (1–64 chars, `[A-Za-z0-9_-]`), unique within a document. A missing id (Markdown,
   MCP) is assigned at normalisation (UUIDv7 text from `Id::new()`); a duplicate id is reassigned on the later block.
   Ids are identity, never content: document equality used by `is_append_of` **ignores ids**.
5. **Props**: missing props are filled with their defaults (so MCP may send minimal JSON); unknown props or wrong
   types are refused (`rich_text.invalid_props`). `null` reads as unset for the optional `numberedListItem.start`
   and the style colours (the generated TypeScript types them `| null`). Colours are limited to BlockNote's palette: `default`, `gray`,
   `brown`, `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`. `textAlignment`: `left`, `center`, `right`,
   `justify`. Callout `variant`: `info`, `warning`, `success`, `error`. `codeBlock.language`: `[a-z0-9+#._-]{1,32}`,
   default `text`.
6. **Link allowlist** lives once in a new shared module `harvey_core::links`: `ALLOWED_LINK_SCHEMES = ["https",
   "mailto", "tel", "harvey"]` and `is_allowed_href(&str) -> bool` (#48 reuses both; its `HarveyUrl` grammar is #48's,
   not checked here). Rules: href ≤ 2048 bytes; no ASCII control char or whitespace anywhere; an RFC 3986 scheme
   followed by `:`, compared case-insensitively; `https` must be followed by `//` and a non-empty host. Relative links
   are refused. A refused link is **unwrapped** (its text kept), never an error.
7. **No document content leaves the module** in errors, logs or panics: `RichTextError` holds a key only; serde
   errors (which quote input) are never surfaced. `Debug` of `RichText`/`Document` prints counts and sizes only.
8. **Markdown parser**: `pulldown-cmark`, exact pin, `default-features = false` (no binary/HTML feature), options
   tables + task lists + strikethrough + GFM blockquote kinds. The writer is hand-written.
9. **TS mirror**: the model derives `specta::Type`; a `harvey-core` test writes `ui/src/lib/richtext/document.ts`
   (types + `ALLOWED_LINK_SCHEMES` + limits as constants) and fails when the committed file is stale, like
   `ui/src/bindings.ts`. When entity commands later take a `Document`, tauri-specta picks the same types up. A JSON
   Schema for MCP tool inputs is #113's (it can derive `schemars` then).
10. **50-page fixture**: produced now at the paths #53 names (`ui/tests/fixtures/long-note-50p.json` and its
    deterministic generator), from the spike's seeded generator run through a headless BlockNote 0.57 editor, so the
    Rust tests validate real editor output. #53 reuses it and adds its own perf checks.
11. **Empty documents**: `RichText::empty()` has zero blocks. `is_empty()` is true when every block is an empty
    paragraph without children (BlockNote's blank editor). The storage helper writes `NULL`/`NULL` for an empty
    document and reads `NULL` back as `empty()`.
12. **Append semantics (FR-43, #52)**: `append` drops `self`'s trailing empty paragraphs, then appends `other`'s
    blocks (ids reassigned on collision). It is fallible: `Err(rich_text.too_large)` when the result would exceed
    `MAX_BLOCKS` or its canonical JSON `MAX_JSON_BYTES`, and `self` is then unchanged (#644). `is_append_of(base, candidate)` compares with ids ignored and `base`'s
    trailing empty paragraphs dropped, and returns `Some(appended)` (possibly empty when equal) or `None`.

## Scope

### Model (`richtext::model`)

`Document(Vec<Block>)`; `Block { id, kind }` with one variant per block type, each with its own props struct
(per-type, as ADR-006 requires) and `children: Vec<Block>`:

| `type` | props | content |
| --- | --- | --- |
| `paragraph` | backgroundColor, textColor, textAlignment | inline |
| `heading` | backgroundColor, textColor, textAlignment, level (1–3), isToggleable | inline |
| `bulletListItem` | backgroundColor, textColor, textAlignment | inline |
| `numberedListItem` | backgroundColor, textColor, textAlignment, start (optional, ≥ 1) | inline |
| `checkListItem` | backgroundColor, textColor, textAlignment, checked | inline |
| `toggleListItem` | backgroundColor, textColor, textAlignment | inline |
| `quote` | backgroundColor, textColor | inline |
| `callout` | variant | inline |
| `codeBlock` | language | inline (text only, no styles, `\n` kept) |
| `table` | textColor | `tableContent { columnWidths: (number\|null)[], headerRows?: number, headerCols?: number, rows: [{ cells: [tableCell { props: colspan, rowspan, backgroundColor, textColor, textAlignment; content: inline }] }] }` |
| `divider` | none (`{}`) | absent |

`children` is always serialised (`[]` when empty). Nesting is allowed on every block type BlockNote allows it on
(the editor nests any block under list items, toggles and paragraphs); the depth limit applies.

Inline: `text { text, styles }` (`styles`: `bold`, `italic`, `underline`, `strike`, `code` as `true` only;
`textColor`, `backgroundColor` palette names, never `default`); `link { href, content: text[] }`;
`mention { props: { entity: person|company|matter, id: uuid, label } }`; `date { props: { date: YYYY-MM-DD } }`.
No image, video, audio, file or page-break block.

### Parsing, validation, normalisation

`RichText::from_json(raw: &str) -> Result<RichText, RichTextError>`, in this order: size check on the raw bytes, then
parse to `serde_json::Value` with a depth guard, then a hand-written walk that reports the right key (unknown `type`
vs bad props), then the typed model, then normalisation, then plain text. Never panics on any input.

| Limit / rule | Value | Key |
| --- | --- | --- |
| Raw size | ≤ 8 MiB (`MAX_JSON_BYTES`) | `rich_text.too_large` |
| Canonical size (`to_json` of the normalised document: ids, default props and `styles` added) | ≤ 8 MiB (`MAX_JSON_BYTES`), so `to_json` always reads back | `rich_text.too_large` |
| Stored column (`from_column`, raw and canonical) | ≤ 16 MiB (`MAX_STORED_JSON_BYTES = 2 * MAX_JSON_BYTES`): headroom so a note stored under the input limit stays readable when a later release grows its canonical form | `rich_text.too_large` |
| Not JSON / not an array / wrong shape | — | `rich_text.invalid_json` |
| Block nesting depth | ≤ 16 levels of `children` (`MAX_DEPTH`) | `rich_text.too_deep` |
| Block count | ≤ 100 000 | `rich_text.too_large` |
| Table | ≤ 64 columns, ≤ 2 000 rows, ≤ 20 000 cells; rows of equal width after colspan | `rich_text.table_too_large` / `rich_text.invalid_table` |
| Unknown block type (incl. image, video, audio, file) | — | `rich_text.unsupported_block` |
| Unknown inline type | — | `rich_text.unsupported_inline` |
| Unknown prop, wrong prop type, bad colour/alignment/variant/language | — | `rich_text.invalid_props` |
| Heading level outside 1–3 | — | `rich_text.invalid_heading_level` |
| Mention: bad entity or non-UUID id, empty label or label > 200 chars | — | `rich_text.invalid_mention` |
| Date not a real `YYYY-MM-DD` | — | `rich_text.invalid_date` |
| Bad block id (chars, length) | — | `rich_text.invalid_block_id` |
| Link with a refused href | unwrapped to its text | (no error) |

Normalisation (idempotent): fill default props; assign or reassign ids (decision 4); `\r\n`/`\r` → `\n`; strip C0
controls other than `\n` and `\t` and strip U+0000; drop `false` style flags and `default` colours from `styles`; drop
empty text runs; merge adjacent text runs with equal styles (also inside links); drop links whose content becomes
empty; unwrap refused links.

`RichText::to_json(&self) -> String`: canonical JSON (decision 2). `from_json(to_json(x)) == x` and
`to_json` of that is byte-identical (stable for content hashes, §6.6).

### Plain text (`richtext::text`, derived on every construction)

Mirrors `ui/spike/editor/serialise.ts` (ADR-006):

- One line per block; children indented two spaces per level; a `\n` inside a block continues on the next line
  under its text (hanging indent for list markers).
- Prefixes: `- ` bullet, `N. ` numbered (counted over consecutive siblings, from `start` when set), `[ ] ` / `[x] `
  check. Toggles, headings, quotes, callouts and paragraphs: their text. Divider: `---`.
- Table: one line per row, cells tab-separated; `\n` or `\t` inside a cell becomes a space. Cells are laid out on the
  span grid: each cell stays in its column and a position covered by a colspan or rowspan is an empty cell (row 1
  `[A rowspan=2, B]`, row 2 `[C]` → `A\tB` / `\tC`).
- Mention: `@{label}`. Date: `jj/mm/aaaa`. Link: its text.
- Code: verbatim (each line gets its block's indent; no whitespace changes inside).
- Whitespace (outside code): non-breaking spaces become spaces; runs of spaces/tabs collapse to one; trailing spaces
  trimmed per line; runs of blank lines collapse to one; leading and trailing blank lines removed.
- Empty document → `""`.

### Markdown (`richtext::markdown`)

`RichText::from_markdown(md: &str) -> Result<RichText, RichTextError>` (same size limit, same normalisation, ids
assigned):

- headings (`#`–`###`; `####`+ → level 3), paragraphs, hard/soft breaks (`\n` / space), bullet, ordered (with start)
  and task lists with nesting, block quotes (each paragraph → one `quote` block; nested structure flattened to text),
  GFM alerts `> [!NOTE|TIP|WARNING|CAUTION|IMPORTANT]` → `callout` (info, success, warning, error, info), fenced and
  indented code (language from the info string, sanitised, else `text`), GFM tables (header row = first row),
  thematic break → `divider`, emphasis, strong, strikethrough, inline code, links (allowlisted, others → text);
  `[@label](harvey://{person|company|matter}/{uuid})` → `mention`.
- Raw HTML (block and inline) **dropped**; images **dropped**, alt text kept as text; footnotes, definition lists,
  math: their text only.
- Several paragraphs in one list item: the first is the item's content, the rest become paragraph children.

`RichText::to_markdown(&self) -> String`: CommonMark + GFM, escaping text so it re-parses as text. Callout →
`> [!NOTE]` / `> [!TIP]` / `> [!WARNING]` / `> [!CAUTION]` blockquote; toggle → bullet item (children nested);
mention → `[@label](harvey://{entity}/{id})`; date → `jj/mm/aaaa`; underline, colours and alignment are dropped;
table → GFM table (first row as header); code → fenced block with a fence longer than any backtick run inside.

**Round-trip subset** (`to_markdown` → `from_markdown` keeps block types, nesting, text and marks): everything except
toggle (→ bullet), date (→ text), underline, colours, alignment, `isToggleable`, column widths, `headerRows` / `headerCols` and cell spans (each
cell keeps its column, spanned positions are empty). The property test runs on generated documents restricted to
that subset.

Accepted losses outside it (listed in the `richtext::markdown` module doc): children of a non-list block follow it
at its level; an empty list item's non-list child moves to the top level; an empty paragraph is not written, so two
numbered lists separated only by it become one. A bold, italic or strike mark that CommonMark cannot read as a
delimiter where it stands (next to punctuation, `x*(y)*`) is dropped and its text kept: a round trip never shows a
literal `*` or `~` (#644).

### Operations

`RichText::empty()`, `is_empty()`, `append(&mut self, other: &RichText) -> Result<(), RichTextError>`,
`RichText::is_append_of(base, candidate)
-> Option<Vec<Block>>` (decision 12), `blocks()`, `text()`. `text` is always recomputed by `harvey-core`; nothing
accepts a client plain text.

### Storage convention (§7.1)

`RichText::to_columns(&self) -> RichTextColumns { json: Option<String>, text: Option<String> }` (both `None` when
empty) and `RichText::from_column(json: Option<&str>) -> Result<RichText, RichTextError>` (`None` → empty; stored
JSON is re-validated, which also re-derives the text, with `MAX_STORED_JSON_BYTES` as its size limit). Columns are named `<field>_json` and `<field>_text`; documented
in `docs/database.md`.

### Errors

`RichTextError { key: &'static str }` (keys above), `Copy`, `Display` = key. `RichTextError::for_field(self, field:
&'static str) -> CoreError::Validation { field, key }`.

### TS mirror and fixture

See `api-contract.md`.

## Out of scope

Editor UI (#50), mention picker and label refresh (#51), autosave and `update_if_unmodified` (#52), focus mode and
latency E2E (#53), FTS (#81), MCP tools and their JSON Schema (#113), `HarveyUrl` grammar and the opener (#48). No
`ui`/`ux` design work: the team's designers have no task in this feature.

## Tests and acceptance

- Table-driven tests per block and inline type (valid, each invalid prop, each limit); golden files under
  `crates/harvey-core/tests/fixtures/richtext/` for plain text and Markdown output of the ADR json-sample and of a
  Markdown sample.
- ADR `json-sample.json` and the 50-page fixture validate; their canonical JSON is idempotent.
- proptest: validator never panics on arbitrary JSON values and arbitrary strings; `from_json(to_json(doc))`
  idempotent; `from_markdown(to_markdown(doc))` preserves structure on the subset; no output (JSON, text, Markdown)
  ever contains a link with a refused scheme.
- Malicious inputs: `javascript:`, `JaVaScRiPt:`, ` javascript:`, `java\tscript:`, `data:`, `file:`, `http:`,
  relative links; 10 000-deep nesting (no stack overflow); 9 MiB strings; HTML and `<img>` in Markdown;
  `<script>` in text (kept as text, it is only text).
- No content in errors: a test feeds documents containing a marker string and checks every error's `Display`/`Debug`
  and the `Debug` of `RichText`/`Document` never contain it.
- Performance: validate + derive text of the 50-page fixture < 50 ms in release (asserted under
  `cfg(not(debug_assertions))`; a loose bound in debug so CI coverage runs stay green); the release command is in the
  test's doc comment.
- `harvey-core` coverage ≥ 90 %; `lint-rust`, `test-rust`, `lint-ui`, `test-ui` green; `cargo deny` accepts the new
  dependency (licence MIT).

## Plan (tasks after approval)

1. **front-fixture** (front, no dependency): deterministic 50-page fixture generator +
   `ui/tests/fixtures/long-note-50p.json` (real BlockNote 0.57 output, fictional data, mentions and dates included,
   deterministic ids).
2. **back-richtext** (back, opus, no dependency): the whole `richtext` module, `harvey_core::links`, Markdown,
   operations, storage helper, errors, redacting `Debug`, specta derive, the `document.ts` export + freshness test,
   tests and benchmark, `docs/database.md` note. It starts on the ADR sample and syncs the integration branch for the
   fixture once task 1 is merged.
3. **front-types** (front, depends on 2): type-level test that the spike schema's document type and the fixture are
   assignable to the generated `Document` type, so the editor and the Rust model cannot drift silently.
