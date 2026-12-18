# Settings window: ⌘,, sections skeleton, own capability (#42)

Spec refs: FR-140, FR-141, FR-142, §6.10, §10 (`settings_get` / `settings_update`), §9.1. It depends on #37 (settings
registry, `local.json`, `settings_get` / `settings_update`) and #40 (shell, i18n, theme, shortcut layer, sidebar
« Réglages » stub). Both are closed and merged; the integration branch starts at `e17af00` (PR #254, #40).

## Goal

Settings get their own Tauri window (label `settings`), like the Réglages window of a native Mac app. It opens from
the sidebar « Réglages », from the menu **Harvey › Réglages…** and with `⌘,`. Only one instance exists. It opens on
the section shown last. It has its own capability file that lists only the commands it uses. The window lists the ten
sections in the order the issue gives, with their exact French labels. À propos is built in full. The other nine
sections are placeholders that later issues fill in. A generic `SettingRow` (read, autosave, validation error) is
ready for those issues. A maintenance banner disables editing while the database is in maintenance.

## Design first

`ux` writes `design/settings-ux.md` from `ux-brief.md`, then hands off to `ui`. `ui` builds the frames from the issue
in the shared **Harvey.figcraft** on Google Drive, on a new page named `Settings window`, never in a `.figcraft` file
in the repo. The frames are hi-fi, light and dark, and use the `Harvey · Couleurs` / `Harvey · Dimensions` variables
and the Brand guide components. Lucide icons are component instances. `ui` exports PNGs under `design/` and writes a
`design/README.md` that maps each element to a token or class and holds a WCAG AA contrast table. I check the design,
then you validate it, and only then does the settings UI task start. `ui` then reviews `front`'s work. `back` does not
depend on the design and starts at once.

## Decisions

1. **Window.** The window is declared in `tauri.conf.json` with label `settings`, `url: "settings.html"` and
   `create: false`, so the config holds its attributes. Rust builds it on demand with the same navigation and
   new-window guards as `main`. It has an overlay title bar and the macOS `sidebar` vibrancy, like `main`; `ux` and
   `ui` set the size. My proposal is 760 × 540, minimum 640 × 460, resizable, not fullscreen-able. It is not a child
   or modal window of `main`: like the Réglages of a native Mac app, it is a normal window that opens in front and
   takes focus.
2. **Single instance and placement.** `settings_window_open` runs this logic:
   - If the window exists, it is unminimized, shown and focused.
   - If it does not, it is created at the saved frame. With no saved frame, or a saved frame that is no longer
     on any screen, it is centred over the main window's frame (or on the main monitor if `main` is not open).
   The logic sits behind a small `WindowManager` trait, so unit tests run it with a fake (exists → focus, missing →
   create, frame clamping).
3. **Navigation pattern: a sidebar list of sections**, as in macOS System Settings (Ventura+). Ten sections do not
   fit as toolbar tabs. `ux` confirms this.
4. **Opening paths.**
   - Sidebar « Réglages » and the `⌘,` keystroke in the main webview call `commands.settingsWindowOpen()`. This
     replaces the `openSettings()` stub in `ui/src/app/settingsWindow.ts`.
   - The menu item **Harvey › Réglages…** (`⌘,`) is handled **in Rust**: the menu handler calls the same open
     function directly, with no `menu_action` round trip through `main`. So it works whichever window has focus. The
     `MenuActionKind::Settings` variant and its handling in the webview are removed.
   - Whatever path opens the window, the outcome is the same, so a double fire is harmless (single instance).
5. **Device-local window state: two new registry keys.**
   - `ui.settings_window_state: WindowState` (Device, **Internal**, default no frame). Rust saves it on move and
     resize (debounced) and on close, and reads it when it creates the window. It reuses #37's
     `WindowState` / `WindowFrame`.
   - `ui.settings_section: SettingsSection` (Device, **Ui**, default `general`). This is the last section shown.
     The settings webview reads and writes it through `settings_get` / `settings_update`, so a reopen restores it.
     `SettingsSection` is a snake_case enum generated into `bindings.ts`. Its values are listed in
     `api-contract.md`.
   Both keys live in `local.json` and never in the DB (FR-142), so a restore never overwrites them.
6. **Capabilities: one file per window, each command in exactly one.**
   - New file `capabilities/settings.json`, scoped to window `settings`. It grants the event listen and unlisten
     permissions and window dragging (not `internal-toggle-maximize`: the window cannot zoom, `maximizable: false`), and the commands
     `settings_get`, `settings_update`, `settings_about` and `maintenance_status`. Later section issues add their
     commands here only.
   - `settings_get` / `settings_update` **move** out of `main.json`. The main window still reads and writes
     `ui.sidebar_collapsed`, so it gets the WS3 wrappers `main__settings_get` / `main__settings_update`, generated
     with `window_alias!` and granted only in `main.json`. This clears #37's `TODO(#42)`.
   - `settings_window_open` is in `main.json` only. The settings window does not need it.
   - The existing capability checker (`capabilities.rs`) already enforces "each command in exactly one file". Its
     test must cover the real files, with `settings.json` included, and assert that the `settings` window exists
     there.
7. **Frontend: second Vite entry, no router.** `ui/settings.html` loads `ui/src/settings/main.tsx`, built by Vite as
   a second input next to `index.html`. It reuses the theme (`app.css`), the i18n catalog, the query client and the
   `entity_changed` invalidation hook. The selected section is the `ui.settings_section` setting itself, so the
   window needs no TanStack Router. Sections are a **registry** (`ui/src/settings/sections.ts`): an ordered list of
   `{ id, labelKey, icon, component }`. À propos registers its own component; the nine others register the shared
   placeholder. A later issue replaces one entry's component and touches nothing else.
8. **Settings helpers pick their command by window.** `ui/src/lib/settings.ts` (`useSetting` / `useUpdateSetting`)
   takes its get/update functions from a small context. The main entry provides the `main__…` wrappers; the settings
   entry provides `settingsGet` / `settingsUpdate`. Query keys stay `["settings", key]`.
9. **`SettingRow`** (`ui/src/settings/SettingRow.tsx`) is bound to one `SettingKey`, typed by `SettingsValues`.
   - It renders a label, help text and a control given as a render prop: `(value, onChange, { disabled, invalid })`.
   - It reads with `useSetting` and writes with `useUpdateSetting`. A toggle or select saves at once. A text input
     saves on blur, on `↩`, or after a 600 ms debounce.
   - On success it shows « Enregistré » for about 2 s.
   - On `AppError::Validation` it shows the catalog message for that error's key under the control, and the
     optimistic value rolls back.
   - It is disabled while maintenance is on.
   Groups of rows use `SettingGroup` (title, rows). The real controls of the form kit (#41, built in parallel) are
   not needed here. `SettingRow` stays control-agnostic, so it does not wait for #41 or conflict with it. Its tests
   use plain inputs.
10. **Maintenance.**
    - New event `maintenance_changed { active }` (specta, kebab name `maintenance-changed`).
    - New read-only command `maintenance_status() -> { active }` for the state at mount, built on
      `ManagedDb::status()` from #35.
    - The app emits the event through a helper `notify_maintenance(app, active)`. The restore engine (#65) is the
      only thing that holds the lock while the app runs, and it will call that helper. This issue ships the helper
      and its test but no producer.
    - The settings webview shows a banner and disables every `SettingRow` while `active` is true.
    - The main window's banner is #66's job.
11. **À propos.** A new command `settings_about() -> AboutInfo` returns:
    - `version` (package version);
    - `build_channel` (`dev` | `release`, reusing `BuildChannel`), shown as « Développement » / « Production »;
    - `schema_version`, the `PRAGMA user_version` of the open DB.
    The UI adds:
    - the app icon (bundled PNG from `brand/icon/preview/`);
    - the font licences, static in the catalog: Inter, Newsreader and JetBrains Mono, each under SIL Open Font
      License 1.1;
    - the « Données stockées localement » paragraph (copy from `ux`).
    **The schema documentation link is left out.** `docs/schema.md` is not bundled in the app, and opening external
    links needs the Rust link opener from #48. À propos keeps a place for the link, and #48 can add it.
12. **Cross-window freshness.** Nothing new is needed.
    - A Shared key goes through `change_log`, and the poller then emits `entity_changed` to every webview.
    - A Device key update already emits `entity_changed` from `settings_update` (#37).
    Both entries mount `useEntityChangedInvalidation()`. A test checks that the settings entry refetches on the event.
13. **Closing never quits.**
    - The settings window closes normally and saves its frame first.
    - If it was the last window open, the app does not exit (`RunEvent::ExitRequested` is prevented for that
      case), and a Dock click (`RunEvent::Reopen`) shows the main window again (it is recreated if it was closed).
    - Quitting stays `⌘Q` / Harvey › Quitter.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | ux | Settings window UX spec (`design/settings-ux.md`) | — |
| 2 | ui | Settings window hi-fi frames in Harvey.figcraft, exports and token map | 1 |
| 3 | back | Settings window, capability, commands, menu, maintenance event, registry keys | — |
| 4 | front | Settings entry, sections registry, SettingRow, À propos, maintenance banner, open wiring | 2, 3 (design validated by you first) |

Module ownership, so the branches do not conflict:
- `back` owns `crates/**`, `tauri.conf.json`, `capabilities/**` and the regenerated `ui/src/bindings.ts`.
- `front` owns `ui/**` (except `bindings.ts`) and the catalog.
- `ux` and `ui` write only under this feature folder's `design/` and `brand/`.

## Acceptance criteria

These are the issue's criteria, made concrete:
- The design is produced in Harvey.figcraft and validated before task 4 starts.
- The window opens from the sidebar, from the menu and with `⌘,`. Only one instance exists. It reopens on the last
  section and at its last frame.
- `capabilities/settings.json` is scoped to `settings` and lists only the four commands. `settings_get` and
  `settings_update` are no longer in `main.json`. The checker test passes on the real files.
- The ten sections are in order with their exact French labels. À propos shows the version, schema version, build,
  licences and the local-data paragraph.
- `SettingRow` autosaves, shows « Enregistré » and maps validation errors. This is tested with a `cfg(test)` key or
  mocked IPC.
- The window state is only in `local.json`.
- While `maintenance_changed` reports `active`, the banner shows and the inputs are disabled.
- Closing the settings window never quits the app.
- Tests: Rust command and menu handler tests (single instance via the fake `WindowManager`), the capability check,
  and Vitest for navigation, `SettingRow`, maintenance and À propos.
- Coverage: UI ≥ 90 %, `harvey-app` ≥ 70 %.
- CI jobs `lint-rust`, `test-rust`, `lint-ui` and `test-ui` pass.

## Out of scope

- Section contents: #43 Général, #44 Listes de référence, #72 Numérotation, #102 Agenda & rappels, #92 Temps &
  facturation, #66 / #67 Sauvegarde, #114 Connecteur Claude, #86 Widget & barre de menus, #47 Démarrage.
- A producer of `maintenance_changed` (#65) and the main window's maintenance banner (#66).
- The form kit controls (#41).
- The schema documentation link and the link opener (#48).
