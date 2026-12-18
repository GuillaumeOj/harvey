# API contract: Settings window (#42)

Everything here is typed with specta and exported to `ui/src/bindings.ts` (`cargo test -p harvey-app
export_bindings`). Every command returns `Result<T, AppError>`, the existing envelope. No paths cross IPC.

## Windows and capabilities

| Window label | Entry | Capability file | Commands granted |
|---|---|---|---|
| `main` | `index.html` | `capabilities/main.json` | `app_info`, `app_quit`, `app_ready`, `ref_*` (unchanged), **`settings_window_open`**, **`main__settings_get`**, **`main__settings_update`** (`settings_get` / `settings_update` removed) |
| `settings` | `settings.html` | `capabilities/settings.json` (new) | `settings_get`, `settings_update`, `settings_about`, `maintenance_status` |

Core permissions in `settings.json`, from the checker's allowed list: `core:event:allow-listen`,
`core:event:allow-unlisten` and `core:window:allow-start-dragging`. There is no `allow-internal-toggle-maximize`: the window is `maximizable: false`, so a double-click on the drag region does nothing.
Later section issues add their commands to `settings.json` only.

## Commands

### `settings_window_open() -> ()` (main)

The settings window opens or re-focuses (single instance; spec decisions 2 and 4). The menu item **Harvey ›
Réglages…** calls the same Rust function directly. Errors: `Internal` if the window cannot be built.

### `main__settings_get(keys: string[] | null) -> SettingsValues` / `main__settings_update(key: string, value: unknown) -> null` (main)

These are WS3 wrappers (`window_alias!`) over the existing `settings_get` / `settings_update`. They have the same
signature and behaviour.

### `settings_get` / `settings_update` (settings)

These are unchanged from #37. Errors from `settings_update`, which `SettingRow` maps:

| `AppError` | When | UI |
|---|---|---|
| `Validation { field: "key", key: "settings.unknown_key" }` | unknown key | catalog message, under the row |
| `Validation { field: <key>, key: "settings.invalid_type" }` | wrong type | catalog message, under the row |
| `Validation { field: <key>, key: <validator key> }` | a validator refused the value | catalog message for that key, under the row |
| `PermissionDenied { resource: "settings" }` | internal key | generic error (a bug) |
| `Maintenance` | DB in maintenance | the banner; the row rolls back |
| `Storage` / `Internal` | — | generic error message under the row |

### `settings_about() -> AboutInfo` (settings)

```ts
type AboutInfo = {
  version: string;               // package version, e.g. "0.1.0"
  build_channel: BuildChannel;   // "dev" | "release" (existing type)
  schema_version: number;        // PRAGMA user_version of the open DB
};
```

It waits for startup like the other service commands. The DB not being ready yet shows the same loading state.

### `maintenance_status() -> MaintenanceState` (settings)

```ts
type MaintenanceState = { active: boolean };
```

It is `true` when `ManagedDb::status()` returns `Held(_)`. A later main-window banner (#66) gets a `main__…`
wrapper.

## Events

| Event (TS name) | Payload | Emitted by | Listened to by |
|---|---|---|---|
| `entity-changed` (existing) | `EntityChanged` | poller; `settings_update` for Device keys | both windows (query invalidation) |
| `maintenance-changed` (new) | `MaintenanceState` (`{ active }`) | `notify_maintenance(app, active)`, called by #65's restore; no producer in this issue | settings window (banner, disabled rows) |
| `menu-action` (existing) | `MenuAction` | menu | main. The `settings` variant is **removed**: Réglages… is handled in Rust. |

## Registry keys (harvey-core `settings!`)

| Key | Type | Scope | Exposure | Default | Written by |
|---|---|---|---|---|---|
| `ui.settings_section` | `SettingsSection` | Device | Ui | `general` | settings webview, on each section change |
| `ui.settings_window_state` | `WindowState` (existing type) | Device | Internal | `{ frame: null }` | Rust, on move/resize (debounced) and close |

```ts
type SettingsSection =
  | "general"            // Général                   (#43)
  | "reference_lists"    // Listes de référence       (#44)
  | "numbering"          // Numérotation              (#72)
  | "calendar"           // Agenda & rappels          (#102)
  | "time_billing"       // Temps & facturation       (#92)
  | "backup"             // Sauvegarde                (#66, #67)
  | "claude_connector"   // Connecteur Claude         (#114)
  | "widget_menu_bar"    // Widget & barre de menus   (#86)
  | "startup"            // Démarrage                 (#47)
  | "about";             // À propos                  (this issue)
```

The enum's order is the display order. The UI's section registry has one entry per variant, in the same order, and a
test checks that the two match.

## UI modules (front)

- `ui/settings.html` and `ui/src/settings/main.tsx`: the second Vite entry (`build.rolldownOptions.input` adds it; the
  spike mode keeps its own input set).
- `ui/src/settings/SettingsApp.tsx`: the window layout (section list and content), the maintenance banner, and the
  `entity_changed` hook.
- `ui/src/settings/sections.ts`: the ordered registry `{ id: SettingsSection, labelKey, icon, component }`.
- `ui/src/settings/SettingRow.tsx` and `SettingGroup.tsx`: the generic row and group (spec decision 9).
- `ui/src/settings/sections/About.tsx` and `Placeholder.tsx`.
- `ui/src/settings/maintenance.ts`: `useMaintenance()`, the initial `maintenanceStatus()` plus the
  `maintenance-changed` listener.
- `ui/src/lib/settings.ts`: the get/update functions come from a `SettingsCommandsProvider`. The main entry passes
  `mainSettingsGet` / `mainSettingsUpdate`, the settings entry `settingsGet` / `settingsUpdate`.
- `ui/src/app/settingsWindow.ts`: `openSettings()` calls `commands.settingsWindowOpen()`. The handling of
  `menu_action` `settings` is removed.
- `ui/src/i18n/fr.json`: the `settings.*` keys from `design/settings-ux.md`.
