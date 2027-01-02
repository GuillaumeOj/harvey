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

1. starts the binary with a fresh temp `HARVEY_DATA_DIR` and `HARVEY_LOCAL_DIR`, a fresh temp backup folder
   (`HARVEY_E2E_PICK_PATH`) and a free `127.0.0.1` port (`TAURI_WEBDRIVER_PORT`);
2. waits up to 60 s (`HARVEY_E2E_READY_TIMEOUT_MS` to change) for `GET /status` to report `ready: true`; on timeout the
   error carries the tail of the app's stderr;
3. opens a session on the `main` window, waits until the app document has loaded and React has mounted `#root`
   (the plugin reports ready as soon as the window exists, and a page that loads later wipes any DOM change a spec
   made before it), then runs the spec;
4. stops the app (SIGTERM, SIGKILL after 5 s) and deletes the three temp folders.

The app resolves its folders from `HARVEY_DATA_DIR` and `HARVEY_LOCAL_DIR` (`paths::DataDir::resolve`,
`paths::LocalDir::resolve`, see [`database.md`](database.md)). The `e2e` build also has `fake-platform`: the
recovery key is kept in memory, never in the Keychain, and there is no iCloud.

In CI a spec file that fails is run once more (`specFileRetries`), locally it is not. The artifacts of the first attempt
stay in `artifacts/<spec>/` and those of the second go to `artifacts/<spec>-retry/`, so a flaky spec stays visible.

Specs run one at a time (`maxInstances: 1`). After the suite the runner prints any new path under
`~/Library/{Application Support,Caches,WebKit}/com.harvey.e2e.dev` (hermeticity report).

## Backup folder and native panels

No native file panel opens in the `e2e` build: a spec could not close it. The print panel (« Imprimer… » of the
recovery key) is still native, so a spec never clicks it. The folder and save panels answer from
`HARVEY_E2E_PICK_PATH`, which the harness sets to the spec's backup folder (`currentApp().backupDir`):

| Panel | Answer in the `e2e` build |
| --- | --- |
| Backup folder | the folder |
| Save the recovery key | `<folder>/Harvey-cle-de-recuperation.txt` |
| Backup to restore | `HARVEY_FAKE_RESTORE_FILE` |
| Export | `HARVEY_FAKE_EXPORT_*` |

With the variable unset or empty, a panel answers as if it were cancelled. The harness sets no `HARVEY_FAKE_*` variable:
a spec restores a backup from the wizard's list.

## Test counter

The restore spec proves that a restore never takes a number back, and creates no record that takes one to do so: the
`e2e` build registers one more restore hook, whose counter is the `settings` row `e2e.counter` and whose mark is
`e2e:counter` in `high-water-mark.json`. The restore engine and the mark file are the production ones. A release binary
that holds `e2e.counter` or `HARVEY_E2E_` fails `scripts/release/40-verify.sh` (check 6).

## Helpers

The database and file helpers of `e2e/helpers/` use `node:` modules and the system `sqlite3` only; `ipc.ts`,
`clients.ts`, `matters.ts` and `pages/` drive the app:

- `db-fingerprint.ts`: `fingerprint(dataDir)` gives, for each table of the database, its row count and a SHA-256 of its
  rows, read in one transaction. `maintenance` (a restore raises its generation), `sqlite_*` (the `change_log` ids keep
  going up), virtual tables and their shadow tables are left out; `exceptRows` leaves out rows.
  `changedTables(before, after)` names the tables that differ.
- `backup-files.ts`: the names of the backups in the folder, and of the safety copies in `snapshots/`.
- `ipc.ts`: `invoke(command, args)` calls a command of the app from the current window and gives its answer;
  `refusalOf(command, args)` gives the error that it is refused with; `answerHolds(command, args, field, text)` looks for
  a text in a big answer without bringing it back.
- `clients.ts`, `matters.ts`: `createClient` and `createMatter`, through the IPC of the main window, for a spec that only
  needs them to exist.
- `long-note.ts`: `longNote()`, the text of the 50-page fixture as HTML to paste and as text to compare;
  `firstDifference(actual, expected)` says where two long texts part, so that a failure does not print them.
- `dates.ts`: `localYear()`, the year of a new reference.
- `app-log.ts`: `namesInLog(names)` gives those of the names that `app.log` holds: none, since no client data is logged.
- `test-counter.ts`: `setLiveCounter` (the only write to the database from outside the app), `liveCounter`,
  `counterMark`.
- `pages/`: page objects for the onboarding, the settings window, Réglages (Sauvegarde, Numérotation, Listes de
  choix), the restore wizard, the contacts and the matters. They read their labels from `ui/src/i18n/fr.json` and wait
  on what the screen shows, never on a delay. Those of the main window:
  - `sidebar.ts` (`goTo`), `data-table.ts` (the rows of a list), `record-page.ts` (the page of a record, its id);
  - `quick-create.ts` (the modal on screen), `fields.ts` (lists and search fields), `toasts.ts`;
  - `contacts.ts`, `affiliations.ts`, `client-record.ts`, `kanban.ts`;
  - `matters.ts` (the list, « Nouveau dossier », the header and the tabs of a matter), `parties.ts`, `summary.ts`.

  `openSettings(section)` opens the settings window on a section. There, `numbering.ts` (also for the step of the first
  run) and `reference-lists.ts`.

Their tests run with `bun test e2e/helpers`, in CI in the `test-ui` job, on Ubuntu: they need `node` and
`/usr/bin/sqlite3`, not the app. The harness is typechecked in `lint-ui`.

The plugin clicks with `element.click()` and types from JavaScript ([ADR-005](adr/005-macos-e2e.md)). A control that
listens to `pointerdown` alone does not react to a click: a Radix `DropdownMenu` is opened with `pressKey(…,
Key.ArrowDown)`, and its items take a click. For a list (Radix `Select`), use `chooseOption`; for a search field
(`Combobox`), `searchAndChoose`.

A modal can have a field or a button of the same name as the page behind it (« Nom », « N° de TVA »): `fill`,
`fieldValue`, `chooseOption`, `searchAndChoose` and `fieldError` find the modal's field. For its buttons use `submitModal`: `press` takes
the first of the page.

`fill` finds a field by its `<label>`. For a field named by `aria-label` or `aria-labelledby`, use `fillControl` with
`byRole` or `byRoleLabelledBy`.

To paste in the summary of a matter, use `pasteInSummary(html)`: the driver has neither ⌘V nor the clipboard, so the page
sends the editor a `paste` event, which goes through the app's own filter. The text goes to the page in one script; the
plugin takes requests up to 2 MiB, and `longNote()` is about 210 KB. Compare with `summaryText()`, not with `getText`:
the driver answers it with `textContent`, which joins the blocks.

To drag a kanban card, use `dragCard(name, status)`. For another drag, do as it does:

- `browser.action("pointer")` sends its events to what is under the point: scroll the source and the target into the
  window first, then give whole viewport coordinates.
- End each `perform` with `perform(true)` and the same pointer `id` until the release: otherwise the button is released.
- Move past the threshold of the drag, then to the target, and release only once the screen shows that it takes the drop.
- When something fails, call `browser.releaseActions()`, or the button stays down for the next test.

## Add a spec

- File: `e2e/specs/<area>.e2e.ts` (`settings.e2e.ts`, `tray.e2e.ts`, ...), or `e2e/specs/<area>/<name>.e2e.ts`. The
  file name is unique across folders: it alone names `artifacts/<spec>/`. Mocha `describe`/`it`; imports from
  `@wdio/globals`.
- Each file gets its own app process and its own empty folders (`currentApp()` gives their paths): never rely on another
  spec having run, or on test order across files. Inside a file, tests share one app; put shared setup in `before`.
- Module state is not shared between `wdio.conf.ts` and the specs (two loaders, two copies of a module): what both
  read is kept on `globalThis`, as the running app is in `support/app.ts`.
- Prepare fixtures through the app's IPC or `fake-platform`, not by clicking through the UI, when you can.
- A second window (settings, tray popover) is a second handle named after its Tauri label:
  `await browser.switchToWindow("settings")`. Windows are opened by the app: the driver cannot create one.
- Selectors (`e2e/support/selectors.ts`): by accessible role and name (`byRole("button", "Commencer")`), by label
  (`byLabel`), by the field's label (`byField`), by shown text (`byText`), or by `data-testid`
  (`byTestId("app-info")`). Never by CSS class or DOM structure. Add a `data-testid`
  to the UI only when role and name are not enough: kebab-case, `<area>-<thing>`.
- `$()` fails when a selector matches several elements: narrow it with `within`, e.g. to a group or the navigation.
- A wait that crosses a page load (a navigation, a reload, the first load) goes through `waitAcrossPageLoad`,
  `navigateAndWait` or `reloadAndWait` (`e2e/support/document.ts`; not `browser.refresh()`), never a bare `browser.waitUntil`: a script running during the load
  loses its result, and the driver then waits for it until the script timeout, which the helper shortens.
- Keep the driver-capability spec (`driver.e2e.ts`) green: it is the regression check on the WebDriver plugin.

## Artifacts and debugging

Everything lands in `e2e/artifacts/<spec>/` (git-ignored; CI uploads it on every run, so the editor latency numbers of `editor-latency/results.json` are visible on success too):

| File | Content |
| --- | --- |
| `app.log` | the app's stdout and stderr |
| `<test>.png` | page screenshot taken when a test fails |
| `data/` | copy of the temp data, local and backup folders, kept only when the spec failed |

Specs use invented data only: the artifacts hold the database, the backups and, if a spec saved it, a recovery key made
for that run.

`e2e/artifacts/wdio-logs/` holds the WebdriverIO worker logs. To debug interactively, launch the binary by hand with
`TAURI_WEBDRIVER_PORT=4445 target/e2e/debug/harvey-app` and query it, e.g. `curl http://127.0.0.1:4445/status`.

Typical failures: `Test app not found` (run `build:app`), `not ready after 60 s` (no window: check the stderr tail
in the error and `app.log`; a session without WindowServer access never shows a window), an `h1` or title assertion
failing with "UI not built" (the frontend was not built with `--mode e2e` before the cargo build).

## Limitations

The embedded driver sees only the web content. Not drivable, hence on the [manual checklist](manual-checklist.md): native menus, tray icon and
menu, native file pickers (the backup, key, restore and export panels are answered by environment variables instead, see
above), drag from Finder, EventKit and TCC prompts, notifications, login item, quitting. Closing `main` through the driver hides it. `POST /window/new` is
unsupported, and navigation to non-app URLs is refused by the app's own navigation guard. See [ADR-005](adr/005-macos-e2e.md) and
`docs/adr/evidence/005-e2e/plugin-evaluation.md` for the command matrix.
