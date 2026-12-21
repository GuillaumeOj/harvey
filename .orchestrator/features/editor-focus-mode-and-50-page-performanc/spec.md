# Spec — Editor focus mode and 50-page performance fixture (#53)

Issue: GuillaumeOj/harvey#53 (epic #7). Spec refs: FR-45 (S), NFR-04, FR-40, NFR-07, NFR-02.
Depends on #49 (rich-text model, closed), #50 (editor, closed), #28 (e2e harness, closed); reuses #52 (autosave) and
the #40 shortcut registry. Contracts between nodes: `api-contract.md`. Design brief: `ux-brief.md`.

## 1. Goal

A lawyer preparing a hearing can switch a long note into a distraction-free, full-screen **mode concentration** and back,
by a button or `⇧⌘↩`, `Échap` leaving it, without the editor ever losing a keystroke, its caret, its undo history or its
autosave. And we have evidence, in the real WKWebView, that typing in a 50-page note stays under 50 ms (NFR-04).

## 2. Where things stand

| Piece | State | What this feature does |
| --- | --- | --- |
| `ui/tests/fixtures/long-note-50p.json` + `ui/scripts/gen-long-note.ts` | **exist** (#49, decision 10): seed 29, 1 640 top-level blocks / 2 275 in all (nested included; the spike's 2 270 predates the generator port), ~26 000 words of generated French, every block type, mentions, dates, links; byte-identical regeneration checked by `ui/tests/long-note.test.ts` | Kept as is. Not regenerated. |
| Rust validation of the fixture | **exists**: `crates/harvey-core/tests/richtext.rs` (`fixture_validates_and_is_byte_identical`, `fixture_validates_within_budget` < 50 ms release) reading `../../ui/tests/fixtures/long-note-50p.json` | Kept. That path is the one #118 (`harvey-bench`) reads: documented, no copy. |
| `RichTextEditor` variant `document` (#50) | exists; product schema has text + link inline only (`mention` / `date` come with #51, in progress) | Wrapped by `FocusMode`. Until #51 lands, loading the fixture drops its mention/date nodes (load sanitiser); the measurement then covers them automatically when #51 merges. |
| `useRichTextAutosave`, `SaveStatus` (#52) | exist | Untouched: focus mode never remounts the editor, so the host's autosave keeps running. |
| Shortcut registry `ui/src/app/shortcuts.ts` (#40) | exists: scopes global/page/modal, `allowInEditable` | Gains id `focus_mode`, `Shift+Mod+Enter`, page scope, allowed in editable. No conflict with the registry, BlockNote's keymap or macOS (`⌃⌘F` stays the system full-screen item of « Présentation »). |
| Latency instrument `ui/spike/perf/` (#29) | exists, spike-only (forbidden in the product bundle) | Its measuring core (keydown → processing → next paint, percentiles) is promoted to test tooling used by the e2e page. |
| Spike result (ADR-006) | keystroke → paint p95 33 ms on the reference M1 (window at 30 fps), processing p95 9–10 ms | Expectation: no optimisation needed; profile only if the e2e says otherwise. |
| No page hosts a long document yet (notes UI is #77/#78) | — | An **e2e-only page** hosts `FocusMode` + the fixture; production bundles never contain it. |

## 3. Decisions

1. **Native full screen + in-window focus layout.** Entering focus mode (a) switches the editor's own wrapper to a
   full-window layer over the app shell (sidebar and toolbar `inert` + hidden from VoiceOver), centred reading column,
   minimal top bar; and (b) asks Rust to put the **main window** in native macOS full screen, unless it already is.
   Leaving restores the layout and leaves full screen **only if focus mode entered it**. If the user leaves native full
   screen by other means (green button, `⌃⌘F`) focus mode stays on as the in-window layout; if the native call fails,
   the layout alone is the fallback (no error shown). Why native: hearing preparation is long, full-screen reading on a
   laptop; Split View still works there. UX may overturn this in `design/ux-notes.md` (then the Rust command is simply
   not called): the contract does not change.
2. **Never remount the editor.** The layer is the same DOM subtree with a state class (CSS `position: fixed`), not a
   portal or a second editor: BlockNote's instance, selection, undo stack, IME state and the host's autosave session
   are the same before and after. After a toggle the editor gets focus back with its selection. A test asserts the
   same editor instance and DOM node across enter/exit, and that content typed just before the toggle is still there
   and emitted through `onChange`.
3. **Shortcut.** `focus_mode` = `⇧⌘↩` (`Shift+Mod+Enter`), registered by each mounted `FocusMode` in **page** scope
   with `allowInEditable: true`; it toggles. The registry runs only the **most recently registered** page handler of an
   id (`findLast`), so with several `FocusMode` on one page each registers through a small shared list and the handler
   it gives the registry picks the target: the `FocusMode` containing the focus, else the first mounted. Suspended
   while a modal is open (registry rule). While focus mode is on, `go.*`, `toggle_sidebar` and `new` (global handlers acting on
   the inert shell; `new` opens the toolbar's « + » menu) must do nothing, from the keys and from the native menu
   (`menu_action`) alike; `useModalOpen` cannot do that (it would suspend `focus_mode` itself and `⌘K`), so
   the registry gains a small suppression hook, `useSuppressedShortcuts(ids)`, used by `FocusMode`. Shown in the help sheet (group
   `page`) and in the entry button's tooltip. No native menu item in this feature (no host page yet; the menu item
   comes with the first page that hosts a long note).
4. **`Échap` exits** — only when the keystroke was not already used: not during an IME composition (`isComposing`),
   not when `defaultPrevented`, not while the slash menu, formatting toolbar, link popover or any editor portal is open
   (those close first; a second `Échap` exits). Handled on the focus layer, not in the global registry.
5. **Chrome.** Top bar: title (from the host), save status (the host's `SaveStatus`), exit button. It hides after the
   user starts typing and reappears on pointer movement near the top, on hover, or when keyboard focus enters it
   (`focus-within`): it is never unreachable by keyboard. Reduced motion: no fade or slide, instant show/hide; native
   full-screen animation is the system's (macOS honours its own Reduce Motion). Exact timings and copy:
   `design/ux-notes.md`.
6. **Accessibility (NFR-07).** Entry button and exit button are real buttons with French labels and the shortcut in
   their accessible description; entering and leaving are announced (« Mode concentration activé » / « … désactivé »,
   final copy by ux) through the editor's announcer (private to `RichTextEditor` today: it
   exposes an `announce` callback, e.g. through its ref, for `FocusMode`); reading column width in `ch`/`rem` so text size scales the measure;
   visible focus ring; contrast in light and dark.
7. **Status placement.** The host passes its save status to `FocusMode`, not to the editor: `FocusMode` shows it next
   to the entry button normally and in the top bar in focus mode (one element, one live region, never two).
8. **E2E host page.** `ui/e2e-pages/long-note.html` (+ `.tsx`): the product `FocusMode` + `RichTextEditor` variant
   `document` on the fixture, with an in-memory autosave stub, and the latency instrument exposed on `window`.
   Built only by `vite build --mode e2e` into `ui/dist-e2e/` (index + settings + this page); the e2e Tauri overlay points
   `frontendDist` there; the default (release) build keeps `forbidSpikeModules` over `ui/spike`, `ui/playground` and
   `ui/e2e-pages`, and the release verify step asserts the page is absent. The spec reaches it by navigating the main
   window to the page (same app origin, allowed by the navigation lock-down).
9. **Latency measurement.** `e2e/specs/editor-latency.e2e.ts`: load the page, enter focus mode, wait for the fixture to
   render **and for the native full-screen transition to settle** (`focus_fullscreen_changed`, or a timeout when the
   native call is refused), so the ~0.5 s animation and the resize do not pollute the first samples, then type 200 characters (French, accents included, through WebDriver key input) at the **middle** and at
   the **end** of the document. Per keystroke, in the page: `performance.mark` on `keydown`, end after the next painted
   frame (rAF + task), plus the processing time (as ADR-006). Report p50 / p95 / max per position, frame interval, the
   machine, and write `e2e/artifacts/editor-latency/results.json` (format in `api-contract.md` §3, reused by #118).
   Assert **p95 < 50 ms × `PERF_BUDGET_FACTOR`** (default 1; the CI `e2e` job sets it to the repo's CI factor, 5, as the
   DataTable perf test does). If WebDriver key input turns out not to reach the editor as trusted keystrokes, fall back
   to the spike's programmatic insertion and say so in the docs.
10. **Vitest smoke.** The fixture loads into `RichTextEditor` variant `document` in jsdom (inside `FocusMode`) without
    errors or console errors, renders its blocks, round-trips through `onChange` on a first edit; no timing assertion.
11. **Optimisations** only if profiling the e2e shows p95 ≥ 50 ms on the reference Mac (candidates: memoised custom
    inline content, lazy table rendering). Results and any optimisation are written to `docs/performance.md` (section
    « Saisie dans l'éditeur (#53) »; #118 extends the file). The reference-Mac p95 is recorded in the PR body.
12. **Data.** Fixture unchanged: generated text and fake names only (NFR-02). No document content in logs; the latency
    report holds numbers only.

## 4. Out of scope

`harvey-bench` and the nightly job (#118, reads the fixture path and `results.json`); editor blocks (#50); mentions and
dates (#51); a host page for notes (#77/#78) and its native menu item; regenerating the fixture.

## 5. Tasks (after approval)

| # | Node | Task | Depends on |
| --- | --- | --- | --- |
| 1 | ux | Focus mode flows, states, copy, timings, a11y; confirm or overturn decision 1 (native full screen). `design/ux-notes.md`. | — |
| 2 | ui | Hi-fi frames in Harvey.figcraft (light + dark): focus mode, entry button + tooltip, exit and hover-revealed chrome, reduced motion; exports + `design/ui-notes.md`. | 1 |
| 3 | back | `window_focus_fullscreen` command (main window only, remembers whether it entered full screen), capability, bindings; e2e build: `tauri.e2e.conf.json` → `ui/dist-e2e`, `build:app` script, release verify asserts no `e2e-pages`; CI `e2e` job sets `PERF_BUDGET_FACTOR` and uploads `editor-latency` artifacts; doc of the fixture path for #118. | — |
| 4 | front | `FocusMode` + entry button + top bar, `focus_mode` shortcut, `useSuppressedShortcuts` for `go.*` / `toggle_sidebar` / `new`, `focus_fullscreen_changed` listener (top bar layout), `formatChord` `Enter` → `↩`, `Échap`, announcements; e2e page, promoted latency instrument, `editor-latency.e2e.ts`; vitest (toggle, shortcut scoping, `Échap` rules, content/undo/autosave preserved, fixture smoke), coverage ≥ 90 %; `docs/performance.md` section. | 2, 3 |

The user (or lead, on the reference MacBook Air M1) runs `bun run --cwd e2e test -- --spec specs/editor-latency.e2e.ts`
before the PR; the p95 goes in the PR body.

## 6. Acceptance (from the issue)

- figcraft design produced and validated before implementation (tasks 1–2 merged before task 4 starts).
- Focus mode toggles via button and `⇧⌘↩`, `Échap` exits, content, caret, undo and autosave unaffected.
- Deterministic 50-page fixture and generator committed and validated in Rust (already true; kept green).
- E2E latency measurement exists; reference-Mac p95 < 50 ms documented in the PR; optimisations (if any) documented.
- `test-ui`, `lint-ui`, `test-rust`, `lint-rust`, `e2e` green; coverage ≥ 90 % on the new UI files.
