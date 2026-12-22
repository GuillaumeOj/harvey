# API contract — login item (#47)

All commands below are in `crates/harvey-app/capabilities/settings.json` **only** (window `settings`). Names in
snake_case on the Rust side; the generated `ui/src/bindings.ts` exposes them as `commands.loginItemStatus`, etc.
Every call runs off the main thread (`spawn_blocking`).

## Types

```ts
/** SMAppService.mainApp status, plus `unavailable` when this build cannot be a login item. */
type LoginItemStatus =
  | "enabled"            // opens at login
  | "not_registered"     // off
  | "requires_approval"  // registered, waiting for the user in System Settings › Général › Ouverture
  | "not_found"          // macOS cannot find the app's login item: off; an error only as the result of set(true)
  | "unavailable";       // dev build, or not installed in /Applications: toggle disabled
```

`AppError` gains one variant: `{ kind: "login_item_failed" }` (message key `error.login_item_failed`). No path, no
NSError text crosses IPC.

## Commands

### `login_item_status() -> Result<LoginItemStatus, AppError>`

Reads the current status. Never fails in practice; `unavailable` when not available (spec decision 8). The UI calls
it on mount and when the settings window regains focus.

### `login_item_set(enabled: boolean) -> Result<LoginItemStatus, AppError>`

`true` → register, `false` → unregister, then returns the status read afterwards.
- `unavailable` → no-op, returns `"unavailable"`.
- Registering may return `"requires_approval"`: that is success.
- Idempotent: enabling an enabled item or disabling an unregistered one returns the current status.
- SMAppService error → `{ kind: "login_item_failed" }`, unless the status read afterwards is already the wanted one
  (`enabled` or `requires_approval` for `true`; `not_registered` or `not_found` for `false`). `register()` throws on
  an item already registered or refused by the user in System Settings, and `unregister()` on one not registered.
- `not_found` is returned as a status. macOS may report it for an item that is simply not registered, so the UI shows
  it as off without an error, except when it is the result of `login_item_set(true)`.

### `login_item_open_settings() -> Result<null, AppError>`

Opens System Settings › Général › Ouverture (`SMAppService.openSystemSettingsLoginItems()`), through the bridge (no
`shell` plugin, no URL). Returns at once. On a non-macOS / fake build, does nothing and returns `null` (tests use a fake `LoginItem`).

## Events

None added. The UI re-reads on window focus because approval happens outside Harvey.

## Rust-side (not IPC)

- `trait LoginItem { fn status(&self) -> LoginItemStatus; fn register(&self) -> Result<(), LoginItemError>;
  fn unregister(&self) -> Result<(), LoginItemError>; fn open_settings(&self); }` — macOS impl over
  `harvey-swift-bridge`, fake under `fake-platform` / tests.
- Device-local internal setting `startup.login_item_defaulted: bool` (default `false`), Rust only.
- `OnQuitHooks::register(name, timeout, hook)`: for #63; runs after the flush hold on a user-initiated quit.
- Tray menu item ids (for #86 to extend): `tray.open`, `tray.settings`, `tray.quit`.
