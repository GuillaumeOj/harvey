# Change detection: change_log poller, `entity_changed`, TanStack Query invalidation (#36)

Spec refs: §6.2, §6.4, §6.9, §6.9.5, §10, NFR-02, NFR-08. Depends on #19 (closed), #34 (closed; merged on GitHub
`main`). #35 (maintenance lock) is still open: only its holder half exists, and `ManagedDb` does not yet.

## Goal

Harvey.app opens the shared database at startup, migrates it, and polls `change_log` every second on its own
read-only connection. For every change, whatever its source (app, MCP, widget), it emits a typed `entity_changed`
event. The React side turns these events into TanStack Query invalidations, so the UI refreshes without a manual
reload. If startup fails, the window shows a blocking error screen instead of the app.

## Base branch

The integration branch was cut from a stale local `main` that has no crates. Before any task starts, the integration
worktree must be rebased onto the fetched `origin/main`, which contains #31–#34. Tasks are created in `backlog` and
moved to `ready` only once the rebase is done.

## Decisions

1. **Plain `Db`, not `ManagedDb`.** #35's client half (`ManagedDb`) does not exist yet. `AppState` holds
   `Arc<Db>`, and a `TODO(#35)` marks where it becomes `ManagedDb`. The migration runner uses
   `harvey_db::maintenance::MaintenanceHooks` if that type is on `main` when the backend task starts, and otherwise
   `NoopHooks` with a `TODO(#35)`. The pre-migration snapshot hook stays a no-op (#64).
2. **Restore safety does not wait for #35.** Each tick, the poller reads `maintenance.generation` from the row that
   #33 already created, next to `MAX(change_log.id)`. A changed generation, or `MAX(id) < last_seen`, is a
   reset: `last_seen = max_id` and the stored generation becomes the current one (see decision 6). This meets the "do not merge without restore-safe handling" note.
3. **Pause hook for #65.** The poller exposes `pause()`/`resume()` (or a guard) on its handle. The restore engine
   (#65) will call it while the app holds the maintenance lock. Nothing calls it in this feature: it is tested
   directly.
4. **Startup runs in the background, and the window opens at once.** `setup` manages a `Startup` state, spawns the
   startup sequence on the Tauri async runtime and creates the main window right away. Migrations can take a while,
   so the main thread is never blocked. The UI shows a neutral loading state until the new command `app_ready`
   resolves. `app_ready` waits for startup to finish and returns `Ok(())` or the `AppError` that stopped it. Later
   commands reach the services through `Startup::services().await?`, which waits the same way and returns the same
   error. No command ever reads a half-initialised state.
5. **Second instance → quit.** If the non-blocking exclusive `flock` on `harvey-app.lock` is already held, another
   Harvey.app runs. The new process logs `another instance holds the app lock` and exits with code 0 before it
   creates a window. Focusing the other instance would need cross-process IPC or a single-instance plugin. macOS
   already refocuses a running bundle when it is launched normally, so v1 does not do it.
6. **Wildcard `source`.** The first probe sets the baseline `(max_id, generation)`.
   A burst is 1000 rows or more in one tick: it emits one wildcard carrying the `source` of the last row read, and
   `last_seen` jumps to that tick's probe `max_id`. A reset (generation change, or ids going down) sets
   `last_seen = max_id` and `generation = current`, and emits one wildcard with source `app` (only Harvey.app
   migrates or restores), with no row fetch that tick.
7. **Event permission.** Tauri 2's `core:event:allow-listen` has no per-event scope. `capabilities/main.json` already
   grants it to `main` only, and that is the gate. No new permission entry is needed.
8. **Startup copy is separate from `errorMessages`.** The blocking screen has its own title and body per error kind.
   For example, `SchemaMismatch` at app startup reads « Cette base de données a été créée par une version plus
   récente de Harvey. Mettez Harvey à jour. », not the MCP-oriented « Ouvrez Harvey pour mettre à jour. ». The copy is
   in `ux-brief.md`.

## Scope

### Backend (`crates/harvey-db`, `crates/harvey-app`)

- **harvey-db**: a public factory for a dedicated read-only pool of size 1 on the database file, using the same
  `connect_options` (pragmas, busy timeout) as the `Db` pools, for example `Db::open_read_only_pool(&self)` or
  `connect::read_only_pool(&DataDir, Duration)`. It is never a reader from the shared pool.
- **Startup sequence** (`harvey-app/src/startup.rs`):
  1. `install_panic_hook()`;
  2. `telemetry::init("harvey-app")`;
  3. `DataDir::resolve()`;
  4. take the non-blocking exclusive `flock` on `data_dir.app_lock()`, held in `AppState` until exit (it is already
     held → decision 5);
  5. `Db::open(DbConfig::new(dir, OpenRole::App))`;
  6. `migrate::run(&db, &hooks)` (decision 1);
  7. start the change feed;
  8. mark startup `Ready`.

  Steps 1–4 run synchronously in `run()`/`setup`, before the window exists (step 4 needs the path from step 3). If
  step 3 fails, the error is stored as the startup result, steps 4–8 are skipped and the window still opens, so the
  blocking error screen can show it. Steps 5–8 run in the background task. Every failure maps to `AppError`, for example `SchemaMismatch` for a newer `user_version` and
  `MigrationFailed` for a failed run. A failure is logged by kind only and stored as the startup result.
- **`AppState`**: `Arc<Db>` (`TODO(#35)`), `Arc<dyn Clock>` (`SystemClock`), the app-lock guard, the change-feed
  handle, and `fn ctx(&self) -> Ctx` with `Actor::app()`.
- **`impl From<CoreError> for AppError`** maps the 9 variants 1:1, with a test per variant. `NotFound { entity }`
  becomes `NotFound`, and the `&'static str` fields become `Ident`.
- **Change feed** (`harvey-app/src/change_feed.rs`, Tauri-free):
  - A `ChangeLog` trait with `async fn probe() -> (max_id, generation)` and `async fn rows_after(id, limit)`. The real
    implementation is the dedicated pool; the fake is in-memory for unit tests.
  - A pure `step(state, probe, rows) -> (state, Vec<EntityChanged>)`-style core. It covers grouping by
    `(entity, source)` with unique ids in first-seen order, the burst wildcard, the ids-went-down wildcard and the
    generation wildcard.
  - The runner uses `tokio::time::interval(period)` with `MissedTickBehavior::Skip` and an injected
    `emit: Fn(EntityChanged)` callback. `period` is 1 s in the app, and tests pass a smaller one. It also provides
    `pause()`/`resume()` and stops when its handle is dropped or shut down.
  - The first probe sets the baseline: `last_seen = COALESCE(max_id, 0)` and the current generation, so history is
    never replayed.
  - A failed query is logged by kind and retried on the next tick. The poller never stops on an error.
- **Event**: `EntityChanged { entity: String, ids: Vec<String>, source: EntitySource }` with
  `#[derive(Serialize, Deserialize, Clone, specta::Type, tauri_specta::Event)]`, registered with
  `collect_events![EntityChanged]`. `EntitySource` is `"app" | "mcp" | "widget"`. Event payloads carry ids only.
- **Command** `app_ready() -> Result<(), AppError>`, added to `COMMANDS`, `capabilities/main.json` (`allow-app-ready`)
  and the bindings. `ui/src/bindings.ts` is regenerated by `cargo test -p harvey-app export_bindings`.
- New harvey-app dependencies come from the workspace, pinned exactly: `tokio` (`time`, `sync`, `rt`, `macros`),
  `sqlx`, `tracing`, `harvey-db` if needed directly, and `tempfile` as a dev-dependency.

### Frontend (`ui/`)

- `@tanstack/react-query`, pinned exactly. `ui/src/lib/query/client.ts` exports `createQueryClient()` with
  `staleTime: 30_000`, `refetchOnWindowFocus: false`, and a `retry` that allows up to 3 retries only when the error
  is an `IpcError` of kind `storage` or `maintenance`.
- `ui/src/lib/query/README.md` sets the query-key convention: the first element is the `change_log.entity` name.
- `ui/src/lib/query/entityEvents.ts`:
  - `useEntityChangedInvalidation()`, mounted once under the provider;
  - `onEntityChanged(listener) => unsubscribe`, for #52;
  - a `DERIVED` dependency map (`dashboard`, `search` for every entity; features extend it);
  - coalescing over 100 ms, where a wildcard means `invalidateQueries()` for everything.
- `main.tsx` adds a `QueryClientProvider` and a `StartupGate`. The gate calls `app_ready`. Until it answers, it shows
  the loading state. On `Err`, it shows the blocking error screen (design from `ui`, copy from `ux-brief.md`). On
  `Ok`, it renders `<App />` and mounts the invalidation hook.
- Tests use Vitest, `mockIPC` and event mocks. Coverage stays ≥ 90 %.

### Design

The `ux` node finalises the startup states (loading, blocking error) and their copy. The `ui` node turns them into a
frame or frames exported under `.orchestrator/features/change-detection-change-log-poller-entit/design/`.

## Acceptance criteria (from #36)

- Startup opens the DB in the App role, migrates, and starts the poller. A DB with a newer `user_version` shows the
  blocking error.
- Rows inserted by a second `Db` produce `entity_changed` within ~1 s, grouped per `(entity, source)` with unique
  ids.
- Old rows are not replayed. A burst of 1000 rows or more produces one wildcard. A lower `MAX(id)` or a changed
  generation produces a wildcard, and the poller recovers.
- `EntityChanged` and `appReady` are in `ui/src/bindings.ts`, and listening is granted only by
  `capabilities/main.json`.
- The UI hook invalidates the `[entity]`, `dashboard` and `search` queries, and a wildcard invalidates everything
  (Vitest with mocked events).
- `From<CoreError> for AppError` is tested per variant.
- Coverage: `harvey-app` ≥ 70 %, `ui/` ≥ 90 %. CI jobs `test-rust`, `test-ui` and `lint-*` pass, and the bindings
  check is clean.

## Out of scope

`maintenance_changed` and the maintenance overlay (#65/#66), the editor conflict UX (#52), per-feature dependency-map
entries, settings and reference commands (#37/#39), and `ManagedDb` (#35).

## Tasks (planned)

| id | node | depends on | content |
|----|------|-----------|---------|
| T1 | back (opus) | — | harvey-db read-only pool, harvey-app startup/state, `From<CoreError>`, change feed, event, `app_ready`, bindings |
| T2 | ux | — | Startup states and copy (loading, blocking error per kind, second-instance behaviour) → hand off to ui |
| T3 | ui | T2 | Frames for the loading and blocking error screens, exported to `design/` |
| T4 | front | T1, T3 | TanStack Query client, key convention, entity events hook, `StartupGate` and error screen, tests |
