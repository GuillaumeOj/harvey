# Spec — Spike: BlockNote in WKWebView (paste, IME, drag and drop) (#29)

Spec refs: SPEC §6.2, FR-40, FR-41, FR-42, FR-43, FR-44, §6.10, NFR-04, NFR-05, §14 M0. Depends on #19 (closed).
Feeds #49, #50, #51, #52, #53 (epic #7). File drops: #79 / #80. Time box: 3 working days of team effort.

## 0. Base branch

The integration branch was cut from a stale local `main` (`da1e6a6`: no `ui/`, no `crates/`). Right after spec
approval and before the first task starts, the lead brings `origin/main` in (`d43d449` or later). All paths below refer
to that tree.

Facts on `origin/main` the work builds on:

- `ui/`: React 19.3, Vite 8.4, Tailwind 4.3, TypeScript 5.9 strict, Biome 2.6, Vitest 5.1 (jsdom, v8 coverage,
  90 % on `src/**` minus listed excludes), `build.target: "safari17"`, alias `@` → `ui/src`, tokens from
  `brand/generated/tokens.css` mapped in `ui/src/styles/globals.css` (Tailwind default palette and type scale removed).
  Exact pins everywhere (`deps-exact` CI job).
- `crates/harvey-app`: `tauri.conf.json` (release identifier `com.harvey`, production CSP exactly as in #19:
  `default-src 'self'; script-src 'self'; connect-src ipc: http://ipc.localhost; img-src 'self' data: asset:;
  style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'none'; base-uri 'none'`), `devCsp` adds only
  `ws://localhost:1420 http://localhost:1420`. Overlays: `tauri.dev.conf.json` (`com.harvey.dev`),
  `tauri.e2e.conf.json`. A debug build refuses any identifier that does not end in `.dev`. Navigation is locked to the
  app origin (+ dev URL in debug). The window is `incognito`, created in code from config (`create: false`). No menu
  code: the app runs with Tauri's default macOS menu (to verify: Edit › Undo/Redo are native items).
- `e2e/`: WebdriverIO harness against the real WKWebView (ADR-005), `e2e` CI job on `macos-15`.
- `docs/adr/`: template `000-template.md`, index in `README.md`, ADR-006 reserved for this spike.

## 1. Goal

Decide **go / no-go for BlockNote** (shadcn variant) as Harvey's single editor inside Tauri's WKWebView, with exact
versions, the block set, the paste-filter design, the custom inline content API, the JSON shape #49 will mirror, and
measured performance — recorded in **ADR-006**. Everything that can be checked by a program is checked by a program;
what needs a human at a real keyboard (Word/Pages paste, IME, dictation, Finder drop) gets a short runbook the user
runs once.

## 2. Decisions taken in this spec

1. **Packages.** `@blocknote/core`, `@blocknote/react`, `@blocknote/shadcn` (and `@blocknote/code-block` only if it
   passes the CSP check, see 9), latest stable release that supports React 19 and Vite 8, **exact pins**, all MPL-2.0.
   `@blocknote/xl-*` is forbidden: a Vitest test fails if any `@blocknote/xl-` name appears in `ui/package.json` or
   `bun.lock`. Put them in `devDependencies` for the spike (moved to `dependencies` by #50). Licence of every new
   package in the installed tree (direct + transitive added by this change) is listed in the evidence file.
2. **Dev-only spike screen.** Separate Vite entry `ui/spike/editor.html` + code under `ui/spike/` (outside `ui/src`, so
   it is outside the 90 % coverage scope by construction — say so in a comment in `vite.config.ts`; the paste filter
   and serialiser still get Vitest tests, see 11). The default `vite build` input stays `index.html` only; a
   `vite build --mode spike` builds both entries into `ui/dist-spike/` (git-ignored). Nothing under `ui/src` imports
   `ui/spike`. A check script `ui/scripts/check-no-spike.ts` asserts that `ui/dist` contains no `spike` asset, no
   `blocknote`/`prosemirror` string; it runs in the `lint-ui` CI job after a production build.
3. **Two ways to run it in Tauri**, both with a `.dev` identifier so the dev guard holds:
   - `bun run spike:dev` — Vite dev server + `tauri dev` with the overlays `tauri.dev.conf.json` +
     `tauri.spike.conf.json`; window opens on `/spike/editor.html`; dev CSP (HMR).
   - `bun run spike:app` — `vite build --mode spike`, then a **debug** Tauri build that embeds `ui/dist-spike` with the
     **production CSP** (the `csp` value, not `devCsp`), identifier `com.harvey.spike.dev`, productName
     `Harvey Spike`. This is the run used for check 9 (CSP) and for every recorded result.
   Exact mechanics (overlay keys, `--no-dev-server`, `TAURI_CONFIG` vs `--config`) are the backend's call and go in
   `api-contract.md`. No Rust code change is wanted; if one is unavoidable it is gated `#[cfg(debug_assertions)]` and
   explained in the ADR.
4. **Paste policy (decided here, prototyped as a BlockNote/ProseMirror paste handler):**
   - All images are dropped: remote (`http(s)://`), `data:`, `blob:`, `file:` — Harvey's schema has **no image, video,
     audio or file block** (#49). Remove those blocks from the editor schema (and therefore from the `/` menu). Alt
     text is kept as plain text when present.
   - Links: `href` kept only if its scheme is exactly `https`, `mailto`, `tel` or `harvey` (case-insensitive scheme,
     parsed with `URL`, relative/invalid URLs dropped). Otherwise the link mark is removed and its text kept.
     `http:` is **not** allowed (no silent upgrade to `https` — the ADR may propose it as a spec change, not do it).
   - Scripts, styles, iframes, objects, embeds, forms, comments and event-handler attributes never reach the document.
   - Structure kept: headings 1–3 (deeper levels → 3), bold, italic, underline, strike, inline code, nested lists,
     check lists, quotes, code blocks, tables, dividers. Colours: only the editor palette; arbitrary pasted colours
     dropped.
   - The filter is one pure module (`ui/spike/editor/paste-filter.ts`): HTML string in → sanitized HTML (or blocks)
     out, no DOM globals beyond `DOMParser`, so #50 can lift it as is. Same allowlist constant shape as #49/#48 will
     use (`ALLOWED_LINK_SCHEMES`).
   - Links typed or edited through the link toolbar (`⌘K`) go through the same scheme check.
5. **Block set to evaluate** (FR-41): paragraph, heading 1–3, bulleted / numbered / check list, toggle, quote, callout,
   code, table, divider. For each: built-in in the pinned version, or custom block written in the spike (callout with
   variants `info`/`warning`/`success`/`error` is expected to be custom). The ADR lists every custom block/extension
   #50 must carry.
6. **Inline content prototypes** (validate the API #51 will use): `mention` `{ entity: "person" | "company" |
   "matter", id: uuid, label }` and `date` `{ date: "YYYY-MM-DD" }`. Inserted from a minimal `@` suggestion menu fed by
   a hard-coded fake list (fictional names only) and `@date` / `@aujourd'hui` / `@demain`. Rendered as non-editable
   chips (`@Label`, `jj/mm/aaaa`). They serialise to JSON and plain text.
7. **Serialisation.** Document → BlockNote JSON as-is (the shape #49 mirrors) and → plain text using #49's rules
   (one line per block; `- `, `1. `, `[ ] `/`[x] ` prefixes; table cells tab-separated; mention → `@{label}`; date →
   `jj/mm/aaaa`; code verbatim). The ADR records an annotated JSON sample with every block and inline type, notes
   which fields are unstable (ids, default props) and whether key order is deterministic. A simulated autosave
   (debounced 800 ms: serialise JSON + text, keep in memory, show size and duration — no IPC) runs during every check,
   so IME composition is tested under autosave.
8. **50-page fixture.** Generated in code, deterministic (seeded), ~25 000 words, mixed blocks (headings, paragraphs
   with marks and links, nested lists, check lists, toggles, quotes, callouts, code, ~20 tables, mentions, dates). Not
   committed as a big JSON file. Report: JSON size (bytes, raw and gzip), plain-text size, initial render time.
9. **Performance (NFR-04).** Two measurements, both in the `spike:app` build:
   - *Typing*: an instrumented timer, keydown/beforeinput → next paint (double `requestAnimationFrame`), shown live
     (p50 / p95 / max, count) while the user types ~30 s at the end, middle and start of the fixture, and inside a
     table cell.
   - *Programmatic*: N = 200 single-character insertions through the editor API at the same positions, transaction →
     paint. Runs in the self-test (10).
   Target < 50 ms p95. Note the machine. The reference Mac in NFR-04 is a MacBook Air M1 8 GB; if not available, state
   the machine used.
10. **In-app self-test.** The spike screen has a « Lancer les vérifications automatiques » button that runs, in the
    real WKWebView: CSP violations captured by a `securitypolicyviolation` listener (installed before the editor
    mounts) and by checking no `<img>`/remote request ever appears; synthetic pastes of the HTML fixtures (10 sources)
    through the editor's paste path (`ClipboardEvent` + `DataTransfer`) with assertions on the resulting blocks;
    fixture load + render timing; programmatic latency; JSON/text sizes. Result: a JSON report shown in a read-only
    text area with a « Copier le rapport » button. The same report shape is in `api-contract.md`.
11. **HTML paste fixtures** under `ui/spike/fixtures/paste/`: representative HTML for Word for Mac, Pages, Safari,
    Chrome, Google Docs, Notes.app, TextEdit (rich) and plain text, plus a hostile fixture (`javascript:`, `file:`,
    `http:`, `data:` image, remote image, `<script>`, `onerror`). Fictional content only. The spike screen also has a
    dev panel « Presse-papiers » that shows the raw `text/html` / `text/plain` types of the last paste so the user can
    replace a fixture by a real capture during the manual session (fictional content only, no personal data).
12. **Unit tests (Vitest)** for the paste filter (remote image removed, `data:` image removed, `javascript:`/`file:`/
    `http:` link removed with text kept, `https`/`mailto`/`tel`/`harvey` kept, nested list and table kept, script/
    handlers removed) and for the plain-text serialiser. They live under `ui/spike/**/*.test.ts`, are picked up by
    `bun run --cwd ui test`, and are excluded from the coverage gate (not in `src/**`). CI `lint-ui` / `test-ui` stay
    green.
13. **Drag and drop.** Block drag via the side menu and text drag inside the editor must work. A Finder file drop on
    the editor must not navigate, not insert a `file://` link or path, not upload, not create a block. Tauri's
    native drag-drop handler was first to stay on (`dragDropEnabled` default) so the webview never receives file paths;
    run 2 showed block drag fails with it on (a finding, with the workaround recorded in ADR-006). The spike window now
    sets `dragDropEnabled: false`: the handler is expected to be off on editor windows, subject to the manual check
    (a) of the runbook (block drag moves the block), and the page cancels every file drop in the window. The spike adds
    no listener for `tauri://drag-drop` (file links are #79/#80).
14. **Keyboard.** Record what `⌘Z`/`⇧⌘Z` do with Tauri's default Edit menu (ProseMirror history vs WebKit native
    undo), `⌘B/I/U/K`, `/` menu, markdown shortcuts (`#`, `-`, `1.`, `[]`, `>`, ```` ``` ````), and collisions with
    the planned app shortcuts (`⌘K` palette, `⌘T` timer, `⌘N`, `⌘,`). The ADR proposes a resolution for each
    collision (product calls such as `⌘K` link vs palette are proposed, not decided).
15. **French.** Every visible spike control is in French. BlockNote's `dictionary` (`locales.fr`) is wired so the
    slash menu and toolbars show French where BlockNote provides it; gaps are listed for #50.
16. **Theme.** BlockNote shadcn variant themed from Harvey tokens (CSS variables already mapped in `globals.css`; no
    hex, px or weights in `ui/spike`), light and dark. Good enough to judge fit, not production polish (#50).

## 3. Manual session (the user)

Agents cannot type through an IME, paste from Word or drag from Finder. After tasks 1–3, the lead hands the user
`docs/adr/evidence/006-blocknote/manual-runbook.md` (≤ 1 h): launch `bun run spike:app`, run the self-test, then the
manual checks with a results table to fill (pass / fail / note, per macOS version). Checks: paste from Word for Mac,
Pages, Safari, Chrome, Google Docs, Notes.app, TextEdit, plain-text editor; French dead keys, long-press accents,
`Option` combinations, Japanese and Chinese IME (incl. during autosave), dictation, French autocorrect / spell-check,
emoji picker; block drag, text drag, Finder file drop; keyboard list of 14; real typing latency.

**macOS versions.** The issue asks for macOS 14 and 26. The runbook is run on whatever the user has; the ADR states the
exact versions. A version not run is listed as an open question, not marked passed.

## 4. ADR-006

`docs/adr/006-blocknote-wkwebview.md` from the template: Decision (go / no-go, pinned versions, UI variant), results
table (check × macOS version → pass / fail / workaround, with the source: self-test, Vitest or manual), required custom
blocks / extensions, paste-filter design, inline content API, JSON sample and stability notes, performance numbers,
CSP findings, licensing table, keyboard collisions and proposals, fallback if no-go (TipTap directly, with what would
be lost), consequences for #49–#53 (and #79/#80 for drops), open questions. Evidence under
`docs/adr/evidence/006-blocknote/`. Index row moved from "Reserved" to the index in `docs/adr/README.md`. If a
finding contradicts `docs/SPEC.md`, the same PR proposes the spec change.

**Status.** Accepted once the manual session results are in. If the user has not run it when the rest is done, the ADR
is merged **Proposed** with a recommendation from the automated evidence and the manual rows marked pending (ADR-004 /
ADR-005 precedent); the lead asks the user which one before the PR.

## 5. Acceptance criteria (from #29, made checkable)

- [ ] `bun run spike:app` opens « Harvey Spike » on the spike screen with the production CSP; self-test report shows
      zero CSP violations, or the ADR records each one and its fix.
- [ ] `vite build` (default) output passes `check-no-spike`; `lint-ui` runs it.
- [ ] Paste-filter Vitest tests pass; self-test pastes of the 10 fixtures produce no image block, no disallowed link.
- [ ] Custom `mention` and `date` render, are inserted from `@`, and serialise to JSON and plain text.
- [ ] 50-page fixture: JSON size, render time, programmatic latency p50/p95 recorded against the 50 ms target.
- [ ] No `@blocknote/xl-*`; licences listed; versions exact.
- [ ] Manual runbook exists; results recorded (or marked pending per §4).
- [ ] ADR-006 merged with decision, versions, workarounds, consequences; ADR index updated.
- [ ] CI green: `deps-exact`, `lint-ui` (Biome, `tsc`), `test-ui` (coverage unchanged ≥ 90 %), `lint-docs`, `e2e`.

## 6. Risks

- **Version compatibility** (React 19.3, Vite 8, Tailwind 4): pick the newest BlockNote that works. The workspace is
  shared, so downgrading React/Vite for the spike is not an option: an incompatibility is a no-go input in the ADR.
- **`@blocknote/code-block` uses Shiki**; if it needs WebAssembly (`'wasm-unsafe-eval'`) or `eval`, it fails the CSP:
  use the JS regex engine or no highlighting, and record it.
- **Sandboxed agents cannot launch the GUI app**: members request sandbox access for ports; if the GUI still cannot be
  launched, the in-app self-test is run by the user at the start of the manual session.
- **Registry access**: `bun install` needs `registry.npmjs.org` — the front requests it.
- Native Edit menu undo bypassing ProseMirror history: likely finding; the fix (custom menu with JS-dispatched
  undo/redo) belongs to #40/#50, the ADR only prescribes it.

## 7. Team plan

No design deliverable: the spike screen is dev-only and production theming is #50 (`needs-design`). `ux` has no task;
`ui` reviews the token theming when the front asks (see `ux-brief.md`).

1. **back** — `tauri.spike.conf.json`, `spike:dev` / `spike:app` scripts, production-CSP debug build; verify default
   macOS menu (Undo/Redo native items), `dragDropEnabled`, navigation lock with the spike URL; Finder-drop and menu
   notes in `docs/adr/evidence/006-blocknote/tauri.md`. Fills the run section of `api-contract.md` if it differs.
2. **front** (opus, plan first) — packages, spike entry, theme, schema (no media blocks), custom blocks, paste filter +
   fixtures + Vitest, mention/date, serialiser, simulated autosave, fixture generator, latency instrument, self-test +
   report, clipboard panel, `check-no-spike` + `lint-ui` step, licence list. Asks `ui` to review the theming.
3. **front** (depends 1, 2) — run in the spike app if the sandbox allows, ADR-006 draft with automated results,
   manual runbook with results table, ADR index row.
4. **front** (after the user's manual session) — fill results, final decision and status, consequences.
