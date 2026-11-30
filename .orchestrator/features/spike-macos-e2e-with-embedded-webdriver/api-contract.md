# Contract — test build ↔ WebdriverIO harness (#28)

The backend (task 1) owns the values marked *TBD by back*; it updates this file in its branch when it picks the
plugin, and the frontend reads it after syncing the integration branch. Anything not marked TBD is fixed.

## Test build

| Item | Value |
| --- | --- |
| Build command | `bun run --cwd ui build && cargo build -p harvey-app --features e2e,fake-platform --locked` |
| Wrapper script | `bun run --cwd e2e build:app` runs exactly the line above |
| Profile | debug only (`release` + `e2e` fails to compile) |
| Binary | `target/debug/harvey-app` (override: `HARVEY_E2E_APP`) |
| Identifier | `com.harvey.e2e.dev` (overlay `crates/harvey-app/tauri.e2e.conf.json`) |
| Product name | `Harvey E2E` |
| Main window | label `main`, title `Harvey` |
| Frontend | embedded `ui/dist` (no Vite server) |
| `app_info` | `{ version: <workspace version>, build_channel: "dev" }` |

## Environment the harness sets per app process

| Variable | Meaning |
| --- | --- |
| `HARVEY_DATA_DIR` | fresh temp dir per spec file (read by #31; harmless now) |
| `HARVEY_LOCAL_DIR` | fresh temp dir per spec file, device-local settings (read by #31 later) |
| WebDriver port variable | *TBD by back* (name, default port). Harness picks a free loopback port and passes it |
| `RUST_LOG` / log var | *TBD by back*, optional, so app logs reach stderr |

## WebDriver endpoint

| Item | Value |
| --- | --- |
| Bind address | `127.0.0.1` only |
| Base path | *TBD by back* (e.g. `/` or `/wd/hub`) |
| Readiness | `GET <base>/status` returns `value.ready: true` (*confirm or replace, back*) |
| Session capabilities | *TBD by back* (what `capabilities` the harness must send, if any) |
| Window handles | *TBD by back*: handle = window label? |
| Known unsupported commands | *TBD by back*, from the W3C matrix |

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
