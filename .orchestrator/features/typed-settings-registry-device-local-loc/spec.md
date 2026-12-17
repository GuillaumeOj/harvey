# Spec — Typed settings registry, device-local `local.json`, settings commands (#37)

Issue: GuillaumeOj/harvey#37 (epic #5). Spec refs: FR-142, §6.4, §6.5, §6.10, §7.2, §10, NFR-02.
Builds on #34 (`Ctx`, `WriteTx::record`, `Change`, `EntityKey::text`, `CoreError`), #35 (maintenance), #36 (`AppState`,
`entity_changed`, TanStack Query, `From<CoreError> for AppError`), #19 (specta bindings, capabilities, WS3 test) and
#31 (`harvey_db::paths::LocalDir`).

## Goal

Every setting is declared once, typed, with a default, a scope (`Shared` → database, `Device` → `local.json`) and an
exposure (`Ui` → readable/writable by the webview, `Internal` → Rust only). `SettingsService` reads and writes them;
`settings_get` / `settings_update` expose the `Ui` ones to the webview with a per-key typed TypeScript surface.

## Decisions taken against the issue text

1. **Device file path = the existing `LocalDir`.** #31 already resolves the device-local directory:
   `HARVEY_LOCAL_DIR` if set, else `~/Library/Application Support/com.harvey[.dev]/` (the app identifiers are
   `com.harvey` / `com.harvey.dev`), file `local.json` (`LocalDir::local_settings()`). `docs/database.md`,
   `docs/dev-setup.md` and the e2e harness (which sets a temp `HARVEY_LOCAL_DIR`) rely on it. The issue's
   `com.fusily.harvey` and `$HARVEY_DATA_DIR/device/local.json` predate that work; we keep `LocalDir` and do not add a
   second override. Tests stay hermetic through `HARVEY_LOCAL_DIR` or an explicit path.
2. **One real exposed key: `widget.reference_only`** (Shared, Ui, `bool`, default `true`, FR-84). The issue declares
   only `ui.window_state`, which is Internal, so the generated `SettingsValues` would be empty and the UI helper could
   not be typed or tested against a real key. Declaring the key costs nothing; #86 implements its behaviour.
3. **Test keys live in a test registry, not behind `cfg(test)` in the production table.** `SettingsService` takes a
   `&'static Registry`; the production one is `settings::registry::REGISTRY`. Tests build their own registry with the
   macro (int with a range validator, enum, small struct, Device+Ui, Shared+Internal…). `bindings.ts` is generated
   from the production registry only.
4. **Device-scoped updates emit `entity_changed`.** The change poller only sees `change_log`, and device writes are not
   in it. So `settings_update` on a `Device` key emits `entity_changed { entity: "settings", ids: [key], source: "app" }`
   itself, so every window refreshes. Shared updates are left to the poller (§6.9.5).

## Registry (`harvey-core::settings::registry`)

- Declared with one declarative macro (`settings! { … }`) in `crates/harvey-core/src/settings/registry.rs`: the single
  table every feature extends with its own keys. Value types may live in their domain module.
- Each entry: `key` (`domain.name`, `[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*`: also a valid `EntityKey::text`), Rust type
  (`Serialize + DeserializeOwned + specta::Type + PartialEq + Clone + Send + Sync + 'static`), `default`,
  `scope: Shared | Device`, `exposure: Ui | Internal`, optional `validate: fn(&T) -> Result<(), CoreError>`.
- The macro generates:
  - a typed handle per key, `pub const WIDGET_REFERENCE_ONLY: Setting<bool>` (key, scope, exposure, default fn,
    validator), for Rust callers;
  - `pub static REGISTRY: Registry`, the type-erased table (lookup by key; `default_json()`; `decode_json(&Value)`
    → typed check + validator → `Result<Value, CoreError>`);
  - `SettingsValues`: a struct with one optional field per **Ui** key, serde-renamed to the dotted key,
    `skip_serializing_if = "Option::is_none"`, `#[specta(optional)]` → TS `{ "widget.reference_only"?: boolean }`.
    Exported through specta into `ui/src/bindings.ts`, plus `SettingKey` (= `keyof SettingsValues`).
- Keys declared now:

  | Key | Type | Scope | Exposure | Default |
  |---|---|---|---|---|
  | `ui.window_state` | `WindowState { frame: Option<WindowFrame { x, y, width, height }>, sidebar_collapsed: bool }` | Device | Internal | `{ frame: None, sidebar_collapsed: false }` |
  | `widget.reference_only` | `bool` | Shared | Ui | `true` |

  `ui.window_state` is declared only: saving and restoring the window frame is not wired in this issue.
- A unit test walks `REGISTRY`: keys unique and well formed, every default passes its validator and round-trips
  through JSON, every Ui key is in `SettingsValues`.

## Storage

### Shared → `settings` table (exists since #33: `key`, `value_json`, audit columns)

- Read: `SELECT value_json FROM settings WHERE key = ?` (or every row for `get_all_exposed`). No row → default.
  A row whose value no longer decodes or validates → default, `tracing::warn!(key, "stored setting invalid; using
  default")` (key only, never the value). Rows whose key is not in the registry are ignored and left in place.
- Write: one `ctx.write` transaction: read the current row, upsert (`INSERT … ON CONFLICT(key) DO UPDATE`,
  `updated_at` via `tx.touch`, `created_by`/`updated_by` = actor), then `tx.record(…)` with entity `settings`,
  `entity_id = EntityKey::text(key)`:
  - first write: `Change::create("settings", key, {"value": new})`;
  - later writes: `Change::update("settings", key, {"value": old}, {"value": new})`.
- Writing the value already effective (the stored one, or the default when there is no row): **no-op**, no row, no
  `change_log`, no event. Compare before opening the write transaction (the #34 guard forbids an `Ok` write
  without `record`).
- Defaults are never written. There is no reset in this issue.

### Device → `local.json`

- Format: `{ "version": 1, "values": { "<key>": <value> } }`. Unknown keys in `values` and unknown top-level fields
  are kept on rewrite. A file with `version > 1` is read the same way (keys decoded one by one) and its version is kept.
- File code in **`harvey-db`** (`harvey_db::local_settings`, it owns paths and already does file I/O):
  `LocalSettingsFile::new(path)` with `load(now) -> Result<Map<String, Value>, DbError>` and
  `save(&Map<String, Value>) -> Result<(), DbError>`.
  - Missing file → empty map. Directory created `0700` if missing; file written `0600`.
  - Atomic write: temp file in the same directory (`local.json.tmp-<pid>-<n>`, `0600`) → write → `fsync` → `rename`
    → `fsync` the directory.
  - Corrupt or unreadable (not JSON, `values` not an object): `tracing::warn!` without contents, rename it to
    `local.json.corrupt-<UTC timestamp from now>`, return an empty map (defaults).
- **`DeviceStore` trait in `harvey-core`** (`settings::device`): `load() -> Result<Map, CoreError>`,
  `save(&Map) -> Result<(), CoreError>`. Implemented in `harvey-core` for `harvey_db::LocalSettingsFile` (I/O stays in
  `harvey-db`; `harvey-db` cannot depend on `harvey-core`) and by `MemoryDeviceStore` (in-memory fake, public under
  the `test-util` feature and in tests). I/O errors → `CoreError::Storage`.
- `SettingsService` loads the device map once (lazily) and caches it; writes go through a `Mutex` (read-modify-save,
  update the cache only after a successful save). Only Harvey.app builds a `SettingsService` with the file store;
  `harvey-mcp` and the widget never read `local.json`.
- Device writes are **not** in `change_log` (not shared data, not restored, not undoable by MCP). Documented in
  `docs/database.md` (Settings section) together with the rest of this design.

## `SettingsService` (`harvey-core::settings`)

`SettingsService::new(registry: &'static Registry, device: Arc<dyn DeviceStore>)`. Methods take `&Ctx` like every
service.

| Method | Use | Rules |
|---|---|---|
| `get<T>(&ctx, Setting<T>) -> Result<T, CoreError>` | Rust callers, any key | stored value (validated) or default |
| `get_exposed(&ctx, keys: Option<&[String]>) -> Result<Map<String, Value>, CoreError>` | `settings_get` | `None` → every Ui key; defaults filled |
| `update(&ctx, key: &str, value: Value) -> Result<Scope, CoreError>` | `settings_update` (webview) | key known, exposure Ui, type and validator pass; returns the scope so the command knows to emit |
| `update_internal<T>(&ctx, Setting<T>, T) -> Result<(), CoreError>` | Rust callers, any exposure | validator passes |

Errors (all `CoreError`, keys and names only, NFR-02):

| Case | Error |
|---|---|
| unknown key (read or write) | `Validation { field: "key", key: "settings.unknown_key" }` |
| JSON does not decode into the key's type | `Validation { field: <the key>, key: "settings.invalid_type" }` |
| validator refuses | the validator's own error |
| Internal key through `get_exposed` / `update` | `PermissionDenied { resource: "settings" }` |
| `update` / `update_internal` with an actor whose source is not `app` | `PermissionDenied { resource: "settings" }` (no MCP or widget settings writes in v1) |
| device file cannot be written | `Storage` |

`get_exposed` returns a JSON map; the command turns it into `SettingsValues` (`serde_json::from_value`), so a mismatch
between the registry and `SettingsValues` is a test failure, not a runtime one.

## Tauri commands (`harvey-app`, §10 names)

- `settings_get(keys: Option<Vec<String>>) -> Result<SettingsValues, AppError>` — exposed keys only, defaults filled;
  `None` → all of them.
- `settings_update(key: String, value: serde_json::Value) -> Result<(), AppError>` — for a Device key, then emits
  `entity_changed { entity: "settings", ids: [key], source: "app" }`.
- Both wait for `Startup::services()` like every data command; errors through `From<CoreError> for AppError`.
- `AppState` gains a `SettingsService` built at boot with `LocalSettingsFile::new(local_dir.local_settings())`.
  `LocalDir::resolve()` runs in `prepare_startup` next to `DataDir::resolve()`; a failure is a startup error
  (`AppError::from_startup`).
- Registered in `commands/names.rs`, `collect_commands!` and **only** `capabilities/main.json` (`allow-settings-get`,
  `allow-settings-update`). The settings window capability comes with #42, which moves them (and adds a `main__…`
  wrapper with `window_alias!` if the main window still needs one). The PR body says so.
- No path crosses IPC: keys and JSON values only; Internal keys are refused.

## Frontend (`ui/src/lib/settings.ts`)

- `useSetting<K extends SettingKey>(key: K)` → `useQuery({ queryKey: ["settings", key], queryFn })`, data typed
  `NonNullable<SettingsValues[K]>`; `queryFn` calls `commands.settingsGet([key])` through `unwrap`.
- `useUpdateSetting()` → `useMutation` taking `{ key: K, value: SettingsValues[K] }`; calls
  `commands.settingsUpdate(key, value)` through `unwrap`; on success invalidates `["settings", key]`.
- `entity_changed` for entity `settings` already invalidates `["settings", …]` by prefix (#36): nothing to add to
  `DERIVED`.
- Errors surface as `IpcError` (French copy from `messageFor`). Add message keys `settings.unknown_key` and
  `settings.invalid_type` to `ui/src/lib/errors.ts` if it maps validation keys.

## Tests and acceptance

- `harvey-core` unit tests (test registry, `MemoryDeviceStore`, temp DB, `FakeClock`): typed get/default, update and
  `change_log` row (create then update, sides `{"value": …}`), no-op on unchanged value, unknown key, wrong type,
  validator error, Internal key refused, MCP actor refused, stored invalid value → default, device round trip without
  `change_log`.
- **Simulated restore**: write a Shared and a Device value, replace the database contents (delete the `settings` rows
  or swap in a fresh migrated database), reopen the service: Shared value back to default, Device value unchanged.
- `harvey-db` integration test for `LocalSettingsFile`: atomic write (no temp file left, content complete), `0600` file
  / `0700` dir, corrupt file → `local.json.corrupt-<ts>` kept and empty map, unknown keys and top-level fields kept,
  missing file.
- `harvey-app`: command tests (get all/subset/unknown/internal, update ok/invalid type/internal, device update emits
  the event), bindings contain `SettingsValues`, `settingsGet`, `settingsUpdate`; `commands_list_matches_the_builder`
  and the WS3 capability test pass; `ui/src/bindings.ts` regenerated.
- Vitest for `useSetting` / `useUpdateSetting` with `mockIPC` (value, default, error, invalidation after update).
- Coverage: `harvey-core` ≥ 90 %, `harvey-app` ≥ 70 %, `ui/` ≥ 90 %. CI: `test-rust`, `test-ui`, lint jobs.

## Out of scope

Settings window and sections (#42 and per-section issues), firm profile (#43), feature keys other than
`widget.reference_only` (their owning issues), saving the window frame into `ui.window_state`, a reset-to-default
command.

## Plan of tasks

1. **back — core and storage** (plan first): `harvey_db::local_settings`, `harvey-core::settings` (registry macro,
   `REGISTRY`, `SettingsValues`, `DeviceStore`, `MemoryDeviceStore`, `SettingsService`), tests, `docs/database.md`.
2. **back — app wiring** (after 1): `AppState`, `LocalDir` at startup, the two commands, device-change event, names,
   capability, bindings, tests.
3. **front — UI helper** (after 2): `ui/src/lib/settings.ts`, error keys, Vitest.

No design work: this issue has no visible UI (see `ux-brief.md`).
