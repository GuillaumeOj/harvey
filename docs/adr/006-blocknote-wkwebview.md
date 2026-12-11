# ADR-006: BlockNote in Tauri's WKWebView

- Status: Accepted
- Date: 2026-12-11
- Spec refs: §6.2, §6.10, FR-40, FR-41, FR-42, FR-43, FR-44, NFR-04, NFR-05, §14 M0
- Related issues: #29; feeds #49, #50, #51, #52, #53; file drops #79, #80; app menu #40; ADR-001, ADR-005

## Context

Harvey uses one block editor for every free-text field (FR-40): BlockNote, in the shadcn variant, inside Tauri's
WKWebView. Five later issues build on it: #49 (the stored JSON shape), #50 (the editor component), #51 (mentions and
dates), #52 (autosave and conflicts) and #53 (the 50-page fixture and latency). The spec fixes the paste policy
(FR-41, §6.10) and the performance target (NFR-04: input latency < 50 ms on a 50-page note). Three things could not be
known without trying: whether the stack builds and runs with the pinned React 19.3 / Vite 8.4 / Tailwind 4.3 and the
production CSP; whether paste, IME and drag and drop behave inside WKWebView; and what Tauri does to the keyboard
and to drops before the page sees them.

Spike #29 built a dev-only screen (`ui/spike/`, outside `ui/src`, never in the production build) with the
prototypes the spec asks for, an in-app self-test and a runbook for the checks that need a human at a keyboard.

**Status of the evidence.** Everything a program can check was checked: 178 Vitest tests in 22 files pass (jsdom),
the spike and the production builds succeed, and `tauri.md` reads the pinned Tauri, wry and muda sources. The agent
sandbox has no window server, so the manual checks were run by the user on 2026-12-11 (macOS 26.0, MacBook Pro M3,
8 GB), over three runs of the in-app self-test and the runbook (see Manual session runs). Run 1's latency numbers were
discarded (a measurement artefact); runs 2 and 3 are valid. macOS 14 was not run.

## Decision

**GO: BlockNote 0.57.0 (shadcn variant), with `dragDropEnabled: false` on every window that has an editor.**

Why go:

- It installs and builds on the workspace as it is (no React, Vite or Tailwind downgrade), with exact pins.
- Everything the spec asks for is either built in or a small custom piece: callout (a custom block of 50 lines),
  `mention` and `date` (custom inline content), headings 1–3, no media block. No `@blocknote/xl-*` package is needed.
- The paste policy of spec §2.4 is implementable as one pure module, with tests (see Paste filter).
- The JSON is deterministic and complete enough for #49 to mirror (see JSON shape).
- Licences are clean: 88 packages added, 82 MIT, 4 MPL-2.0 (the four `@blocknote/*`), 2 ISC.

The three conditions that could have flipped the decision all hold (manual session, run 3):

1. **IME and dictation work in WKWebView, including during the 800 ms autosave** (runbook rows 4 to 8): Japanese
   (Romaji, Kana) and Pinyin IME, dead keys and accents, dictation, autocorrect, spell-check and the emoji picker all
   pass.
2. **Block drag works, with a stated cost.** With Tauri's native drop handler on (the default) block drag fails (run 2).
   With `dragDropEnabled: false` the block moves, text drag works, a Finder file drop is cancelled and counted, and a
   drag from Safari is fine (run 3). The cost is for Finder file drops: an editor window no longer gets Tauri's
   path-based `tauri://drag-drop` (see Drag and drop and Consequences, #79/#80, and the SPEC §6.10 change).
3. **p95 typing latency < 50 ms**: keystroke → paint p95 is 33 ms at the start, middle, end and in a table of the
   50-page fixture (processing p95 9 to 10 ms, worst sample 42 ms), and typing by hand feels fine. The window ran at 30 fps
   in all three runs, so 33 ms is one frame of that clock (see Performance and open question 4).

### Pinned versions

| Package | Version | Where |
| --- | --- | --- |
| `@blocknote/core`, `@blocknote/react`, `@blocknote/shadcn`, `@blocknote/code-block` | `0.57.0` | `ui` devDependencies, exact; #50 moves them to `dependencies` |
| `prosemirror-model` / `-state` / `-transform` / `-view` | `1.25.13` / `1.4.4` / `1.12.7` / `1.44.0` | direct, exact, same copies BlockNote resolves (the spike's guards import them) |
| React / Vite / Tailwind / TypeScript | 19.3 / 8.4 / 4.3 / 5.9 | workspace, unchanged |
| Tauri / wry / muda | 2.12.7 / 0.57.4 / 0.20.0 | read in `tauri.md` |

UI variant: **shadcn** (`@blocknote/shadcn`), themed from the Harvey tokens. A Vitest test (`xl-guard.test.ts`) fails
if any `@blocknote/xl-` name appears in `ui/package.json` or `bun.lock`.

## Results

Source: **A** = self-test (in the app), **V** = Vitest (jsdom), **M** = manual runbook, **S** = Tauri source reading,
**B** = build. macOS versions: the issue asks for 14 and 26. Everything ran on macOS 26.0 (MacBook Pro M3, 8 GB; power source,
Low Power Mode and display rate not noted). macOS 14 was not run: its column reads "n/a" or stays open (open question 2).
The drafting machine is macOS 27.0.1 (build 26A434), where no window can be shown.

| Check | Source | Result | macOS 14 | macOS 26 |
| --- | --- | --- | --- | --- |
| Builds on React 19.3 / Vite 8.4 / Tailwind 4.3 / Safari 17 target | B | Pass | n/a | n/a |
| Production build contains no spike, BlockNote or ProseMirror code | V (`check-no-spike`) | Pass | n/a | n/a |
| No `@blocknote/xl-*`; exact pins; licences | V, B | Pass | n/a | n/a |
| Paste filter: remote, `data:`, `blob:`, `file:` images dropped, alt text kept | V | Pass | n/a | n/a |
| Paste filter: `javascript:`, `file:`, `http:`, relative links lose the link, keep the text; `https`, `mailto`, `tel`, `harvey` kept | V | Pass | n/a | n/a |
| Paste filter: script, style, iframe, object, embed, form, comments, event handlers removed | V | Pass | n/a | n/a |
| 11 paste fixtures (the spec's 10 sources, Word twice: legacy `mso` HTML and the WebKit shape, plus the hostile one) through the editor's paste path: no image block, no disallowed link, no colour, no run of empty paragraphs, structure kept | V (jsdom) | Pass | n/a | n/a |
| Same fixtures in the real WKWebView | A | Pass: run 3, 11 / 11 (run 2: 11 / 11; run 1: 10 / 10, before `word-mac-webkit` existed). The 12th fixture, `wordcraft`, was added after run 3 (Vitest and the self-test from now on) | n/a | Pass |
| Zero CSP violations with the production CSP | A | Pass (runs 1 to 3: 0 violations) | n/a | Pass |
| `mention` and `date` render, insert from `@`, serialise to JSON and text | V | Pass | n/a | n/a |
| 50-page fixture: size and render time | V (size), A (time) | 2 270 blocks, editor JSON 794 769 bytes (gzip 135 093), render 650 ms (run 3; 630 to 789 ms over the runs) | n/a | 650 ms |
| Programmatic latency, processing and paint p50 / p95 (200 insertions at start, middle, end, table), idle frame interval | A | Run 3: processing p95 9 to 10 ms, paint p95 **33 ms** at the four positions (p50 25 to 26 ms, max 34 to 42 ms), under 50 ms; frame interval 33 ms median (30 fps window) | n/a | Pass |
| Real paste from Pages, Safari, Chrome, Google Docs, Notes, TextEdit, plain text, Excel / Numbers | M | Pass | n/a | Pass |
| Real paste from WordCraft (a Word-like app; the user has no Microsoft Word) | M | **Workaround**: its clipboard HTML has no list markup at all, so lists arrive as paragraphs (nothing the filter can do); headings, text and spacing are kept. Pages keeps its lists | n/a | Workaround |
| Real paste from Microsoft Word for Mac | M | **Not tested** (open question 5) | n/a | not run |
| Dead keys, long-press accents, `Option` combinations | M | Pass | n/a | Pass |
| Japanese (Romaji, Kana) and Pinyin IME, also during autosave | M | Pass | n/a | Pass |
| Dictation, autocorrect, spell-check, emoji picker | M | Pass | n/a | Pass |
| Block drag, native handler on (`dragDropEnabled` default) | M | **Fail** (run 2): `dragstart` fires, the drop never moves the block | n/a | Fail |
| Block drag, native handler off (`dragDropEnabled: false`) | M | Pass (run 3): the block moves, « Bloc déplacé : oui » | n/a | Pass |
| Text drag in the editor, drag of text from Safari, native handler off | M | Pass (run 3) | n/a | Pass |
| Finder file drop inserts nothing | V (guard logic), M | Pass (run 3): the drop is cancelled and counted, the window does not navigate; the panel recorded the types `Files` only | n/a | Pass |
| `⌘Z` / `⇧⌘Z` with Tauri's default Edit menu | M | Pass (run 3). **The prediction was wrong** (see Keyboard) | n/a | Pass |
| `⌘B` `⌘I` `⌘U` `⌘K`, `/` menu, Markdown shortcuts | M | Pass | n/a | Pass |
| Real typing latency at start, middle, end, table | M | Pass (fine by hand; no number recorded) | n/a | Pass |

Self-test reports: `evidence/006-blocknote/self-test-report-macos26.0.json` (run 1, schema 1). Its latency rows are
invalid (`evidence/006-blocknote/self-test-runs.md`); the file is kept as produced. Runs 2 and 3 add
`self-test-report-macos26.0-run2.json` and `-run3.json` (schema 2, shape in `api-contract.md` §3).

## Manual session runs

### Run 1: 2026-12-11, macOS 26.0, `spike:app`

Self-test only (runbook § 1), then a first try at the manual pastes (§ 2). Machine, power source and display rate were
not noted.

- CSP: 0 violations. Paste fixtures: 10 / 10 pass. 50-page fixture: 2 270 blocks, render 630 ms. Autosave:
  serialise p95 4 ms, but over 1 run only (not a percentile).
- **Latency: discarded.** All four positions report p50 67 ms, p95 68 ms, max 68 to 73 ms, with 200 samples each.
  That is exactly 2 frames at 30 fps (or 4 at 60 Hz). Schema 1 waited for a double `requestAnimationFrame` and every
  sample started right after a frame (the previous sample's), so each one measured the frame clock, not the editor.
  It cannot tell a 30 fps throttle (Low Power Mode, thermal) from a real 33 ms frame with the 50-page document
  loaded. Fix (schema 2): each sample reports `processing` (start → editor work plus a forced layout) and `paint`
  (one animation frame, then a task: just after the paint); programmatic samples start after a random 0 to 16 ms
  wait; the report adds the idle frame interval on the empty and on the 50-page document (`display`), and the panel
  flags a median above 20 ms. The runbook now asks for the Mac on mains power, Low Power Mode off, and the display rate.
- **Manual pastes: blocked.** Pasting a real document (about 80 paragraphs, one image; about 73 KB of `text/html`)
  slowed the app and the clipboard could not be displayed. In jsdom the filter takes about 18 ms on that size (73 KB in,
  6 KB out) and the whole paste about 60 ms (79 blocks), so the editor is not the likely cause. The « Presse-papiers »
  panel put the full raw HTML, one huge line with a base64 image, in a `<textarea>`, and the 50-page document was
  still loaded. Fix: the panel shows each type with its size and a preview of at most 20 000 characters with every
  `data:` URI replaced by `data:… (N o)`; « Copier text/html » and « Copier text/plain » copy the full elided text for
  `pbpaste`; the last paste reports filter time, time to paint, raw and filtered HTML sizes and blocks added. The
  runbook now asks for « Document vide » before § 2 and short fictional documents only. The capture held personal
  data: nothing from it is in the repository.
- **Finding: real Word for Mac HTML is not `mso` HTML.** WKWebView receives Word's clipboard converted by WebKit from
  RTF / web archive: `<head><meta charset="UTF-8"></head>`, then `<p>` and `<span>` with full computed inline styles
  (`caret-color`, `color: rgb(255, 255, 255)` from dark mode, `font-*`, `-webkit-text-stroke-width`…), `<strong>`,
  `<u>`, `<span class="Apple-converted-space">`, tabs in spans, `<a id="_Hlk…"></a>` bookmark anchors, empty
  `<p> </p>` spacers and a leading `<p><img src="data:image/png;base64,…"></p>`. The old fixture is kept as
  `word-mso-legacy` (Word for Windows, older Word for Mac, Outlook); `word-mac-webkit` reproduces the new shape with
  fictional content. The document had no list: how WebKit renders Word's RTF lists is not known (not checked in the
  WebKit sources) and is a manual check of run 2 (runbook § 2, Word row).

### Run 2: 2026-12-11, macOS 26.0, `spike:app` (native drop handler on)

Report: `evidence/006-blocknote/self-test-report-macos26.0-run2.json` (schema 2). Machine, Low Power Mode and display
rate were still not noted.

- CSP: 0 violations. Paste fixtures: 11 / 11 pass (the two Word shapes included).
- 50-page fixture: 2 270 blocks, editor JSON 794 769 bytes (gzip 135 019), render 789 ms. Autosave: serialise p95 3 ms
  over 3 runs.
- **Latency passes.** Processing p95 is 9 to 10 ms at every position. Keystroke to paint p95 is **33 ms** at the start,
  middle, end and in a table (p50 24 to 26 ms), under the 50 ms target; the worst sample is 69 ms (table), 60 ms
  (middle). The frame interval is 33 ms (median) both idle on the empty document (p95 35 ms) and with the fixture
  loaded (p95 34 ms): WKWebView ran at 30 fps on that machine, so a paint comes at the next 33 ms frame at the
  earliest, and the 33 ms p95 matches that clock (the editor's own processing is 9 to 10 ms). Whether Low Power Mode or
  the display caused the 30 fps was not noted (open question 4).
- **Block drag fails with the native drop handler on:** `dragstart` fires and is counted, the drop never reaches the
  page and the block does not move. This confirms the expectation of `tauri.md` §3. The spike window now sets
  `dragDropEnabled: false`; run 3 tested the « off » arm (runbook § 4).
- **Lists from the Word-like source were not recreated:** the user pasted from WordCraft (see run 3), whose clipboard HTML
  carries no list markup.

### Run 3: 2026-12-11, macOS 26.0, MacBook Pro M3 (8 GB), `spike:app` (native drop handler off)

Report: `evidence/006-blocknote/self-test-report-macos26.0-run3.json` (schema 2). The machine is a MacBook Pro M3 with
8 GB. The display rate, the power source and Low Power Mode were not noted.

- CSP: 0 violations. Paste fixtures: 11 / 11 pass. 50-page fixture: editor JSON 794 769 bytes (gzip 135 093), render
  650 ms. Autosave: serialise p95 3 ms over 3 runs.
- **Latency.** Processing p95 is 9 to 10 ms and keystroke → paint p95 is **33 ms** at the start, middle, end and in a
  table (p50 25 to 26 ms; max 35, 42, 34 and 35 ms). The frame interval has a median of 33 ms both idle on the empty
  document (p95 34 ms) and with the fixture loaded (p95 35 ms): the window ran at **30 fps in all three runs**. An M3
  MacBook Pro display is 60 Hz or more, so this looks like a frame-rate cap or throttle in WebKit / WKWebView, not
  the editor. The cause is not established (open question 4). Real typing latency: fine.
- **Real pastes:** Pages, Safari, Chrome, Google Docs, Notes, TextEdit, plain text and Excel / Numbers: all fine.
  **WordCraft** (the user has no Microsoft Word): its lists are not recreated, because its clipboard HTML carries no
  list markup at all. Each list item is a plain `<p>`, with no glyph, no indent and no `mso-list`
  (`evidence/006-blocknote/wordcraft-capture.md`). The filter cannot rebuild what the payload does not say; Pages keeps
  its lists. A `wordcraft` fixture (same structure, fictional text, a 1×1 PNG for the elided images) now covers this in
  Vitest: headings kept, no image, list items as paragraphs. **Microsoft Word for Mac was not tested** (open question 5).
- **IME and text input:** Japanese (Romaji, Kana) and Pinyin, also during autosave, dead keys and accents, dictation,
  autocorrect, spell-check and the emoji picker: Pass.
- **Keyboard:** `⌘Z` / `⇧⌘Z` undo and redo correctly with Tauri's default Edit menu (this contradicts the prediction,
  see Keyboard). `⌘B` `⌘I` `⌘U` `⌘K`, the `/` menu and the Markdown shortcuts: Pass.
- **Drag and drop (handler off):** block drag moves the block (« Bloc déplacé : oui »); text drag in the editor works;
  the Finder file drop is cancelled and counted and the window does not navigate; the panel recorded the types
  **`Files` only** (no `text/uri-list`, no `text/plain`), which answers `tauri.md` §3.1.2; a drag of text from Safari is
  fine.

The status becomes Accepted with decision GO.

## Block set

Each block of FR-41 (spec §2.5), with its status in BlockNote 0.57.0 and the custom code #50 must carry:

| Block | Status | Notes |
| --- | --- | --- |
| Paragraph | Built in | |
| Heading 1–3 | Built in, configured | `createHeadingBlockSpec({ levels: [1, 2, 3] })`; deeper levels are folded to 3 by the paste filter |
| Bulleted, numbered, check list | Built in | Nesting through `children` |
| Toggle | Built in | `toggleListItem` and `isToggleable` headings; French placeholder missing in the dictionary (see French) |
| Quote | Built in | |
| Callout | **Custom block** (`ui/spike/editor/blocks/callout.tsx`) | Prop `variant`: `info`, `warning`, `success`, `error`; inline content; icon button cycles the variant; `parse` reads `.harvey-callout`. #50 adds a variant picker and the paste mapping |
| Code | Built in + `@blocknote/code-block` | Shiki with precompiled grammars, JS regex engine, no WebAssembly API used (see CSP). `defaultLanguage: "text"` |
| Table | Built in | Headers on; cells hold inline content; `colspan`/`rowspan` supported |
| Divider | Built in | `content` absent |
| Image, video, audio, file, page break | **Removed from the schema** | So no `/` menu item, no paste, no drop can create one |

Custom inline content: `mention` and `date` (see Inline content API). Custom extensions: `pasteGuard` (file-drop
cancel + HTML transform), `createLinkGuard`, `syntaxHighlighter`.

## Paste filter

One pure module, `ui/spike/editor/paste-filter.ts`: HTML string in, sanitised HTML out, `DOMParser` as the only DOM
global, so #50 lifts it as is. It exports `ALLOWED_LINK_SCHEMES = ["https", "mailto", "tel", "harvey"]`,
`isAllowedHref` and `filterPastedHtml`.

1. **Normalise** presentational markup into structure before attributes are dropped: `<style>` class rules and
   inline `style` become `b`/`i`/`u`/`s` (Google Docs wraps the clipboard in `<b style="font-weight:normal">`; Apple HTML names the face
   in the font, `Helvetica-Bold`); Word `mso-list` paragraphs become nested `ul`/`ol`; Google Docs checklists and
   ul-inside-ul nesting are rebuilt; `h4`–`h6` become `h3`; images become their alt text.
2. **Allowlist walk**: only listed tags and attributes survive; `script`, `style`, `iframe`, `object`, `embed`, `svg`,
   forms, `video` and `audio` are removed with their content; event handlers and `style` never survive. A link keeps
   its `href` only if `new URL(href)` parses and its scheme is in the allowlist (case-insensitive).

Hooks into BlockNote (`ui/spike/editor/guards.ts`):

- **Clipboard paste**: BlockNote's `pasteHandler` option. HTML goes through the filter; plain text is pasted as text
  (no Markdown interpretation); inside a code block the plain text is pasted verbatim.
- **Drops of HTML from another app**: ProseMirror's `transformPastedHTML`, skipped for the already filtered paste and
  for drags inside the editor.
- **Finder file drops** (only reach the page when `dragDropEnabled` is off): a capture-phase `drop` listener cancels any drop
  carrying `Files` or a `file:` URI, so no link, path or block is created.
- **Links from `⌘K`, the toolbar or the API**: `links.isValidLink` plus an `appendTransaction` guard that removes any
  link mark whose `href` fails `isAllowedHref`.
- **Copy and paste inside BlockNote** (`blocknote/html` on the clipboard) is **not filtered**, because the filter
  would strip the `data-*` attributes that mentions, dates and callouts need. It is still safe against media (the
  schema has none) and against bad links (the link guard), but another app could forge that clipboard type. #50 decides
  whether to keep this trust or to filter it with a variant of the allowlist that keeps those attributes.

- **Empty paragraphs.** Word for Mac (through WebKit) separates sections with empty `<p> </p>` and its dropped
  leading image leaves an empty paragraph. The filter keeps one empty paragraph per run (a blank line the author
  meant) and drops empty paragraphs at the start or end of their container. A paragraph is empty when it holds only
  spaces, `&nbsp;`, `<br>` and empty inline wrappers; one with a checkbox, a rule, a table or a list is not.

- **Lists need list markup.** The filter rebuilds Word `mso-list` lists, Google Docs checklists and nested `ul`, but
  it cannot invent a list from paragraphs: WordCraft puts every item in a plain `<p>` and the lists arrive as
  paragraphs (run 3). Whether WebKit's conversion of Microsoft Word for Mac keeps `mso-list` information is not
  known (open question 5).

- **Files on the clipboard.** Spreadsheets (Excel, Numbers) always put an image of the cells next to `text/html`
  (WebKit lists it as `Files`); Word and Pages may too. `text/html` is therefore filtered and pasted whatever `Files`
  says. `Files` with no HTML pastes the plain text if there is any, else nothing: files never become blocks (BlockNote's
  file handler is disabled).

Known and accepted: `http:` links are dropped (spec §2.4). Word documents and web pages contain many `http:` links,
so users will see links disappear silently, with the text kept. Proposal for #50: show a one-line notice « N lien(s)
non sécurisé(s) retiré(s) » after a paste (the guard already reports each refused href). Allowing `http` would be a
spec change (§6.10) and is **not proposed**: the allowlist is a security line, and `https` upgrade is not safe to do silently.

## Inline content API (for #51)

Validated on the spike: `createReactInlineContentSpec` with `content: "none"` gives atomic, non-editable chips.

```ts
{ type: "mention", props: { entity: "person" | "company" | "matter", id: string /* uuid */, label: string } }
{ type: "date",    props: { date: string /* "YYYY-MM-DD" */ } }
```

- Inserted with `editor.insertInlineContent([...])` from `@` (a `SuggestionMenuController` with `triggerCharacter="@"`
  fed by a hard-coded list; dates: « Aujourd'hui », « Demain », « Date… »).
- Rendered as `@Label` and `jj/mm/aaaa` (NFR-05). The label is a snapshot stored in the content: #51 must decide
  whether to refresh it from the entity at render time (renames) and what to show for a deleted entity.
- Serialised to JSON as above and to plain text as `@{label}` and `jj/mm/aaaa`.
- `id` is the stable reference; the `harvey://{entity}/{uuid}` link target (§6.10) can be built from `entity` + `id`, which is #51's call.

## JSON shape (for #49)

Annotated sample: `docs/adr/evidence/006-blocknote/json-sample.json`, notes in `json-sample.md`; a Vitest test rebuilds it
from the sample document with a headless editor, so it cannot drift. Summary:

- Document = array of `{ id, type, props, content, children }`; `children` is always present.
- `content` is an inline array (text blocks), `{ type: "tableContent", columnWidths, rows }` (table) or absent (divider).
- Inline: `text` with `styles` (booleans for `bold`, `italic`, `underline`, `strike`, `code`; palette names for colours),
  `link` with `href` and `content`, and the two custom types above.
- **Unstable or noisy**: block `id` is a random UUID v4 regenerated whenever a block is created from partial content
  (paste, `replaceBlocks`, `initialContent`); all default `props` are written in full (stripping them saves 22 % of
  the compact JSON of the sample); `props` differ per block type; `columnWidths` entries are `null` until resized.
- **Key order is deterministic** within a version, but may change between BlockNote versions: #49 must hash a canonical
  form, not the raw string.
- **Pin and validate**: #49's `harvey-core` validator should be per block type, accept the props above, and treat
  unknown props as errors so MCP-written JSON (FR-44) cannot carry anything the editor cannot render. Schema
  migration policy for BlockNote upgrades is #49's question (open question 3).

Plain text (#49's derived `_text`): `toPlainText` (`ui/spike/editor/serialise.ts`), one line per block, children indented
two spaces, prefixes `-`, `1.`, `[ ]`, `[x]` (each followed by a space), tab-separated table cells, `---` for the divider, code verbatim.

## Performance (NFR-04)

- **50-page fixture** (seeded, in code: `ui/spike/fixtures/generate.ts`, seed 29): 25 540 words, 2 270 blocks (20 tables).
  Serialised from the generated blocks, **before** BlockNote adds ids and default props: JSON 508 996 bytes (gzip
  64 389), plain text 200 748 bytes. The editor's own JSON: 794 769 bytes (gzip 135 093 in run 3); render 650 ms in run 3 (630 and 789 ms in runs 1 and 2)
  on macOS 26.0, MacBook Pro M3 8 GB.
- **Autosave** (simulated, 800 ms debounce, in memory, no IPC): serialising JSON and text of that document is measured
  by the self-test (`autosave.p95SerializeMs`) and shown live in the diagnostic panel. Runs 2 and 3: p95 3 ms over 3
  saves. Consequence for #52: the cost grows with the document, so serialise off the typing path (after a debounce,
  never on each key) and consider `requestIdleCallback`.
- **Typing and programmatic latency** (`ui/spike/perf/`): run 1's numbers are discarded (see Manual session runs). Run 3:
  processing p95 9 to 10 ms; keystroke → paint p95 **33 ms** at the start, middle, end and in a table (p50 25 to 26 ms,
  max 42 ms), under the 50 ms target of NFR-04; real typing is fine. The frame interval is 33 ms (median) idle and with
  the 50-page document: the window ran at 30 fps in all three runs, so a paint comes at the next 33 ms frame at the
  earliest and the 33 ms p95 is one frame of that clock. The cause of the 30 fps (a WebKit / WKWebView cap or
  throttle on an M3 MacBook Pro; power source, Low Power Mode and display rate were not noted) is **not established**:
  open question 4 for #50 / #53, who should measure the production window and its `requestAnimationFrame` rate before
  quoting a latency in frames.
- **Bundle** (spike build, not shipped): the editor chunk is 1 290 kB (399 kB gzip) plus lazy Shiki grammars, each loaded
  on demand. The production bundle is unchanged (`check-no-spike`). #50 should measure the production cost and keep
  `@blocknote/code-block` lazy-loaded.

## CSP

The production CSP is unchanged by the spike. `spike:app` selects exactly `app.security.csp` (`tauri.md` §1).

- **Static checks** on the spike build (done): no `eval`, `new Function` or `WebAssembly` API call in the editor chunk;
  the one chunk named `wasm-*.js` is Shiki's grammar *for the WebAssembly language*, not a WebAssembly module. The code
  block uses the JS regex engine (`@shikijs/engine-javascript`), so `'wasm-unsafe-eval'` should not be needed.
- **`style-src 'self' 'unsafe-inline'`** is already in the CSP and is what BlockNote and floating-ui need (inline
  `style` attributes for positioning).
- **`img-src 'self' data: asset:`** allows `data:` images; the schema has no image block and the paste filter drops
  them, so no `<img>` should ever be created. The self-test checks that no remote request is made.
- The runtime check (a `securitypolicyviolation` listener installed before the editor mounts): 0 violations in runs 1 to 3
  (macOS 26.0), including the paste fixtures and the 50-page document.

## Keyboard

Derived from the Tauri sources (`tauri.md` §2), then checked by hand (run 3, runbook rows 15 to 28).

- **`⌘Z` / `⇧⌘Z`: the prediction was wrong.** The sources said Tauri's default Edit menu has native Undo and Redo items
  with those key equivalents, that AppKit would handle them before the page's `keydown`, and that WebKit's own undo
  would not know ProseMirror's history, so undo would do nothing or something inconsistent. **In the real app undo and
  redo work correctly** with the default menu. The reading of the menu items is right; what `tauri.md` §2 got wrong
  is the effect, and why it works was not investigated. **A custom menu is therefore not needed for undo**; the replacement menu of `tauri.md` (items
  that emit an event to the page) stays an optional note for #40 / #50, for example to show the enabled state of Undo.
- **`⌘B` `⌘I` `⌘U`**: no menu item, the page receives them and BlockNote handles them (Pass). If a Format menu is added
  later: accelerator plus forwarded event, or no accelerator.
- **`⌘K`**: BlockNote uses it for the link dialog and the spec uses it for the global search palette (FR-110). Proposal
  (a product call, not decided here): the palette keeps `⌘K` everywhere outside the editor; **inside the editor `⌘K`
  stays the link shortcut**, and the palette opens with the toolbar search field or a second shortcut such as `⇧⌘K`
  while an editor has the focus. Alternative: palette on `⌘K` always, link on `⌘⇧K`.
- **`⌘T`, `⌘N`, `⌘,`**: BlockNote does not bind them, no native item exists yet; the page receives them. When #40 builds the menu,
  give them accelerators there; they will then work whatever has the focus, with no collision.
- **Markdown shortcuts** (`#`, `-`, `1.`, `[]`, `>`, ```` ``` ````) and the `/` menu are BlockNote built-ins (Pass).
- **Consumed by the menu, never reach the page**: `⌘H`, `⌘M`, `⌘W`, `⌘Q`, `⌃⌘F`, and `⌘X` `⌘C` `⌘V` `⌘A` as key events (their DOM `cut`/`copy`/`paste` events still fire, so paste handling is unaffected).

## Drag and drop

- **Block drag and text drag** are HTML5 drags. Reading wry showed its WKWebView subclass answers every drag itself when
  Tauri's handler is on (`dragDropEnabled` default `true`) and never lets WebKit see it (`tauri.md` §3). **Run 2
  confirmed it:** with the handler on, the drag starts and the drop never moves the block. **Run 3 confirmed the other
  arm:** with `dragDropEnabled: false` the block moves (« Bloc déplacé : oui »), text drag works inside the editor, and
  a drag of text from Safari is fine.
- **Finder file drop (handler off)**: the page receives a plain DOM `drop` with `File` objects (content, no path). The
  panel recorded the `DataTransfer` types `Files` only, with no `text/uri-list` and no `text/plain` `file://` URL
  (answering `tauri.md` §3.1.2). The spike's guard cancels the drop so nothing is inserted and the window does not
  navigate. Because a file dropped **outside** the editor (header, status line, panel) would make WebKit navigate to
  it, the guard also listens on the window in the capture phase, cancels every file drag and drop there, and counts
  it in the same counter. A drag that started in the editor (`view.dragging`) is not taken for a Finder drop when its
  text starts with `file://`.
- **Decision.** The conflict was FR-60 (Finder drops of files and folders as links, no copy, Rust needs the path)
  against FR-41 (block drag). Block drag is part of BlockNote's UX and breaks with the handler on, so: **editor windows set
  `dragDropEnabled: false`**. Option (b) (keep the default and replace the side-menu drag with a pointer-event
  implementation) and option (c) (editor and handler in different windows) are rejected: real work for no gain, and
  not realistic. On such a window a Finder drop gives `File` content and no path, so it cannot create a link by
  reference. File links in editor windows therefore come from **the native picker** (`file_pick`, §6.10 already has it).
  An HTML5 drop zone is possible for content that does not need a path: its `File` bytes go to Rust through IPC, with no
  path and no scope grant. The native drop handler (`tauri://drag-drop`, paths in Rust) is kept **on windows without an
  editor**. This is the SPEC §6.10 change below.
- **SPEC change (same PR, spike spec §4).** `docs/SPEC.md` §6.10 (« No paths from the webview ») now says: file and folder
  selection happen in Rust (native picker; the native drop handler **on windows without an editor**); editor windows
  turn the native drop handler off, and use the native picker or an HTML5 drop zone whose `File` content goes to
  Rust through IPC as bytes, with no path and no scope grant. FR-60 now says that a Finder drop applies on windows
  without an editor. FR-41 needs no change. See Consequences.

## French and dictionary

`@blocknote/core/locales` `fr` is wired. Gaps found by diffing it against `en`:

- Missing keys: `placeholders.emptyDocument`, `slash_menu.divider.aliases.3`. The spike supplies
  `emptyDocument` and the toggle placeholder itself.
- Strings still in English or left identical to English: the quote, code and page-break aliases, the `image`, `audio`
  and `emoji` menu entries, `color_picker.colors.default` and `.orange`, `formatting_toolbar.code.tooltip`,
  `formatting_toolbar.unnest.secondary_tooltip`, `generic.ctrl_shortcut`. (The media entries do not matter, they are
  removed from the schema.)
- Everything custom is Harvey's to translate: the callout entry and variants, the mention and date menus.
- #50 owns a complete `fr` dictionary override and a test that fails when a key of `en` is not translated.

## Theming

The shadcn variant is themed from the Harvey tokens only, in `ui/spike/spike.css` (no hex, px or weight literal):
BlockNote's `--bn-*` variables and the shadcn variables point at the token variables; light and dark follow
`tokens.css`. The shadcn variant pulls `lucide-react` 0.525 and `tailwind-merge` 2.6 beside the app's own
(1.82 and 3.7): two copies are installed (33 MB and 0.7 MB unpacked; tree-shaken in the bundle). #50 should check
whether a newer `@blocknote/shadcn` follows the current majors.

`ui` review (from the code, nothing rendered; [theming-review.md](evidence/006-blocknote/theming-review.md)): token-only,
and every checked pair passes contrast in light and dark. #50 must still set the selection colour, keep menus and
toolbars in the UI font (`--bn-font-family` is the serif today), define note heading and bold styles, and override the
shadcn components instead of copying the `@theme` type-scale shim into `globals.css`.

## Consequences (positive / negative / follow-ups)

Positive: no new runtime dependency outside the BlockNote tree; the paste filter, link guard, callout, mention and
date, serialiser and fixture generator are written and tested and can be lifted by #50; the production CSP holds
unchanged; the licence audit is done.

Negative: BlockNote 0.57 is a 0.x library (breaking changes between minors are likely: pin exactly, upgrade deliberately,
keep the JSON sample test); two extra copies of `lucide-react` and `tailwind-merge`; the editor is large (see
Performance); the native drop handler has to be off on editor windows, so #79/#80 are coupled to it (the Edit menu
turned out not to interfere with undo).

By issue:

- **#49 (JSON shape)**: mirror the shape above, per block type; block `id` is the identity once stored; decide whether to
  store default props or strip them (22 % saving); `columnWidths` nullable; validate MCP-written JSON per type; hash a canonical
  form; plan for BlockNote upgrades changing key order or props (version the stored JSON).
- **#50 (editor), findings of the review to carry**: a VS Code paste (`vscode-editor-data`) no longer becomes a code
  block, because the filter takes every clipboard with HTML; the link guard checks transactions only, so links in
  stored content loaded as `initialContent` must be sanitised on load. (Fixed during the spike: a drag of selected text
  that starts with `file://` inside the editor is no longer cancelled by the drop guard; the `font` shorthand is read;
  `display:none` and `hidden` content is dropped.)
- **#50 (editor), known limits left open by the review**: the paste filter's `wrapContent` does not handle nested
  lists; the JSON sample generator depends on the working directory (`json-sample` cwd); IME detection is
  Chrome-style (`isComposing` / `key === "Process"`), Japanese and Pinyin worked in run 3, so it is not a blocker; the self-test's `fixture.renderMs` still counts a
  1 s paint timeout (hidden window) as a render time; Word `lfoN` list ids are not used to split adjacent lists.
- **#50 (editor)**: carry the custom code listed in Block set (callout, mention, date, paste filter, drop guard, link guard,
  syntax highlighter); decide the `blocknote/html` trust; complete the French dictionary; theming per the `ui` notes; lazy-load `@blocknote/code-block`; move the packages to `dependencies`;
  show the « liens retirés » notice; the `/` menu and the formatting toolbar need a visual pass.
- **#51 (mentions and dates)**: use the inline API above; decide label refresh and deleted entities; the spike's date chip turns into a plain text input when clicked and the `@` menu offers today and
  tomorrow only: a real date picker is not prototyped.
- **#52 (autosave)**: the simulated autosave ran with a debounce of 800 ms and no IPC; IME safety under it is a manual
  check (runbook rows 4, 6, 7). Rule to adopt: never replace or re-set the editor content while a composition is in
  progress; save from `editor.document`, not by re-rendering; keep the `updated_at` handshake outside the typing path.
- **#53 (fixture, latency)**: reuse `ui/spike/fixtures/generate.ts` (seeded, deterministic) and `ui/spike/perf/`; the live
  panel reports processing p95 and paint p50/p95/max per position, and measures the idle frame interval; keep both
  ends (processing, paint) and the frame interval in #53's benchmark, never a double `requestAnimationFrame`.
- **#79 / #80 (file drops)**: editor windows set **`dragDropEnabled: false`** (production `tauri.conf.json` must
  say so on every window that holds an editor; the default stays `true` on windows without one). In an editor window the
  path-based `tauri://drag-drop` flow does not exist: file links come from **the native picker** (`file_pick`) or from
  an **HTML5 drop zone** whose `File` content goes to Rust through IPC as bytes, with no path and no scope grant. A
  byte drop cannot make a link by reference, so a Finder drop of files and folders as links (FR-60) applies on windows
  without an editor, and the picker is the route inside an editor window. Keep the window-level guard that cancels file
  drops outside the drop zone, or WebKit navigates the view to the file.
- **#40 (app menu)**: undo and redo work with Tauri's default Edit menu, so no custom menu is needed for them (a custom
  Undo / Redo with an enabled state is an option); accelerators for `⌘T`, `⌘N`, `⌘,`.
- **SPEC changes in this PR** (`docs/SPEC.md`): §6.10, « No paths from the webview »: « (native picker / drop handler) »
  becomes « (native picker; the native drop handler **on windows without an editor**; editor windows
  turn it off and use the native picker or an HTML5 drop zone whose `File` content goes to Rust through IPC as bytes,
  with no path and no scope grant) »; FR-60: « drag & drop from Finder » now reads « drag & drop from Finder onto a
  window without an editor »; `file_drop(token, owner)` (§ commands table) is unchanged, it serves those windows. FR-41
  (block drag-and-drop) is unchanged and now holds. Nothing else contradicts.

## Alternatives considered

- **TipTap directly** (fallback, see below): rejected for now: BlockNote is built on it and gives the `/` menu, side menu, drag
  handles, tables, nested blocks and the JSON model for free; TipTap would mean writing and maintaining all of it.
- **Lexical, Slate, Milkdown, Plate**: not prototyped. The spec fixes BlockNote (§6.2) and the issue asks for a go or
  no-go on it; nothing found so far argues for reopening that choice.
- **`@blocknote/xl-*`** (the extended packages): forbidden by the spec (§2.1 of the spike spec); none is needed.
- **Allowing `http:` links**: rejected (security line); proposed notice instead.
- **A Rust-side sanitiser** (ammonia) for paste instead of a JS filter: more robust against parser differentials, but an
  IPC round-trip per paste and the HTML is already parsed by the webview; the JS allowlist works on a detached `DOMParser`
  document and is applied again by the schema. Rust still validates stored JSON (FR-44), which is the real boundary.

## Fallback if the decision is reopened

Use **TipTap directly** (MIT, the same ProseMirror and `@tiptap/*` packages BlockNote already installs; no BlockNote
needed). What would be lost: the `/` menu, the side menu with drag handles, the nested-block model (`children`),
tables with column resize UI, the block-level `props` and BlockNote's JSON shape (#49 would define its own on the ProseMirror
document), the colour palette, the formatting toolbar and link dialog (shadcn components to write), and the French
dictionary. What would be kept: the paste filter (pure HTML to HTML), the link guard (a ProseMirror plugin), the serialiser rules,
the fixture generator, the latency instrument, the self-test, and `mention` / `date` as TipTap nodes. If the failure is IME or
dictation in WebKit, TipTap shares ProseMirror and would probably fail the same way: the fallback would then need
a different editing core, and the ADR would be reopened with a new spike.

## Evidence (spike results, measurements, links to prototype code)

- Prototype: `ui/spike/` (screen `ui/spike/editor.html`, editor `ui/spike/editor/`, fixtures `ui/spike/fixtures/`,
  instrument `ui/spike/perf/`, self-test `ui/spike/self-test/`); guard `ui/scripts/check-no-spike.ts`.
- Tests: `bun run --cwd ui test`: 22 files, 178 tests, all pass (spike: paste filter 40, guards and drops 22, self-test
  twin 12 fixtures + 1 WordCraft, serialiser 11, latency statistics 11, clipboard preview 9, drag tracking 7, app 5, dates 3, menus 2, live
  latency 1, schema, autosave, fixtures, xl guard, JSON sample, no-spike check; the rest is `src`).
- `docs/adr/evidence/006-blocknote/tauri.md`: how to run, the CSP the run uses, default menu, drop handler (back).
- `docs/adr/evidence/006-blocknote/licences.md`: the 88 packages added with licence and size.
- `docs/adr/evidence/006-blocknote/json-sample.json` and `json-sample.md`: the JSON shape and its stability notes.
- `docs/adr/evidence/006-blocknote/manual-runbook.md`: the user's session (≤ 1 h) and its results table.
- Self-test reports: `docs/adr/evidence/006-blocknote/self-test-report-macos26.0.json` (run 1, latency invalid, see
  `self-test-runs.md` next to it); runs 2 and 3 add `self-test-report-macos26.0-run2.json` and `-run3.json`.
- `docs/adr/evidence/006-blocknote/wordcraft-capture.md`: the WordCraft clipboard HTML (lists as plain paragraphs).
- Run it: `bun install --frozen-lockfile && bun run spike:app` from the repository root.

## Open questions

1. **Microsoft Word for Mac**: the user has no Word, so it was not tested. Does WebKit's conversion of Word's clipboard
   keep the `mso-list` information (the filter rebuilds lists from it), or drop it, as WordCraft's lists were lost?
   A check for #50 with a real Word, fictional content only.
2. **macOS 14**: not run; everything ran on macOS 26.0. Untested, not known to fail.
3. **BlockNote upgrades vs the stored JSON** (#49): how Harvey versions and migrates the document JSON when BlockNote
   changes props or key order.
4. **The 30 fps window** (#50 / #53): `requestAnimationFrame` ran every 33 ms in all three runs on an M3 MacBook Pro
   (display rate, power source and Low Power Mode not noted). It looks like a WebKit / WKWebView cap or throttle; the
   cause is not established. Measure the production window before quoting latency in frames.
5. **`⌘K` inside the editor**: link or palette (a product call, #50 with the UX owner).
6. **`blocknote/html` paste trust** (#50): keep unfiltered or filter with a variant of the allowlist.
7. **`http:` links**: keep dropping them with a notice, or amend §6.10 (not proposed).
8. **Bold inside `font-weight: normal`** (#50): `<b><span style="font-weight:normal">x</span></b>` stays bold; how far the
   filter models style inheritance is a design call.
9. **Theming**: done, the `ui` review is in Theming; its #50 points are in `theming-review.md`. A look in a window is still to do.
10. **Collaboration peers** (`yjs` and friends are optional peer dependencies of `@blocknote/core`, not installed): not needed for v1.
