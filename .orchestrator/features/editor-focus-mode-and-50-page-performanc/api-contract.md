# API contract — Editor focus mode and latency e2e (#53)

Between `back` (Rust, Tauri config, CI) and `front` (UI, e2e specs). Anything not written here is the owner's choice.

## 1. Command `window_focus_fullscreen`

Typed Tauri command (specta, bindings regenerated in `ui/src/bindings.ts`), granted to the **main** window only
(`capabilities/main.json`: `allow-window-focus-fullscreen`; no `core:window:*` permission is added).

```ts
// specta passes the Rust parameter positionally, like every other command of `bindings.ts`
commands.windowFocusFullscreen(enter: boolean): Promise<Result<{ fullscreen: boolean, transition: boolean }, AppError>>
```

The memory is one flag per window, `enteredByFocus`, decided by the **first** `enter: true` of a focus-mode session:

- `enter: true`: if `enteredByFocus` is already set, changes nothing (a repeated call, e.g. a React effect run twice,
  must not overwrite it). Else, if the window is not in native full screen (nor entering it), puts it in full screen and
  sets `enteredByFocus`; if it already is, changes nothing and leaves `enteredByFocus` unset.
- `enter: false`: if `enteredByFocus` is set, requests leaving full screen and clears the flag. The decision rests on
  the flag, **not** on the live `is_fullscreen` (on macOS that is `false` during the ~0.5 s entering animation, so an
  exit right after an enter would otherwise leave the window stuck in full screen). Flag unset → changes nothing.
- Requests are serialised per window, last write wins; the command never waits for the system animation.
- Returns the full-screen state the window is in or heading to after the call (not guaranteed settled). Idempotent;
  never errors on "already in that state". The UI must not read it as the settled state: see the event below.
- The flag is cleared when Rust observes the window **leaving** full screen by other means (green button, `⌃⌘F`), so
  the later `enter: false` does not try to leave; a full screen the user enters by themselves never sets it.
- Event `focus_fullscreen_changed` (typed, payload `{ fullscreen: boolean }`), emitted to the `main` window each time
  its native full-screen state settles (entered or left, whoever caused it). `core:event:allow-listen` is already
  granted; this is how the UI switches the top bar between the in-full-screen and the traffic-lights layouts without a
  `core:window:*` permission. It also tells the e2e spec when the transition is over. No event fires when nothing
  changes (e.g. `enter: true` on a window the user already put in full screen), so the UI takes the `fullscreen` value
  returned by `enter: true` as the **initial** top-bar layout and lets the events correct it; only the « transition
  settled » signal must come from the event. **Timeout rule (lead):** the result is
  `{ fullscreen: boolean, transition: boolean }`; `transition` is `true` when this call asked macOS to enter or leave
  full screen (`false` when nothing was requested: already in that state, flag already set, flag unset on exit). When
  `enter: true` returned `transition: true` and no `focus_fullscreen_changed` arrives within **2 s**, the UI assumes the
  request was refused and switches to the fallback (traffic-lights) layout; a later event still corrects it. The e2e
  spec uses the same rule (wait for the event only when `transition` is true).
- Called from another window than `main` → refused by the capability. Window gone / platform error → `AppError`
  (`Internal`); the UI ignores it (fallback layout) and logs only the error kind.
- The memory is per window and reset when the window closes.

## 2. E2E build and host page

- `bun run --cwd ui build --mode e2e` writes `ui/dist-e2e/` with the inputs `index.html`, `settings.html` and
  `e2e-pages/long-note.html`. In that mode `forbidSpikeModules` still forbids `ui/spike` and `ui/playground`; the
  default build also forbids `ui/e2e-pages`. `ui/dist-e2e/` is git-ignored (`.gitignore` gets `dist-e2e/`, back).
- `crates/harvey-app/tauri.e2e.conf.json`: `build.frontendDist` = `../../ui/dist-e2e`. `e2e/package.json` `build:app`
  builds the UI with `--mode e2e` before cargo (and no longer builds `ui/dist`).
- The e2e build script still looks at `ui/dist`: `crates/harvey-app/build.rs` (`rerun-if-changed` and the
  `placeholder` test on `../../ui/dist/index.html`) and `src/e2e_config.rs` (`e2e_inline_config` merges the placeholder
  `frontendDist` **over** the overlay, and its doc comment and tests say `ui/dist`). Back moves all of them to
  `ui/dist-e2e/index.html`, otherwise the e2e app, whose `ui/dist` is absent, shows the « UI not built » placeholder
  and every spec fails. `docs/testing-e2e.md` (« embedded `ui/dist` », « CI uploads it on failure ») is updated too.
- `scripts/release/40-verify.sh` fails if the release bundle contains `e2e-pages` or `long-note` assets.
- Ownership: **front** owns `ui/e2e-pages/`, `e2e/specs/editor-latency.e2e.ts` and `ui/vite.config.ts` (mode `e2e`
  input set and guards); **back** owns the Tauri overlay, the `build:app` script, the release verify step and
  `.github/workflows/ci.yml`.
- Page contract for the spec (front implements, spec relies on):
  - URL: `tauri://localhost/e2e-pages/long-note.html` (spec navigates the main window there).
  - `window.__harveyLatency`: `{ ready(): Promise<{ blocks: number }>, start(position: "middle" | "end"): void,
    stop(): LatencyReport, frameInterval(): Promise<{ p50: number, p95: number }> }`.
  - Focus mode entry by the real button (`byRole("button", "<label from ux-notes>")`).

## 3. `e2e/artifacts/editor-latency/results.json`

```json
{
  "schema": 1,
  "fixture": "ui/tests/fixtures/long-note-50p.json",
  "blocks": 2275,
  "machine": { "platform": "macOS", "model": "string or null", "ci": false },
  "budgetMs": 50,
  "budgetFactor": 1,
  "frameIntervalMs": { "p50": 0, "p95": 0 },
  "positions": {
    "middle": { "samples": 200, "processing": { "p50": 0, "p95": 0, "max": 0 }, "paint": { "p50": 0, "p95": 0, "max": 0 } },
    "end":    { "samples": 200, "processing": { "p50": 0, "p95": 0, "max": 0 }, "paint": { "p50": 0, "p95": 0, "max": 0 } }
  }
}
```

Numbers in ms. The assertion is `paint.p95 < budgetMs × budgetFactor` per position. No document content in the file.

## 4. CI

- `e2e` job: `PERF_BUDGET_FACTOR: "5"` in the env of the « Run the e2e specs » step. The artifacts upload step covers `e2e/artifacts/**` but runs
  `if: failure()` today: back changes it to `if: always()` so `editor-latency/results.json` is uploaded on success too
  and CI numbers are visible.
- The fixture path `ui/tests/fixtures/long-note-50p.json` is the single source for Rust tests and #118; documented in
  `docs/testing-e2e.md` (and `docs/performance.md` by front).
