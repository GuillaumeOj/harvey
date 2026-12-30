# ADR-005 evidence: embedded WebDriver plugin evaluation (macOS, Tauri 2)

Date: 2026-11-30. Scope: Tauri 2 community plugins that expose a W3C WebDriver endpoint from inside the app, so
WebdriverIO drives the real WKWebView of the test build (spec #28 §2.1–2.2). Sources: crates.io API, the published
`.crate` sources (read, not only the READMEs), GitHub repository metadata.

## Hard requirements

On crates.io (no git dependency, `cargo-deny` sources rule); licence MIT / Apache-2.0 / BSD-compatible; works with
`tauri =2.12.7`; no account, API key or secret; listens on loopback only.

## Candidates

| Crate (version checked) | Licence | Last release | Maintenance signal | Shape | Verdict |
| --- | --- | --- | --- | --- | --- |
| **`tauri-plugin-wdio-webdriver` 1.5.1** (stable; 2.0.0-next.0 prerelease exists) | MIT | 2026-10-24 (1.5.1), 2026-11-08 (2.0.0-next.0) | `webdriverio/desktop-mobile` monorepo, the WebdriverIO org; pushed 2026-11-29; releases monthly; 105 open issues across the monorepo | Plugin embeds an axum W3C server, `127.0.0.1` hard-coded (`src/server/mod.rs`), port from `TAURI_WEBDRIVER_PORT` (default 4445). macOS: WKWebView `evaluateJavaScript` / `callAsyncJavaScript` / `takeSnapshot`, native key and pointer input. Requires `tauri ^2.10.0`. No permission needed (empty default set, no commands) | **Chosen** |
| `tauri-plugin-webdriver` 0.2.4 | MIT | 2026-11-08 | `Choochmeque/tauri-plugin-webdriver`, pushed 2026-11-28, 3 open issues | Upstream of the wdio fork (same server/handler layout). Loopback on desktop, but `0.0.0.0` on Android (not our target). Requires `tauri ^2.12.1`. No native key/pointer input module, no async eval channel | Meets the requirements; runner-up |
| `tauri-wd` 0.2.2 | MIT | 2026-10-14 | `zhom/tauri-wd`, 1 star, 11 open issues | Plugin + CLI in one crate (another fork of the same lineage), refuses non-loopback hosts, optional token (`TAURI_WEBDRIVER_TOKEN`), ready file | Meets the requirements; too little adoption for now |
| `tauri-plugin-webdriver-automation` 0.1.3 + `tauri-webdriver-automation` 0.1.3 (CLI) | MIT OR Apache-2.0 | 2026-02-14 | `danielraffel/tauri-webdriver`, no push since 2026-02-17 | The plugin's server is a custom (non-W3C) HTTP API on `127.0.0.1:0`; the W3C endpoint is a separate CLI process that bridges to it | Not an in-app W3C endpoint; stale |
| `tauri-plugin-automation` 0.2.0 (CrabNebula) | Apache-2.0 OR MIT | 2026-09-21 | No public repository linked | Without `AUTOMATION_LIBRARY_PATH` it does nothing; the WebDriver side is CrabNebula's own library / driver (commercial on macOS, account-based). Also grants itself an `automation:default` capability for every window and for remote `http://*` and `https://*` | Out: needs CrabNebula's driver; capability for remote origins |
| `tauri-plugin-playwright` 0.4.1 | MIT | 2026-06-20 | `srsholmes/tauri-playwright` | Playwright control server, not W3C WebDriver | Out of scope (not WebDriver) |
| `tauri-driver` 3.0.0-alpha.1 | MIT OR Apache-2.0 | 2026-11-28 | Tauri org | External driver; no macOS support (WebKitGTK / WebView2 only) | Linux fallback only (spec §2.8) |

Choice: `tauri-plugin-wdio-webdriver` **=1.5.1**, pinned in the workspace `Cargo.toml`. Reasons: same maintainers as
our harness (WebdriverIO), the most active of the lineage, native key input on macOS (matters for accented `send keys`),
async script through `callAsyncJavaScript`, loopback hard-coded on every platform. Its npm companion
`@wdio/tauri-service` is **not** required: the harness talks to the endpoint as a plain remote (spec §4: no driver
service). Resolving it with our lock adds only crates.io packages (axum 0.8, matchit, tauri-plugin 2.7.4 as a build
dependency, objc2 0.3.2 frameworks already in our line, glib/gtk 0.21 sys crates on Linux only).

**Correction (2026-12-30):** « native key and pointer input » / « macOS native key input module » in this document
is wrong. Read again in the 1.5.1 sources: the macOS platform has no native input. « Send keys » on a contenteditable is
`document.execCommand('insertText')` run through `evaluateJavaScript` (`insert_text_js`, `src/platform/key_input.rs`),
with no `keydown`; key and pointer actions dispatch `KeyboardEvent`, `PointerEvent` and `MouseEvent` objects from
JavaScript. The accented `send keys` line of the matrix therefore checks `insertText`, not typing, and this is no
longer a difference with the runner-up. The choice is unchanged.

The prerelease 2.0.0-next.0 is not used (prerelease). The upgrade path is the `driver.e2e.ts` spec, which fails on
a command a new version breaks.

## W3C command matrix (WKWebView, macOS)

Status: **Source** is what the 1.5.1 code implements (router + macOS executor, read). **Live** is the result of
`docs/adr/evidence/005-e2e/w3c-matrix.sh` against the real app: still **pending**. The agent sandbox can start the
app process and the endpoint answers `/status`, but macOS refuses it a WindowServer connection, so no webview window is
created and `/status` stays `ready: false`. The live column is filled from the script's `target/e2e-matrix/matrix.log`
once it is run outside the sandbox.

| Command | Source (1.5.1) | Live | Notes |
| --- | --- | --- | --- |
| New session against the running app | implemented | pending | `POST /session`; capabilities are accepted but not processed, except `alwaysMatch["wdio:tauriServiceOptions"].windowLabel` (window to start on) |
| `GET /status` readiness | implemented | `ready:false` seen (no window in the sandbox) | `ready` is true once at least one webview window exists |
| Find element: css selector | implemented | pending | also `elements`, from element, shadow root |
| Find element: xpath | implemented | pending | via `document.evaluate` |
| Find element: link text / partial link text / tag name | implemented | pending | no "by text" or "by aria" strategy (WebdriverIO's `aria/` and text selectors are client-side, built on xpath/execute) |
| Click | implemented | pending | |
| Element text / attribute / property / displayed / enabled | implemented | pending | also `computedrole`, `computedlabel`, `rect`, `css` |
| Send keys, accented `« Éléonore Dupré-Çà, cœur »` (no IME) | implemented | pending | macOS native key input module; the script reads the value back and compares |
| Clear | implemented | pending | |
| Execute script, sync | implemented | pending | `evaluateJavaScript` |
| Execute script, async | implemented | pending | `callAsyncJavaScript` |
| Get title | implemented | pending | document title (`Harvey`, `ui/index.html`) |
| Page screenshot | implemented | pending | `WKWebView takeSnapshot` |
| Element screenshot | implemented | pending | snapshot with a rect |
| Window handles / switch window (two webview windows) | implemented | pending | handle = Tauri window label (`main`, `probe`); verified on a throwaway `probe` window injected by the script through `TAURI_CONFIG`, not merged |
| New window (`POST /window/new`) | **not supported** | pending | returns `unsupported operation` by design; windows are opened by the app |
| Navigate to URL | implemented | pending | Harvey's own navigation guard (`on_navigation`) blocks non-app URLs: expected to be refused by the app, not by the driver |
| Delete session | implemented | pending | |
| Behaviour when the app quits | n/a | pending | the server lives in the app process: the port closes, clients get a connection error |

Must-haves for the macOS path (spec §2.8): new session, find, click, text, send keys, execute script, screenshot. All
are implemented in 1.5.1; the live run decides.

## How to reproduce

```sh
docs/adr/evidence/005-e2e/w3c-matrix.sh   # macOS, outside any sandbox; PORT=… to change the port (default 4445)
```

It builds a throwaway variant of the e2e app (own `target/e2e-probe` dir, extra `probe` window), launches it with
fresh temp `HARVEY_DATA_DIR` / `HARVEY_LOCAL_DIR`, runs every row above with curl and writes
`target/e2e-matrix/{matrix.log,app.log,page.png,element.png,probe.png}`.
