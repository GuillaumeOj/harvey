# Contract — test build ↔ WebdriverIO harness (#28)

The backend (task 1) owns the values marked *TBD by back*; it updates this file in its branch when it picks the
plugin, and the frontend reads it after syncing the integration branch. Anything not marked TBD is fixed.

## Test build

| Item | Value |
| --- | --- |
| Build command | `bun run --cwd ui build && cargo build -p harvey-app --features e2e,fake-platform --locked --target-dir target/e2e` |
| Wrapper script | `bun run --cwd e2e build:app` runs exactly the line above |
| Profile | debug only (`release` + `e2e` fails to compile) |
| Binary | `target/e2e/debug/harvey-app` (own target dir: a dev build never overwrites it; override: `HARVEY_E2E_APP`) |
| Identifier | `com.harvey.e2e.dev` (overlay `crates/harvey-app/tauri.e2e.conf.json`) |
| Product name | `Harvey E2E` |
| Main window | label `main`, title `Harvey` |
| Frontend | embedded `ui/dist` (no Vite server) |
| Built without `ui/dist` | compiles (cargo warning) and embeds a placeholder page titled "UI not built", no `<h1>Harvey</h1>`: the smoke spec fails on it |
| WebDriver server | `tauri-plugin-wdio-webdriver =1.5.1`, registered only with `e2e`; no npm companion needed |
| How the identity reaches Tauri | `build.rs` merges `tauri.e2e.conf.json` into `TAURI_CONFIG` for tauri-build and `generate_context!`; an outside `TAURI_CONFIG` / `--config` is merged on top, and any identifier but `com.harvey.e2e.dev` fails the build |
| `app_info` | `{ version: <workspace version>, build_channel: "dev" }` |

## Environment the harness sets per app process

| Variable | Meaning |
| --- | --- |
| `HARVEY_DATA_DIR` | fresh temp dir per spec file (read by #31; harmless now) |
| `HARVEY_LOCAL_DIR` | fresh temp dir per spec file, device-local settings (read by #31 later) |
| `TAURI_WEBDRIVER_PORT` | WebDriver port (plugin default `4445`). Harness picks a free loopback port and passes it; an unparsable value falls back to 4445. A port already in use is only logged by the plugin (no exit): `/status` then never answers from this app, so pick the port right before launch |
| (no log var) | None. The plugin logs through `tracing` and the app installs no subscriber, so `RUST_LOG` does nothing today. Capture stdout/stderr anyway: the app's own `harvey: …` guard errors and macOS/WebKit messages go there |

## WebDriver endpoint

| Item | Value |
| --- | --- |
| Bind address | `127.0.0.1` only |
| Base path | `/` (`http://127.0.0.1:<port>/session`, …). WebdriverIO: `hostname: "127.0.0.1"`, `port`, `path: "/"` |
| Readiness | Confirmed: `GET /status` → `{"value":{"ready":true,"message":"tauri-plugin-webdriver is ready"}}` once a webview window exists; before that `{"value":{"ready":false,"message":"waiting for webview initialization"}}` (HTTP 200 both). Connection refused = server not up yet |
| Session capabilities | None required; send `{"alwaysMatch": {"wdio:tauriServiceOptions": {"windowLabel": "main"}}}` so the session starts on `main` (without it the plugin takes the first window of an unordered map, ambiguous once a second window exists). Everything else (`browserName`, …) is ignored |
| Window handles | Yes: handle = Tauri window label (`main`; later `settings`, …). `switchToWindow("<label>")` |
| Known unsupported commands | `POST /session/{id}/window/new` (unsupported operation: windows are opened by the app). Navigation to non-app URLs is refused by Harvey's own navigation guard. No "by text"/"by aria" locator strategy server-side (WebdriverIO builds `aria/…` and text selectors on xpath/execute). Live matrix still pending: see `docs/adr/evidence/005-e2e/plugin-evaluation.md` |

## Lifecycle

- One app process per spec file; harness starts it, waits for readiness (≤ 60 s), creates the session, and on
  completion deletes the session then kills the process (SIGTERM, then SIGKILL after 5 s).
- App stdout/stderr → `e2e/artifacts/<spec>/app.log`. Failure screenshots → `e2e/artifacts/<spec>/<test>.png`.
- Temp dirs removed after a passing spec, kept under `e2e/artifacts/<spec>/data/` (copied) after a failing one.

## Selectors exposed by the UI

| `data-testid` | Element |
| --- | --- |
| `app-info` | the `role="status"` line showing `Version x.y.z · dev` |

Later issues add rows here in their own specs; naming `<area>-<thing>`, kebab-case.
