# API contract — Editor focus mode and latency e2e (#53)

Between `back` (Rust, Tauri config, CI) and `front` (UI, e2e specs). Anything not written here is the owner's choice.

## 1. Command `window_focus_fullscreen`

Typed Tauri command (specta, bindings regenerated in `ui/src/bindings.ts`), granted to the **main** window only
(`capabilities/main.json`: `allow-window-focus-fullscreen`; no `core:window:*` permission is added).

```ts
commands.windowFocusFullscreen({ enter: boolean }): Promise<Result<{ fullscreen: boolean }, AppError>>
```

- `enter: true`: if the calling window is not in native full screen, puts it in full screen and remembers that focus
  mode did; if it already is, changes nothing and remembers that focus mode did **not**.
- `enter: false`: leaves full screen only if focus mode entered it and the window is still in full screen; forgets.
- Returns the window's full-screen state after the call. Idempotent; never errors on "already in that state".
- Called from another window than `main` → refused by the capability. Window gone / platform error → `AppError`
  (`Internal`); the UI ignores it (fallback layout) and logs only the error kind.
- The memory is per window and reset when the window closes.

## 2. E2E build and host page

- `bun run --cwd ui build --mode e2e` writes `ui/dist-e2e/` with the inputs `index.html`, `settings.html` and
  `e2e-pages/long-note.html`. In that mode `forbidSpikeModules` still forbids `ui/spike` and `ui/playground`; the
  default build also forbids `ui/e2e-pages`. `ui/dist-e2e/` is git-ignored.
- `crates/harvey-app/tauri.e2e.conf.json`: `build.frontendDist` = `../../ui/dist-e2e`. `e2e/package.json` `build:app`
  builds the UI with `--mode e2e` before cargo.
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
  "blocks": 2270,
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

- `e2e` job: `PERF_BUDGET_FACTOR: "5"` in the env of the « Run the e2e specs » step; artifacts upload already covers
  `e2e/artifacts/**` (keep `editor-latency/results.json` uploaded on success too, `if: always()`, so CI numbers are
  visible).
- The fixture path `ui/tests/fixtures/long-note-50p.json` is the single source for Rust tests and #118; documented in
  `docs/testing-e2e.md` (and `docs/performance.md` by front).
