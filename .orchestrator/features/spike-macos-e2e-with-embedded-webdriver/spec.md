# Spec — Spike: macOS e2e with embedded WebDriver, WebdriverIO harness and `e2e` CI job (#28)

Spec refs: SPEC §11 (E2E row, critical paths 1–10), §12.3 (`e2e` job), §6.5 (`HARVEY_DATA_DIR`, device-local
settings), §6.10 (hardening), §15 Q11, §14 M0. Depends on #19 (closed: `harvey-app`, `app_info`, `main` window).

## 0. Base branch

The integration branch was cut from a stale local `main` (`da1e6a6`, no app crate). Before any task starts, the lead
brings `origin/main` in (`bdbce00` or later: `harvey-app`, `ui/`, `scripts/release/`, `docs/adr/`, `ci.yml` with
`build-macos`). All paths below refer to that tree.

Facts on `origin/main` the work builds on:

- Identifiers: release `com.harvey`, dev overlay `tauri.dev.conf.json` → `com.harvey.dev`. `BuildChannel` is `Dev`
  when the identifier ends with `.dev`. `run()` refuses to start a debug build whose identifier is not `.dev`.
- Release pipeline step `scripts/release/40-verify.sh` check 6 already fails on `tauri` feature `devtools`, on any
  crate whose name contains `webdriver` in `cargo tree`, and on the string `webdriver` in the main binary.
- `ci.yml` holds only `build-macos`; feature #21 (in flight, other team) adds the lint/test jobs to the same file.
- `ui/src/App.tsx`: `<h1>Harvey</h1>`, placeholder paragraphs, `role="status"` line with `Version x.y.z · dev`, a
  "Commencer" button. No `data-testid` yet.
- No code reads `HARVEY_DATA_DIR` yet (#31). Device-local settings dir has no override yet.

## 1. Goal

Prove (or disprove) that WebdriverIO can drive the **real WKWebView** of a test-only Harvey build on macOS through a
WebDriver server embedded in the app, and ship the harness, one smoke spec and the `e2e` CI job that the later
"E2E: …" issues (#61, #68, #76, #83, #110, #124, #128) plug their specs into. Record the decision in ADR-005 (closes
§15 Q11).

## 2. Decisions taken in this spec

1. **Plugin choice is evidence-driven.** The backend evaluates every Tauri 2 community plugin that exposes a W3C
   WebDriver endpoint from inside the app on macOS. Hard requirements: published on **crates.io** (no git deps,
   `cargo-deny` sources rule), licence MIT/Apache-2.0/BSD-compatible, works with `tauri =2.12.7`, needs **no account,
   API key or secret** (so CrabNebula's hosted/commercial macOS driver is out unless it meets this), listens on
   **loopback only**. Record for each: name, exact version, licence, last release / maintenance signal, W3C command
   matrix on WKWebView (below). Pin the chosen crate (and any npm companion) exactly.
2. **W3C command matrix to verify** (each: works / partial / not supported, with notes): new session against the
   running app, find element (css, xpath if offered, by text/aria if offered), click, element text/attribute/displayed,
   send keys incl. accented text `« Éléonore Dupré-Çà, cœur »` (no IME), clear, execute script (sync and async),
   get title, page screenshot, element screenshot, window handles / switch window with **two webview windows**
   (settings window and tray popover will need it; verified on a throwaway second window, not merged), delete session,
   behaviour when the app quits.
3. **Cargo feature `e2e` on `harvey-app`**, optional dependency on the chosen plugin, registered in `run()` only under
   `#[cfg(feature = "e2e")]`. `e2e` also implies `fake-platform` (no real EventKit/Keychain/login item, ever) and
   embeds the built frontend (`tauri/custom-protocol`), so the test build never needs Vite.
4. **Dedicated e2e identity**: overlay `crates/harvey-app/tauri.e2e.conf.json`, identifier `com.harvey.e2e.dev`,
   productName `Harvey E2E`, window title **"Harvey"** (the smoke spec asserts it). Ends with `.dev`, so the existing
   dev guard and `BuildChannel::Dev` hold, and its WebKit/Application Support paths never collide with dev or release.
5. **Impossible to ship** — three independent guards, all tested:
   - compile time: `compile_error!` when `feature = "e2e"` and `not(debug_assertions)` (the e2e build is debug only);
   - build script: `build.rs` fails when `CARGO_FEATURE_E2E` is set and the effective identifier is not
     `com.harvey.e2e.dev`, or the profile is `release`; message names the command to use instead;
   - release pipeline: `40-verify.sh` check 6 also asserts `harvey-app` feature `e2e` is absent from
     `cargo tree -e features` and that the chosen plugin's crate name (if it does not contain `webdriver`) is absent
     from the graph and the binary strings.
   - plus a runtime check: with `e2e`, `run()` exits unless the identifier is `com.harvey.e2e.dev`.
   The plain command `bun run --cwd ui build && cargo build -p harvey-app --features e2e,fake-platform --locked`
   must produce the test app (the backend decides how the e2e identifier reaches `tauri::generate_context!`, e.g.
   `build.rs` injecting the overlay via `TAURI_CONFIG`; documented in the contract).
6. **Hermetic runs**: one app process per spec file, each with a fresh temp `HARVEY_DATA_DIR` and
   `HARVEY_LOCAL_DIR` (new name, device-local settings dir override, read by #31 later) under the OS temp dir,
   deleted after a passing run, kept (and uploaded) after a failing one. A fresh free loopback port per process.
   No reliance on spec order.
7. **Selectors**: by accessible role + name, label, or `data-testid` (kebab-case, `<area>-<thing>`). Never CSS
   classes or DOM structure. `ui/src/App.tsx` gets `data-testid="app-info"` on the status line (the only one needed).
8. **Fallback** (`tauri-driver` + WebKitGTK on `ubuntu`, `fake-platform`, same specs) is documented in ADR-005; it is
   **implemented only if** the macOS path fails the matrix's must-haves (new session, find, click, text, send keys,
   execute script, screenshot). That call is made by the lead at the end of task 1, and becomes a new task.
9. **CI job `e2e`**: `runs-on: macos-15`, SHA-pinned actions, `persist-credentials: false`, no secrets,
   `rust-cache` keyed separately from `build-macos`, timeout ≤ 30 min. Steps: bun install (frozen), toolchain,
   `bun run --cwd e2e build:app`, `bun run --cwd e2e test`, upload `e2e/artifacts/**` (screenshots, app stderr/stdout,
   wdio logs, kept data dirs) **on failure**, retention 5 days. Added as its own job block so the merge with #21's
   jobs in the same file stays trivial.

## 3. Deliverables

| Path | Owner | What |
| --- | --- | --- |
| `crates/harvey-app/Cargo.toml`, `build.rs`, `src/lib.rs` (+ `src/e2e.rs` if useful), `tauri.e2e.conf.json` | back | `e2e` feature, plugin registration, guards, Rust tests of the guard logic |
| `Cargo.toml` (workspace dep pin), `Cargo.lock` | back | exact pin |
| `scripts/release/40-verify.sh`, `scripts/release/README.md` | back | check 6 extended |
| `docs/adr/evidence/005-e2e/plugin-evaluation.md` | back | candidates table + W3C matrix with evidence |
| `package.json` (workspaces += `e2e`), `bun.lock` | front | |
| `e2e/package.json`, `tsconfig.json`, `wdio.conf.ts`, `support/app.ts`, `support/selectors.ts`, `specs/smoke.e2e.ts`, `specs/driver.e2e.ts`, `.gitignore` (`artifacts/`) | front | harness, smoke spec, driver-capability regression spec |
| `ui/src/App.tsx` (+ test) | front | `data-testid="app-info"` |
| `docs/testing-e2e.md` | front | run locally, add a spec, selector rules, debugging failures |
| `.github/workflows/ci.yml` (`e2e` job) | back | |
| `docs/adr/005-macos-e2e.md`, `docs/adr/README.md` index row, `docs/SPEC.md` §15 Q11 marked resolved → ADR-005 | back | |

`driver.e2e.ts` keeps the matrix reproducible: it injects a text input with execute script, types the accented
string, reads it back, takes an element screenshot. It runs in CI so a plugin upgrade that breaks a command fails.

## 4. Harness behaviour (`e2e/`)

- Bun workspace member `@harvey/e2e`, private, exact-pinned `@wdio/*` + `webdriverio` + `typescript` + `@types/node`
  (and the plugin's npm companion if it has one). TypeScript strict, `tsc --noEmit` script, covered by root Biome.
- `wdio.conf.ts`: no browser driver service; `onWorkerStart`/`beforeSession` (or a custom launcher) starts the test
  binary per spec file via `support/app.ts`, sets `HARVEY_DATA_DIR`, `HARVEY_LOCAL_DIR`, the WebDriver port env the
  plugin reads, polls `GET /status` until ready (timeout 60 s, clear error with the stderr tail), and kills the app
  after the spec. `afterTest` on failure: page screenshot → `e2e/artifacts/<spec>/<test>.png`; app stdout/stderr always
  captured to `e2e/artifacts/<spec>/app.log`. `maxInstances: 1` (one WKWebView app at a time on the runner).
- Binary path: from the contract (`target/debug/harvey-app`), overridable with `HARVEY_E2E_APP`.
- Scripts: `build:app` (ui build + cargo build with the e2e features), `test` (wdio run), `typecheck`.
- `support/selectors.ts`: `byRole(role, name)`, `byTestId(id)`, `byLabel(text)` helpers; the convention is written
  at the top of the file and in `docs/testing-e2e.md`.
- Hermeticity check (acceptance "no file written outside it"): the smoke spec run is followed by a check that no new
  file appears under `~/Library/Application Support/com.harvey.e2e.dev`, `~/Library/Caches/com.harvey.e2e.dev`,
  `~/Library/WebKit/com.harvey.e2e.dev` beyond what the ADR documents (WKWebView may create an empty container even
  with `incognito`); findings go in ADR-005.

## 5. Smoke spec (`e2e/specs/smoke.e2e.ts`)

Main window opens; `browser.getTitle()` is "Harvey"; heading level 1 "Harvey" visible; placeholder paragraph
« Votre cabinet, vos dossiers, votre temps — au même endroit. » visible; `app-info` shows `Version <semver> · dev`;
button « Commencer » visible. Target runtime: under 60 s on CI excluding the build; measured and written in ADR-005.

## 6. ADR-005 content

Status Accepted (or Rejected for the macOS path + Accepted fallback). Context; Decision; plugin table and W3C matrix
(link to evidence); limitations not drivable → manual checklist (native menus, tray icon/menu, native file pickers,
drag from Finder, EventKit/TCC prompts, notifications, login item); security of the test build (loopback port, three
guards); runtime of the smoke spec (local + CI) and build time cold/cached; how a later "E2E: …" issue adds a spec
(file naming `e2e/specs/<area>.e2e.ts`, selectors, own data dir, fixtures via IPC/fake-platform not via UI where
possible, how to reach a second window); alternatives (CrabNebula driver, `tauri-driver` Linux, Playwright on Vite
dev server — rejected: not the real WKWebView); open questions.

## 7. Acceptance criteria (from #28, made checkable)

- [ ] `bun run --cwd ui build && cargo build -p harvey-app --features e2e,fake-platform --locked` produces
      `target/debug/harvey-app` exposing WebDriver on loopback.
- [ ] `cargo build -p harvey-app --release --features e2e` fails; an e2e build with another identifier fails; Rust
      tests cover the guard logic.
- [ ] `40-verify.sh` fails on a bundle built with `e2e` (shown once locally, output in the PR) and passes on the
      normal release build.
- [ ] `bun run --cwd e2e test` passes locally on macOS (smoke + driver specs).
- [ ] `e2e` CI job green on `macos-15`; failure artifacts configured (shown once by a deliberately failing commit
      that is reverted, or by an `if: failure()` dry-run note in the ADR).
- [ ] Each spec runs with its own temp `HARVEY_DATA_DIR`; hermeticity check result recorded.
- [ ] ADR-005 merged with decision, matrix, limitations, runtimes and how-to; `docs/testing-e2e.md`; §15 Q11 resolved.
- [ ] `deps-exact`, Biome, `tsc`, clippy (`--all-features` must still compile: `e2e` in debug only, so clippy's
      default debug profile is fine), markdownlint pass.

## 8. Risks

- **No viable crates.io plugin** → fallback task (Linux `tauri-driver`), ADR says so.
- **Sandboxed agents cannot launch a GUI app or bind ports**: members request `local_ports` sandbox access; if a GUI
  launch is still impossible, the lead asks the user to run `bun run --cwd e2e test` once and paste the output.
- **`ci.yml` conflict with #21**: own job block; whoever merges second resolves.
- `--all-features` clippy/test runs in other jobs now include `e2e`: must compile on Linux too (plugin may be
  macOS-only → `cfg(target_os)` gating or the guard tolerates Linux check builds).

## 9. Team plan

No design work: `ui` and `ux` have no task. Tasks:

1. **back** (opus, plan first) — plugin evaluation + evidence; `e2e` feature, overlay, guards, tests; `40-verify.sh`.
   Publishes the contract values (binary path, port env var, readiness endpoint) in `api-contract.md` if they differ.
2. **front** (depends 1) — `e2e/` harness, smoke + driver specs, `data-testid`, root workspace, `docs/testing-e2e.md`;
   runs the suite locally and reports runtimes.
3. **back** (depends 2) — `e2e` CI job, ADR-005, ADR index, SPEC §15 Q11.
4. *(only if needed)* fallback on Linux.
