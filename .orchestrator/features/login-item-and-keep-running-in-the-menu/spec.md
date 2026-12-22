# Login item and keep running in the menu bar (#47)

Spec refs: FR-151, FR-141 (Démarrage), §6.2, §6.4, §6.7 (menu bar), §8.2 (monochrome template menu bar icon),
§6.10 (one capability per window, no `shell` plugin), §10 `login_item_set`, §11 (manual checklist).
Depends on #19 (app scaffold, capabilities, `AppError`) and #42 (settings window, section registry,
`capabilities/settings.json`), both closed and merged. The integration branch starts at `ab4e526`.
Unblocks #63 (backup on quit, registers in the on-quit hooks added here) and #86 (menu bar timer, extends the tray
module added here).

## Goal

Harvey keeps running when its main window is closed, so queued calendar operations (#103) and backups (#63) run. It
sits in the menu bar with a monochrome template icon and a minimal menu, and it opens at login through
`SMAppService.mainApp`, which the user turns on or off in **Réglages › Démarrage**.

## Design first

`ux` writes `design/login-item-ux.md` from `ux-brief.md`, then hands off to `ui`. `ui` builds the frames in the
shared **Harvey.figcraft** on Google Drive (never a repo `.figcraft`), on a new page `Settings · Démarrage`: hi-fi,
light and dark, with the `Harvey · Couleurs` / `Harvey · Dimensions` variables, the Brand guide components and the
#42 settings frames. `ui` exports PNGs under `design/` and writes `design/README.md` (element → token or class,
WCAG AA contrast table). I check the design, the user validates it, and only then does `front` start. `back` does
not depend on the design: the native tray menu's items and labels are fixed below.

## Decisions

1. **Keep running is not a setting.** FR-151 needs Harvey alive for the calendar queue and backups, so closing the
   main window always hides it; there is no « Garder Harvey actif… » toggle. The Démarrage section explains the
   behaviour in help text instead (frame list in `ux-brief.md`). The Dock icon stays (regular activation policy).
2. **Closing the main window hides it.** `WindowEvent::CloseRequested` on `main` → `prevent_close()` + `hide()`,
   at once (no flush hold: the webview stays alive, its editors keep their state and still flush on quit, since a
   hidden window is still in `webview_windows()`). The close-hold path for `main` (`QuitHold::request_close`,
   `Target::Window`) becomes unused: remove it with its tests unless something else still uses it. ⌘W on `main`
   hides too. Closing the settings window never quits; `ExitGuard` is removed, since `main` is never destroyed.
   - In full screen, leave full screen first and hide once the transition ends: hiding a full-screen window leaves a
     black Space behind.
   - Set `"backgroundThrottling": "disabled"` on `main` in `tauri.conf.json`: by default macOS 14+ may suspend a
     hidden webview after a few minutes, and it could then not answer the flush hold on quit. The dev, e2e and spike
     overlays replace the whole `windows` array, so they repeat it.
   - Exception: if startup failed (the blocking error screen), closing `main` still quits, as
     `startup-states.md` says. There are no services, and a hidden instance would keep the app lock. If startup fails
     while `main` is already hidden (closed during a long migration), show `main` with the error screen.
3. **Showing the main window.** One `show_main_window(app)` (no longer macOS-only): unminimize, show, focus, and
   rebuild it if it is gone. Called by the Dock click (`RunEvent::Reopen`), the tray « Ouvrir Harvey » item, and
   by the app menu handler before it emits `menu_action` (so ⌘N, ⌘T or ⌘K never act on a hidden window), and
   left in place for #86.
4. **Quitting for real runs the on-quit hooks.** A new `OnQuitHooks` registry (`harvey-app/src/quit.rs` or a sibling
   module), managed state:
   - `register(name: &'static str, timeout: Duration, hook)` where the hook is an async closure
     (`Fn() -> BoxFuture<'static, ()>`); hooks run **sequentially in registration order**, each bounded by its own
     timeout. A hook that times out or panics is logged by name (never with data) and the next one runs.
   - Order on a user-initiated quit (⌘Q, app menu « Quitter Harvey », tray « Quitter Harvey », Dock › Quitter,
     logout / shutdown): the existing flush hold first (windows save their editors), **then** the hooks (so the #63
     backup sees the last edits), then `app.exit(0)`.
   - These paths do **not** emit `ExitRequested` today. The predefined « Quitter » item, Dock › Quitter and logout
     call `terminate:`, and `tao` has no `applicationShouldTerminate:`, so the process exits at once. So: the app
     menu « Quitter Harvey » becomes a Rust item with ⌘Q (not `Native::Quit`), it and the tray item call one
     `request_quit(app)` (hold → hooks → exit), and Dock › Quitter and logout / shutdown need
     `applicationShouldTerminate:` added to the app delegate without cancelling the logout. If it answers
     « later », these two paths must end by replying to AppKit: `app.exit(0)` only stops the event loop.
   - A second quit request while the hooks run exits at once (same « the user insisted » rule as the flush hold).
   - `app_quit` (the startup-error screen's « Quitter ») keeps exiting at once without hooks: there are no services.
   - No hook is registered by this feature; #63 registers the backup. Tests use test hooks.
5. **Tray icon.** New module `harvey-app/src/tray/` (#86 extends it). `TrayIconBuilder` with
   `brand/icon/menubar/harvey-menubarTemplate@2x.png` embedded at compile time (the tray takes one image and shows
   it 18 pt high, so the 1x file would be blurry on Retina), `icon_as_template(true)`, no title, tooltip « Harvey ».
   Native menu, French labels in Rust like `menu.rs`:
   « Ouvrir Harvey », « Réglages… » (opens the settings window through the existing `settings_window::open`),
   separator, « Quitter Harvey » (the quit path of decision 4). Menu-model building is a pure function, unit-tested
   (item ids, labels, order, the ellipsis character). Enable the needed `tauri` features (`tray-icon`, an image
   feature for the PNG) in the workspace pin; `cargo deny` and `osv-scanner` stay green. Tray actions run in Rust:
   no IPC, no capability change.
6. **Bridge: `harvey-swift-bridge` with a minimal C ABI.** A Swift package under
   `crates/harvey-swift-bridge/swift/` (`Package.swift`, macOS 14, `swift-tools-version` matching the toolchain CI
   uses), linked by `swift-rs` (`SwiftLinker` in `build.rs`, macOS only; `swift-rs` is already in `Cargo.lock`
   through `tauri` — pin it `=` in the workspace). The four `@_cdecl` functions take and return only integers and
   booleans, so the Swift package needs **no** dependency (no `SwiftRs` Swift package, no network at build time):
   - `harvey_login_item_status() -> Int` (the raw `SMAppService.Status`: 0 notRegistered, 1 enabled,
     2 requiresApproval, 3 notFound; unknown values map to `notFound` on the Rust side),
   - `harvey_login_item_register() -> Int` / `harvey_login_item_unregister() -> Int` (0 = ok, otherwise the
     `NSError` code, logged as a number only),
   - `harvey_open_login_items_settings()` (`SMAppService.openSystemSettingsLoginItems()`).
   Task 735 adds two for Dock › Quitter and logout (decision 4), with one function pointer as the only non-integer:
   - `harvey_install_should_terminate(callback: () -> Int) -> Int` (adds `applicationShouldTerminate:` to the app
     delegate's class; the callback returns the raw `TerminateReply`; 0 = installed),
   - `harvey_reply_should_terminate()` (`reply(toApplicationShouldTerminate: true)`).
   With no dependency, `exact:` pinning and `Package.resolved` have nothing to pin; the rule (`exact:` +
   committed `Package.resolved`) applies the day a dependency is added, and the PR says so. Add
   `crates/harvey-swift-bridge/swift/.build/` to `.gitignore` (only the swift-format pin's `.build/` is ignored
   today). `swift-format` clean (`scripts/swift-format.sh lint`). Safe Rust wrappers in `macos.rs`; the
   `fake` module (non-macOS or `fake-platform`) keeps an in-memory status.
7. **`LoginItem` trait in `harvey-app`.** `trait LoginItem: Send + Sync` with `status()`, `register()`,
   `unregister()`, `open_settings()`; a macOS impl over the bridge and a fake (scriptable: next status, next error)
   under `fake-platform` / tests. Managed as `Arc<dyn LoginItem>`. Every call runs on
   `tauri::async_runtime::spawn_blocking`: never on the main thread.
8. **Availability.** The login item is available only for the production build installed in `/Applications`:
   `BuildChannel::Release` (identifier `com.harvey`; the brief's `com.fusily.harvey.dev` is the old name, the real dev
   identifier is `com.harvey.dev`) **and** the bundle path starts with `/Applications/`. Otherwise the status is
   `unavailable`, `login_item_set` is a no-op returning `unavailable`, and no first-launch registration happens. A
   pure `availability(channel, bundle_path)` function is unit-tested.
9. **Commands** (contract in `api-contract.md`), all three in `capabilities/settings.json` only, typed with specta,
   bindings regenerated: `login_item_status`, `login_item_set(enabled)`, `login_item_open_settings`. They are §10
   additions (`login_item_status`, `login_item_open_settings`), noted in the PR. `requires_approval` is a status,
   never an error. An SMAppService failure is a new `AppError::LoginItemFailed` (message key
   `error.login_item_failed`, added to `ui/src/lib/errors.ts` and the catalog).
10. **First launch registers by default.** After boot, once, off the main thread: if available and the device-local
    internal setting `startup.login_item_defaulted` (new `Device`, Rust-only key in the `internal` block of the
    registry, default `false`) is `false`, set it to `true` first, then call `register()` only if that save worked
    (`requires_approval` is fine; a failure is logged, not retried). A later toggle-off is therefore never undone.
    Device-local because a login item belongs to this Mac and a restore must not change it.
11. **Démarrage section** (`ui/src/settings/sections/Startup.tsx`, registered for `startup` with
    `interactive: true`; parts under `ui/src/settings/startup/`). Reads `login_item_status` with TanStack Query,
    refetches when the settings window regains focus (the user may have approved in System Settings); no
    `entity_changed` listener (no DB entity). No optimistic update: the switch is locked while `login_item_set`
    runs (how: `design/login-item-ux.md` §2.1), then shows the returned status. States and copy come from `design/login-item-ux.md`. Maintenance mode
    does not disable this section (no DB write).
12. **Manual checklist.** New `docs/manual-checklist.md` (the §11 « Manual » row has no file yet), with a
    « Login item » and a « Menu bar » section: login item survives a reboot; toggle off removes it from System
    Settings › Général › Ouverture; requires-approval path; closing the window keeps the tray icon; Dock click and
    « Ouvrir Harvey » reopen; ⌘Q, « Quitter Harvey », Dock › Quitter and logout quit after the editors are saved;
    icon legible on light and dark menu bars. Linked from
    `docs/testing-e2e.md` › Limitations.

## Tasks

| # | Node | Task | Depends on |
| --- | --- | --- | --- |
| 1 | ux | `design/login-item-ux.md`: states, copy, behaviour, a11y for the Démarrage section and the tray menu | — |
| 2 | ui | Figcraft frames (page `Settings · Démarrage`) + PNG exports + `design/README.md` | 1 |
| 3 | back | Bridge (Swift package + swift-rs), `LoginItem` trait + fake, availability, 3 commands + capability + bindings, `LoginItemFailed`, first-launch default | — |
| 4 | back | Keep running: hide on close, `show_main_window`, tray module + menu, `OnQuitHooks` + quit ordering, manual checklist | 3 |
| 5 | front | Démarrage section with every state, focus refetch, error mapping, Vitest | 2, 3 |

Tasks 3 and 4 are split so that `front` gets the bindings without waiting for the tray work. 4 depends on 3 only
because both touch `lib.rs` and `Cargo.toml`.

## Tests and gates

- Rust: status mapping (raw ints → enum, unknown → `not_found`), availability, command logic and first-launch
  default against the fake (`requires_approval` not an error, defaulted flag set once, toggle-off not undone),
  tray menu model, on-quit registry (order, per-hook timeout, panic isolation, second-quit insistence), hide on
  close where testable with `tauri::test::mock_app`. Capability checker passes on the real files.
- Vitest: every Démarrage state (enabled, disabled, requires approval + button, error, unavailable, loading, read
  error), toggle round trip, button calls `login_item_open_settings`, focus refetch; IPC mocked.
- Coverage: `harvey-app` and `harvey-swift-bridge` ≥ 70 %, frontend ≥ 90 %. `lint-rust`, `lint-swift`, `test-rust`
  (both legs: Linux builds the fake), `lint-ui`, `test-ui`, `cargo deny`, `osv-scanner` green.
- Manual: `docs/manual-checklist.md` entries (decision 12).

## Out of scope

Timer in the menu bar, popover window, matter search, pending approvals (#86 / #127); the background jobs
themselves (#103, #63); a « keep running » setting (decision 1).
