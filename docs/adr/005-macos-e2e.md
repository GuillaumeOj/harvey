# ADR-005: macOS end-to-end tests with an embedded WebDriver

- Status: Accepted
- Date: 2026-11-30
- Spec refs: §11 (E2E row, critical paths 1–10), §12.3 (`e2e` job), §6.5 (`HARVEY_DATA_DIR`), §6.10 (hardening),
  §14 M0, §15 Q11
- Related issues: #28 (this spike), #61, #68, #76, #83, #110, #124, #128 (the "E2E: …" issues that add specs), #31
  (`HARVEY_DATA_DIR` / `HARVEY_LOCAL_DIR`)

## Context

The spec asks for end-to-end tests on the real WKWebView, in CI, with specs added by later issues. Tauri's own
`tauri-driver` does not support macOS (no WKWebView driver), so the question (§15 Q11) was whether a WebDriver server
embedded in the app itself, enabled only by a test cargo feature, is viable on macOS, and how to make sure that
server can never ship.

## Decision

- WebdriverIO drives a **test-only debug build** of `harvey-app` that embeds the W3C WebDriver server of
  **`tauri-plugin-wdio-webdriver` =1.5.1** (MIT, crates.io, pinned exactly in the workspace `Cargo.toml`). The
  harness talks to it as a plain remote (`127.0.0.1`, `path: "/"`); the plugin's npm companion is not used.
- The test build is the cargo feature `e2e` on `harvey-app`. It implies `fake-platform` (no real EventKit, Keychain
  or login item) and `tauri/custom-protocol` (the built `ui/dist-e2e` is embedded, no Vite server). It has its own
  identity: identifier `com.harvey.e2e.dev`, product name `Harvey E2E`, window title `Harvey`, set by
  `crates/harvey-app/tauri.e2e.conf.json`, which `build.rs` merges into `TAURI_CONFIG`. Command:
  `bun run --cwd e2e build:app`, i.e. `bun run --cwd ui build --mode e2e && cargo build -p harvey-app --features e2e,fake-platform --locked --target-dir target/e2e`.
- Harness in `e2e/` (`@harvey/e2e`, WebdriverIO + Mocha): one app process per spec file, each with fresh temp
  `HARVEY_DATA_DIR`, `HARVEY_LOCAL_DIR` and backup folder and a free loopback port, readiness polled on `GET /status`. Details and
  commands: [`docs/testing-e2e.md`](../testing-e2e.md).
- CI: the `e2e` job in `.github/workflows/ci.yml` (`macos-15`, 30 min limit, SHA-pinned actions, no secret, own
  `rust-cache` key), once the Ubuntu jobs and the Rust tests are green ([`docs/ci.md`](../ci.md#job-order)). It builds the test app, runs every spec, and uploads `e2e/artifacts/**` on every run
  (5 days). A failing spec file is retried once, in CI only.
- Specs: `smoke.e2e.ts` (main window, title, heading, placeholder, version line, button) and `driver.e2e.ts`
  (the W3C matrix below, kept as a regression check: a plugin upgrade that breaks a command fails CI).

### Plugin choice

Evidence: [`evidence/005-e2e/plugin-evaluation.md`](evidence/005-e2e/plugin-evaluation.md). Seven candidates were read
against the hard requirements (crates.io, permissive licence, `tauri =2.12.7`, no account or key, loopback only).
`tauri-plugin-wdio-webdriver` won on maintenance (WebdriverIO org, monthly releases), native key input on macOS
(accented text) and `callAsyncJavaScript` for async scripts. Runner-up: `tauri-plugin-webdriver` 0.2.4 (upstream of
the same lineage). Out: CrabNebula's `tauri-plugin-automation` (needs its commercial, account-based driver and grants
a capability to remote origins), the custom-API automation plugin, Playwright's plugin (not WebDriver).

**Correction (2026-12-30):** the chosen plugin has no native key input: typing in the e2e specs goes through JavaScript,
so WebKit's native key path and `keydown` handlers are not exercised. The choice is unchanged (it rested also on
maintenance and `callAsyncJavaScript`). Detail in the
[evidence file](evidence/005-e2e/plugin-evaluation.md).

### W3C matrix summary

All commands of the must-have set (new session, find element, click, text, send keys, execute script, screenshot)
are implemented by the plugin. Also implemented: xpath, link text, tag name, attribute / property / displayed /
enabled / rect / css, clear, async script, title, element screenshot, window handles and switching (handle = Tauri
window label), navigate, delete session. **Not supported:** `POST /window/new` (windows are opened by the app); no
server-side "by text" / "by aria" strategy (WebdriverIO builds them on xpath and execute). The full table, source
column and live column are in the evidence file; the live results are reproduced by
`docs/adr/evidence/005-e2e/w3c-matrix.sh` and by `driver.e2e.ts`.

### Not drivable: manual checklist

The driver sees only the web content. These stay on the manual release checklist (§11, Manual row):

- native menus (application menu, context menus);
- the menu bar tray icon and its menu;
- native file pickers and save panels. The test build opens none for the backup folder and the recovery key file
  (`HARVEY_E2E_PICK_PATH`), nor for a restore or an export (`HARVEY_FAKE_*`), so the screens behind them can be tested;
  the panels themselves stay manual;
- drag from Finder;
- EventKit and other TCC prompts (permissions);
- notifications;
- the login item.

Their logic is covered below the UI (Rust tests, `fake-platform`); only the native surface is manual.

### Security of the test build

The embedded server is arbitrary script execution in the webview, so it must never reach a user. It listens on
`127.0.0.1` only (hard-coded in the plugin, port from `TAURI_WEBDRIVER_PORT`) and carries no authentication: any local
process can drive the test app, which is acceptable only because it is a debug binary with `fake-platform` and a
temp data dir, run on developer machines and CI. Four independent guards keep it out of releases:

| # | Guard | Where | Fails when |
| --- | --- | --- | --- |
| 1 | Compile time | `compile_error!` in `crates/harvey-app/src/lib.rs` | `feature = "e2e"` and `not(debug_assertions)` |
| 2 | Build script | `crates/harvey-app/build.rs` + `src/e2e_guard.rs` (Rust-tested) | `e2e` with the `release` profile, or an effective identifier other than `com.harvey.e2e.dev` (an outside `TAURI_CONFIG` / `--config` is merged then checked) |
| 3 | Runtime | `run()` in `lib.rs`, same `check_e2e_identifier` | an `e2e` binary whose identifier is not `com.harvey.e2e.dev`: exits before any window |
| 4 | Release pipeline | `scripts/release/40-verify.sh` check 6 | `harvey-app` feature `e2e` in `cargo tree -e features`, any `webdriver` crate in the graph, `webdriver` or the e2e identifier in the main binary's strings |

Guard 4 matches on the string `webdriver`: if the plugin is ever replaced by a crate whose name lacks it, extend check
6 (the script says so). The CI job has no secret and a read-only `GITHUB_TOKEN`; the release workflow is separate and
never builds with `e2e`.

### Runtimes

Smoke spec target: under 60 s on CI, excluding the build.

| | Local (macOS, Apple Silicon) | CI (`macos-15`) |
| --- | --- | --- |
| Smoke + driver suite | **PENDING LIVE RUN** (local suite not run yet) | **PENDING LIVE RUN** (first green `e2e` job) |
| `build:app`, cold cache | 1 m 07 s | **PENDING LIVE RUN** |
| `build:app`, cached | **PENDING LIVE RUN** | **PENDING LIVE RUN** |

### Hermeticity findings

Each spec file gets its own temp `HARVEY_DATA_DIR`, `HARVEY_LOCAL_DIR` and backup folder, deleted after a passing spec
and copied to `e2e/artifacts/<spec>/data/` after a failing one. The app resolves its folders from the first two, and the
**hermeticity report** printed after the suite lists every new path
under `~/Library/{Application Support,Caches,WebKit}/com.harvey.e2e.dev`. The main window is `incognito`, but WKWebView
may still create its container folder.

**PENDING LIVE RUN:** the list of new paths observed after the suite.

Known limitation (accepted): if the WebDriver session never opens on an app that is ready, the harness's temp data dirs
stay in `$TMPDIR`; they are not copied to `e2e/artifacts`. Nothing in them is sensitive (they hold invented data only).
An app that is never ready has its dirs copied, then deleted.

### How a later "E2E: …" issue adds a spec

1. Create `e2e/specs/<area>.e2e.ts` (`settings`, `tray`, `matters`, …). No registration: the config globs `specs/`.
2. Select by role and name (`byRole`), label (`byLabel`) or `data-testid` (`byTestId`, kebab-case `<area>-<thing>`),
   from `e2e/support/selectors.ts`. Never by CSS class or DOM structure. Add a `data-testid` only when role and name
   are not enough, and list it in the issue.
3. Rely on nothing outside the file: it has its own process and data dir. Do not depend on spec order.
4. Prepare fixtures through IPC or `fake-platform`, not by clicking through the UI, when possible.
5. A second window (settings, tray popover) is a second handle named after its Tauri label:
   `await browser.switchToWindow("settings")`. The app opens it (a menu or button click in the main window, or an IPC
   call); the driver cannot create one. The session starts on `main` through
   `wdio:tauriServiceOptions.windowLabel`.
6. Keep `driver.e2e.ts` green; run `bun run --cwd e2e test` locally before the PR.

### Linux `tauri-driver` fallback (documented, not implemented)

`tauri-driver` + WebKitGTK on `ubuntu-latest`, `fake-platform`, the same specs, would not need the embedded plugin.
It was **not** needed: the macOS path passes the must-have matrix. Switch to it if, after a plugin upgrade or a macOS
runner image change, the must-have commands stop working on `macos-15` and no fix lands within a sprint, or if the
macOS runner minutes become the bottleneck. Cost of the switch: a Linux CI job and `apt` WebKitGTK/Xvfb setup,
`tauri-driver` as a harness service instead of the embedded server, and the loss of the real WKWebView (WebKitGTK
differs: fonts, `-webkit-` features, input handling), which is why macOS stays the primary path.

## Consequences (positive / negative / follow-ups)

- Positive: the real WKWebView is tested in CI by the same WebdriverIO API as any web project; no secret, no hosted
  service, no account; a plugin regression is caught by `driver.e2e.ts`.
- Positive: a dedicated identity keeps WebKit and Application Support state apart from dev and release builds.
- Negative: the e2e job needs a macOS runner (slower and costlier than Linux) and a GUI session: it does not run in a
  sandboxed shell or over plain SSH.
- Negative: the test build has its own cargo profile output (its own target dir `target/e2e`, feature set `e2e`): a second cold build
  and cache. Clippy and tests with `--all-features` also compile the `e2e` feature, in debug only.
- Negative: native surfaces stay manual (list above).
- Follow-ups: the "E2E: …" issues add specs; the lead fills the pending-live-run
  lines above.

## Alternatives considered

- **CrabNebula WebDriver for macOS** (`tauri-plugin-automation` + its driver): needs an account and a commercial
  licence on macOS, and grants a capability to remote origins. Rejected (spec: no account, no secret).
- **`tauri-plugin-webdriver` 0.2.4** (upstream): meets the requirements, but no native key input module (see the
  correction of 2026-12-30: the chosen plugin has none either) and no async evaluation channel. Kept as the runner-up.
- **`tauri-wd`, `tauri-plugin-webdriver-automation`, `tauri-plugin-playwright`**: low adoption, non-W3C protocol, or
  not WebDriver. Rejected.
- **`tauri-driver` on Linux only**: the documented fallback above; not the real WKWebView.
- **Playwright on the Vite dev server**: fast, but a Chromium page without the Tauri runtime or WKWebView. Rejected:
  it tests neither the IPC nor the engine users run.
- **WebDriver server in the normal build, switched by a runtime flag**: rejected; the code would ship.

## Evidence (spike results, measurements, links to prototype code)

- [`evidence/005-e2e/plugin-evaluation.md`](evidence/005-e2e/plugin-evaluation.md): candidates, W3C matrix.
- [`evidence/005-e2e/w3c-matrix.sh`](evidence/005-e2e/w3c-matrix.sh): reproduces the live matrix against a throwaway
  two-window variant of the test app.
- Code: `crates/harvey-app/{build.rs,src/e2e_guard.rs,tauri.e2e.conf.json}`, `scripts/release/40-verify.sh`,
  `e2e/`, `.github/workflows/ci.yml` (`e2e` job).
- Artifacts: the upload step is `if: always()` with `if-no-files-found: ignore`; it is verified by reading the
  workflow, not by a deliberately failing commit.

## Open questions

- CI runtimes, cached build time, local suite runtime, live W3C column, hermeticity list: **pending live run**, filled
  by the lead from the first local run of `w3c-matrix.sh` / the suite and the first green `e2e` job.
- Does the plugin's 2.0.0-next line change the API? Revisit when it is stable; `driver.e2e.ts` is the safety net.
- WKWebView container created by `incognito` windows: confirm the hermeticity list, and tighten the report into an
  assertion if it stays empty.
- Real EventKit / TCC flows stay manual until a decision on a signed, TCC-granted runner (not planned).
