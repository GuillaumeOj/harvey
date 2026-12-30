# Spec: fix the editor latency E2E test

Spec refs: NFR-04 (editor input latency < 50 ms on a 50-page note), #53, ADR-005, ADR-006.

## 1. Problem

`e2e/specs/editor-latency.e2e.ts` fails on the user's Mac (Mac15,3, 60 Hz): paint p95 is 64 ms at the middle and 62 ms at
the end, for a 50 ms budget. No reference result was ever recorded: the results row of `docs/performance.md` still says
« to be run before the PR ».

## 2. Cause

**The test types faster than the screen refreshes, and counts the queue as latency.** `docs/performance.md` says the
characters are native macOS keystrokes « paced like typing instead of queued ». Neither is true:

- `tauri-plugin-wdio-webdriver` 1.5.1 implements send keys on a contenteditable as `document.execCommand('insertText')`
  run by `evaluateJavaScript`. There is no `keydown` (0 seen in 792 insertions); samples start at `beforeinput`.
- The command answers when the script returns, before any frame, and the spec sends the next character at once.

Measured in the real WKWebView on the user's Mac (diagnostic run of 2026-12-30, 99 insertions per row, p50 / p95 in ms):

| Position | Cadence | Later keys before the paint (p50) | Processing | Paint |
| --- | --- | --- | --- | --- |
| middle | none (today) | 2 | 10 / 26 | 57 / **112** |
| middle | 33 ms | 0 | 9 / 32 | 20 / **64** |
| middle | 60 ms | 0 | 8 / 27 | 14 / **32** |
| middle | 100 ms | 0 | 10 / 35 | 17 / **40** |
| end | none (today) | 2 | 9 / 17 | 37 / **53** |
| end | 33 ms | 0 | 8 / 26 | 15 / **31** |
| end | 60 ms | 0 | 9 / 32 | 13 / **36** |
| end | 100 ms | 0 | 13 / 38 | 19 / **43** |

Paced like typing, the editor meets the budget, with a thin margin (40 to 43 ms at 100 ms). The tail is in *processing*.

**Avoidable work per keystroke** (CPU profile in headless Chromium, a guide to JS cost only, not to WebKit timing):

- ~5 ms: `prosemirror-highlight` (a BlockNote dependency) rebuilds the decorations of every code block;
- ~2 ms: `RichTextEditor` serialises the whole document (`documentKey`, ~800 KB of JSON) on every `onChange`, which
  ADR-006 rules out (« never on each key »).

## 3. Decisions

1. **Type at a fixed cadence of 100 ms** (10 characters per second, a fast typist). Each character has a deadline 100 ms
   after the previous one, whatever the command took; a late one is sent at once and the schedule restarts from it. We
   take 100 ms and not 60 ms although 60 ms reads lower: it is the realistic speed.
   Each character also waits a random 0 to 16 ms, without moving its deadline: 100 ms is exactly 6 frames at 60 Hz, so a
   run without jitter would measure one point of the frame only (review finding; the table in §2 was taken without it).
2. **The budget does not move**: 50 ms, 200 characters, the same positions, `PERF_BUDGET_FACTOR` 1 locally and 5 in CI.
   No retry, no dropped samples.
3. **Report the queueing.** The recorder counts the samples during which another input arrived before their paint;
   `results.json` gains `cadenceMs` and `overlapping` (`api-contract.md`). Reported, not asserted.
4. **Stop serialising the document per keystroke.** `RichTextEditor` keeps the last document emitted or applied and
   compares by reference; it serialises both sides only when a different `value` object arrives. Behaviour is unchanged
   (an equal document stays a no-op). A scratch prototype passes the 574 editor tests; gain ~2 ms at p95 in Chromium.
5. **Leave the decoration rebuild alone.** The first acceptance run missed the budget, so it was tested in the real app
   (§7): the step takes 1 ms there, and removing the rebuild changes nothing.
6. **Correct the docs**: `docs/performance.md` (what an input is, where a sample starts, cadence, results), the comments
   of the spec and recorder, and the « native key input » claim of ADR-005 and its evidence file. Say plainly what is not
   covered: WebKit's native key path, and handlers that listen to `keydown`.
7. **Spell checking stays on in the app and is off in the budgeted measure** (user decision, 2026-12-30, option A of §7).
   Each position is measured twice: with `spellcheck="false"`, asserted against 50 ms; then with it on, as in the app,
   reported in `results.json` and the docs but not asserted. Only the e2e page sets the attribute, on its own editor.
   `ui/src/` does not change, and the spec checks that the product editor has spell checking on before touching it.

## 4. Tasks (after approval)

| # | Node | Task | Files |
| --- | --- | --- | --- |
| 1 | back | Cadence, overlap count, results format, docs and ADR corrections (decisions 1, 2, 3, 6) | `e2e/`, `ui/e2e-pages/latency/`, `docs/` |
| 2 | front | Compare documents by reference (decision 4), with a test that typing serialises nothing | `ui/src/components/editor/` |
| 3 | back | Spell check off in the budgeted measure, on in a reported one; docs (decision 7), after the first acceptance run | `e2e/`, `ui/e2e-pages/latency/`, `docs/` |

Tasks 1 and 2 touch different files and run in parallel; each node reviews the other's work.

## 5. Acceptance

- `test-ui`, `lint-ui` and the e2e typecheck pass; new recorder and editor behaviour is tested.
- **The user runs the acceptance on the desktop** (no agent sandbox can open the app window), from the integration
  worktree: `build:app`, then the latency spec 3 times. Both positions pass with factor 1 every time. The numbers go in
  `docs/performance.md` and the PR body.
- The NFR-04 reference machine is a MacBook Air M1 and the user's Mac is an M3: its result does not prove NFR-04 on the
  M1. The docs keep that row open.

## 6. Out of scope

Native key input for the e2e driver, the decoration rebuild (decision 5), `harvey-bench` (#118).

## 7. After the first acceptance run (2026-12-30)

Three runs on the user's Mac (Mac15,3, on power, Low Power Mode off, 60 Hz), 200 characters per position, paint p95:
43 / 42 ms, 48 / **55** ms, 46 / 39 ms (middle / end). One of six misses, so the test was still unreliable.

Two diagnostics on the same build, 200 characters per row:

- **The highlighter is not the cause.** Paint p95 43 to 44 ms as is, 39 to 44 ms with the decorations mapped.
- **The native spell check is.** WebKit checks the text when a space or a comma ends a word, inside its own insertion
  (`beforeinput` to `input`, no page code). A bare `contenteditable` without our editor shows the same cost.

| Field | Spell check | WebKit insertion, end of word p50 / p95 | Other keys p50 / p95 | Paint p95 |
| --- | --- | --- | --- | --- |
| editor, middle | on | 28 / 57 and 29 / 52 ms | 2 / 5 ms | **52** and **52** ms |
| editor, middle | off | 2 / 5 and 2 / 7 ms | 2 / 4 ms | **23** and **23** ms |
| bare field | on | 29 / 53 ms | 1 / 2 ms | 41 ms |
| bare field | off | 1 / 2 ms | 1 / 1 ms | 4 ms |

Options put to the user: A, off in the budgeted measure only (chosen); B, off in the app, which loses the underlining of
mistakes; C, a separate higher budget for the keys that end a word. Known cost of A: users still get slower word endings,
and the test does not fail if macOS gets slower there.
