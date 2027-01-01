# End-to-end tests

The e2e suite drives the real WKWebView of a test-only Harvey build with WebdriverIO. The test build embeds a
WebDriver server (`tauri-plugin-wdio-webdriver`, loopback only) behind the `e2e` cargo feature; it can never be
released (three build guards plus a check in `scripts/release/40-verify.sh`). Why and how: [ADR-005](adr/005-macos-e2e.md).

## Prerequisites

- macOS with a logged-in GUI session. The app opens a real window: it does not run in a sandboxed agent shell
  or over plain SSH.
- The toolchain from [dev-setup.md](dev-setup.md) (rustup, bun).
- `bun install --frozen-lockfile` at the repo root (installs the `e2e` workspace).

## Build the test app

```sh
bun run --cwd e2e build:app
```

This runs `bun run --cwd ui build --mode e2e && cargo build -p harvey-app --features e2e,fake-platform --locked --target-dir target/e2e` from the repo
root and produces `target/e2e/debug/harvey-app` (identifier `com.harvey.e2e.dev`, product name `Harvey E2E`). It has its own target dir, so `bun run dev` or a plain `cargo build` never overwrites it. Rebuild
after any change to `ui/` or Rust code: the frontend is embedded in the binary.

### The `e2e` UI build and the e2e-only pages

The test app embeds `ui/dist-e2e/` (`build.frontendDist` of `crates/harvey-app/tauri.e2e.conf.json`), not `ui/dist`.
`bun run --cwd ui build --mode e2e` writes it with the usual `index.html` and `settings.html` plus the pages under
`ui/e2e-pages/` (for instance `e2e-pages/long-note.html`, the host of the 50-page editor latency spec). Those pages
exist only in this mode: the default build forbids `ui/e2e-pages`, and `scripts/release/40-verify.sh` (check 6) fails
if a release bundle contains an `e2e-pages` or `long-note` asset. `ui/dist-e2e/` is git-ignored. If it is absent when
cargo builds the e2e app, `build.rs` embeds a "UI not built" placeholder page so `--all-features` checks still compile.

The long-note fixture `ui/tests/fixtures/long-note-50p.json` is the single source for the Rust tests and for #118:
generate or change it there, nowhere else.

## Run

```sh
bun run --cwd e2e test                                   # every spec
bun run --cwd e2e test -- --spec specs/smoke.e2e.ts      # one spec
HARVEY_E2E_APP=/path/to/harvey-app bun run --cwd e2e test   # another binary
```

For each spec file the harness (`e2e/support/app.ts`, driven from `e2e/wdio.conf.ts`):

1. starts the binary with a fresh temp `HARVEY_DATA_DIR` and `HARVEY_LOCAL_DIR` and a free `127.0.0.1` port
   (`TAURI_WEBDRIVER_PORT`);
2. waits up to 60 s (`HARVEY_E2E_READY_TIMEOUT_MS` to change) for `GET /status` to report `ready: true`; on timeout the
   error carries the tail of the app's stderr;
3. opens a session on the `main` window, waits until the app document has loaded and React has mounted `#root`
   (the plugin reports ready as soon as the window exists, and a page that loads later wipes any DOM change a spec
   made before it), then runs the spec;
4. stops the app (SIGTERM, SIGKILL after 5 s) and deletes the temp dirs.

`harvey-db` resolves `HARVEY_DATA_DIR` and `HARVEY_LOCAL_DIR` (`paths::DataDir::resolve`, `paths::LocalDir::resolve`,
see [`database.md`](database.md)). The app does not read them yet: that comes with its start-up (#36). Until then the
isolation is only the harness side, and the hermeticity report is the check.

Specs run one at a time (`maxInstances: 1`). After the suite the runner prints any new path under
`~/Library/{Application Support,Caches,WebKit}/com.harvey.e2e.dev` (hermeticity report).

## Add a spec

- File: `e2e/specs/<area>.e2e.ts` (`settings.e2e.ts`, `tray.e2e.ts`, ...). Mocha `describe`/`it`; imports from
  `@wdio/globals`.
- Each file gets its own app process and its own empty data dir: never rely on another spec having run, or on test
  order across files. Inside a file, tests share one app; put shared setup in `before`.
- Prepare fixtures through the app's IPC or `fake-platform`, not by clicking through the UI, when you can.
- A second window (settings, tray popover) is a second handle named after its Tauri label:
  `await browser.switchToWindow("settings")`. Windows are opened by the app: the driver cannot create one.
- Selectors (`e2e/support/selectors.ts`): by accessible role and name (`byRole("button", "Commencer")`), by label
  (`byLabel`), or by `data-testid` (`byTestId("app-info")`). Never by CSS class or DOM structure. Add a `data-testid`
  to the UI only when role and name are not enough: kebab-case, `<area>-<thing>`.
- A wait that crosses a page load (a navigation, a reload, the first load) goes through `waitAcrossPageLoad` or
  `navigateAndWait` (`e2e/support/document.ts`), never a bare `browser.waitUntil`: a script running during the load
  loses its result, and the driver then waits for it until the script timeout, which the helper shortens.
- Keep the driver-capability spec (`driver.e2e.ts`) green: it is the regression check on the WebDriver plugin.

## Artifacts and debugging

Everything lands in `e2e/artifacts/<spec>/` (git-ignored; CI uploads it on every run, so the editor latency numbers of `editor-latency/results.json` are visible on success too):

| File | Content |
| --- | --- |
| `app.log` | the app's stdout and stderr |
| `<test>.png` | page screenshot taken when a test fails |
| `data/` | copy of the temp data and local dirs, kept only when the spec failed |

`e2e/artifacts/wdio-logs/` holds the WebdriverIO worker logs. To debug interactively, launch the binary by hand with
`TAURI_WEBDRIVER_PORT=4445 target/e2e/debug/harvey-app` and query it, e.g. `curl http://127.0.0.1:4445/status`.

Typical failures: `Test app not found` (run `build:app`), `not ready after 60 s` (no window: check the stderr tail
in the error and `app.log`; a session without WindowServer access never shows a window), an `h1` or title assertion
failing with "UI not built" (the frontend was not built with `--mode e2e` before the cargo build).

## Limitations

The embedded driver sees only the web content. Not drivable, hence on the [manual checklist](manual-checklist.md): native menus, tray icon and
menu, native file pickers, drag from Finder, EventKit and TCC prompts, notifications, login item, quitting. Closing `main` through the driver hides it. `POST /window/new` is
unsupported, and navigation to non-app URLs is refused by the app's own navigation guard. See [ADR-005](adr/005-macos-e2e.md) and
`docs/adr/evidence/005-e2e/plugin-evaluation.md` for the command matrix.
