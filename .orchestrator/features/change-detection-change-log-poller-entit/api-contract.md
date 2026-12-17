# API contract: #36 change detection

The backend generates `ui/src/bindings.ts` (`cargo test -p harvey-app export_bindings`). The frontend imports from
`@/lib/ipc`, which re-exports the bindings, and never edits `bindings.ts` by hand.

## Command `app_ready`

```rust
#[tauri::command] #[specta::specta]
async fn app_ready(startup: tauri::State<'_, Startup>) -> Result<(), AppError>
```

- It resolves once startup has finished: `Ok(null)` when the DB is open, migrated and the poller is running, or
  `Err(AppError)` with the error that stopped startup.
- It is idempotent and can be called any number of times; each call returns the same stored result.
- These errors are expected, and the error screen handles each one:

  | error | when |
  |-------|------|
  | `schema_mismatch` | the database `user_version` is newer than this build |
  | `migration_failed` | a migration failed and was rolled back |
  | `storage` | the DB file or directory cannot be opened |
  | `maintenance` | another holder has the maintenance lock |
  | `internal` | anything else |

- TS: `commands.appReady(): Promise<{ status: "ok"; data: null } | { status: "error"; error: AppError }>`.
- Capability: `allow-app-ready` in `capabilities/main.json` only.

## Command `app_quit`

```rust
#[tauri::command] #[specta::specta]
fn app_quit(app: tauri::AppHandle) -> Result<(), AppError>
```

- It calls `app.exit(0)`: the process exits and the call usually never resolves. It exists for the startup error
  screen's « Quitter »: `main` has no `core:window:allow-close`, and the core permissions are not widened.
- It never returns an error in practice (`Result` is the command envelope).
- TS: `commands.appQuit(): Promise<{ status: "ok"; data: null } | { status: "error"; error: AppError }>`.
- Capability: `allow-app-quit` in `capabilities/main.json` only.

## Event `entity_changed`

```rust
#[derive(Serialize, Deserialize, Clone, Debug, specta::Type, tauri_specta::Event)]
pub struct EntityChanged { pub entity: String, pub ids: Vec<String>, pub source: EntitySource }

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum EntitySource { App, Mcp, Widget }
```

TS (generated):

```ts
export type EntityChanged = { entity: string; ids: string[]; source: EntitySource };
export type EntitySource = "app" | "mcp" | "widget";
export const events = __makeEvents__<{ entityChanged: EntityChanged }>({ entityChanged: "…" });
// usage: const unlisten = await events.entityChanged.listen((e) => e.payload)
```

The wire name of the event is whatever tauri-specta derives. The frontend only uses `events.entityChanged`, and tests
mock it by that wire name, read from `bindings.ts`.

### Semantics

- `entity` is the `change_log.entity` value (`"person"`, `"matter"`, …), or `"*"` for a wildcard.
- `ids` holds the unique `change_log.entity_id` values of that `(entity, source)` group in this tick, in first-seen
  order. It is `[]` for a wildcard.
- A tick emits one event per `(entity, source)` group, or one wildcard instead of all the groups.
- A wildcard means "anything may have changed: refetch everything". It is emitted on a burst of 1000 or more rows in
  one tick, when `MAX(change_log.id)` drops below the last seen id (restore), and when `maintenance.generation`
  changes.
- The payload never carries field values (NFR-02).

## Frontend API (`ui/src/lib/query/`)

```ts
export function createQueryClient(): QueryClient;               // client.ts
export function useEntityChangedInvalidation(): void;            // entityEvents.ts, mounted once
export function onEntityChanged(listener: (e: EntityChanged) => void): () => void; // entityEvents.ts
export const DEFAULT_DERIVED: readonly string[];                  // ["dashboard", "search"], for every entity
export const DERIVED: Record<string, readonly string[]>;          // per-entity extras, features extend it
```

Query keys follow `[entity, ...rest]`, where `entity` is the `change_log.entity` name. Derived views use their own
root key (`["dashboard", …]`, `["search", …]`).
