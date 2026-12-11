# Spec: harvey-core skeleton — services, repository, change_log on every mutation, redaction, panic hook (#34)

Issue: [#34](https://github.com/GuillaumeOj/harvey/issues/34), epic #5. Builds on #31 (`Db`, `DbError`,
`harvey_db::{write, read}` with `BEGIN IMMEDIATE` + bounded retry) and #33 (`Id`, `EntityId<T>`, `SEEDED_USER_ID`,
`UtcInstant`, `LocalDate`, `Clock`, `SystemClock`, `FakeClock` behind `test-util`, table `change_log`).

Spec refs: §6.4, §7.1, §10, §11, FR-08, FR-43, FR-165, NFR-02.

Backend only: no UI, no Tauri command, no frontend task. Work lives in `crates/harvey-core`, plus two-line wiring in
`crates/harvey-mcp` and `crates/harvey-bench`, workspace pins in `Cargo.toml`, and `docs/architecture.md`.

> **Base.** The integration branch must contain #31–#33 (`crates/harvey-db` with `tx.rs`, `id.rs`, `time.rs`,
> `0001_base.sql`) before any task starts.

## 1. Naming against the brief

The issue text predates #33. Where they differ, #33's types win:

| Brief says | Use |
| --- | --- |
| `Timestamp` (`touch`, `tx.now()`, `ensure_version`) | `harvey_db::time::UtcInstant` (millisecond, fixed-width text) |
| `user_id: Id` in `Actor` | `UserId` (`EntityId<User>`) |
| constraint **name** in `DbError` | `DbError::Sqlite { constraint: Option<String> }`: an identifier-only column list such as `matter.reference` (#31) |

## 2. Dependencies (exact pins, `[workspace.dependencies]`)

| Crate | Where | Notes |
| --- | --- | --- |
| `serde_json` | `harvey-core` normal dep (already pinned) | `Change.before/after` |
| `serde`, `specta`, `thiserror`, `sqlx`, `tokio` | `harvey-core` (already pinned) | units derive; `sqlx` only for the `SqliteConnection` type |
| `tracing` | new, exact pin | `harvey-core` and the binaries |
| `tracing-subscriber` | new, exact pin, `default-features = false`, `fmt` + `std` (+ `env-filter` if needed) | `telemetry::init` |
| `proptest`, `tempfile`, `tokio` (`rt`, `macros`) | dev-deps of `harvey-core` | `harvey-db` dev-dep with `test-util` (+ `migrate` for the test DB) |

`harvey-core` gains a `test-util` feature forwarding `harvey-db/test-util` (re-exports `FakeClock`).
`cargo deny --locked check` and `scripts/deps-exact.ts` stay green.

## 3. Crate layout (`crates/harvey-core/src`)

```text
lib.rs          re-exports: Id, EntityId, Entity, UserId, SEEDED_USER_ID, UtcInstant, LocalDate, Clock,
                SystemClock, FakeClock (feature test-util), Db; `migrate` (feature migrate, unchanged)
actor.rs        Source, Actor
ctx.rs          Ctx
error.rs        CoreError, From<DbError>
repo.rs         Repository, WriteTx, Change, Action, touch, ensure_version, redact_change_log, richtext diff policy
units.rs        Cents, Seconds, RateCents, Milli, BasisPoints, round_half_up
privacy.rs      Redacted<T>, redacted_debug! macro
telemetry.rs    init(target), install_panic_hook()
contacts/ matters/ numbering/ notes/ files/ time/ billing/ calendar/ backup/ search/ settings/ reference/
mcp_policy/ dashboard/ richtext/      each a mod.rs with only a `//!` doc naming the owning epic and what will live there
```

Domain modules are **empty** (doc comment only). No service structs, no stub methods. `time/` is the time-tracking
domain (epic), not the clock: the clock stays `harvey_db::time`, re-exported at the crate root.

## 4. `Actor`, `Ctx`

- `enum Source { App, Mcp, Widget }`, `as_str()` → `"app" | "mcp" | "widget"` (matches the `change_log` CHECK);
  serde lowercase.
- `struct Actor { pub source: Source, pub user_id: UserId }`, `Actor::app()`, `Actor::mcp()`, `Actor::widget()` →
  `SEEDED_USER_ID`. `Copy`, `Debug`.
- `struct Ctx { db: Arc<Db> (or Db if Db: Clone), clock: Arc<dyn Clock>, actor: Actor }`: `Clone` is cheap (Arcs
  only). `Ctx::new(db, clock, actor)`, accessors, `with_actor(Actor) -> Ctx`. `ctx.read(f)` / `ctx.write(f)` delegate
  to the `Repository` with the context's actor and clock, so services write `ctx.write(async |tx| …)`.

## 5. `Repository` and the mutation pipeline (`harvey_core::repo`)

```rust
pub trait Repository: Send + Sync {
    async fn read<T, F>(&self, f: F) -> Result<T, CoreError>
    where F: for<'c> AsyncFnMut(&'c mut SqliteConnection) -> Result<T, CoreError>;
    async fn write<T, F>(&self, actor: Actor, clock: &dyn Clock, f: F) -> Result<T, CoreError>
    where F: for<'t> AsyncFnMut(&'t mut WriteTx<'_>) -> Result<T, CoreError>;
}
impl Repository for harvey_db::Db { … } // over harvey_db::{read, write}
```

Exact generic shape is the implementer's call (the bound above may need adjusting for the pinned toolchain); the
constraints are: no lifetime parameters leak into service signatures beyond `&Ctx`, and the closure runs inside
`harvey_db::write` so it inherits `BEGIN IMMEDIATE` and the retry loop.

`WriteTx` (one per attempt; the closure may run more than once on `BUSY`):

- `conn(&mut self) -> &mut SqliteConnection`.
- `now(&self) -> UtcInstant`: read from the clock **once per attempt**; the same instant for every `updated_at` and
  `change_log.at` of the transaction.
- `actor(&self) -> Actor`.
- `record(&mut self, change: Change) -> Result<(), CoreError>`: inserts one `change_log` row in the same transaction:
  `entity`, `entity_id`, `action`, `source = actor.source`, `user_id = actor.user_id`, `at = now()`,
  `before_json`/`after_json` = serialized `Option<serde_json::Value>` (SQL `NULL` for `None`). Validates: `entity` and
  `action` are non-empty `[a-z_]+`; `before`/`after`, when present, are JSON objects.
- `touch(&self, prev_updated_at: UtcInstant) -> UtcInstant`: `max(now(), prev + 1 ms)`. Strictly greater than
  `prev` even with a frozen `FakeClock` (FR-43).
- **Guard**: if the closure returns `Ok` and `record` was never called in that attempt, the pipeline
  `debug_assert!`s (panics in debug/tests). In release it logs an error (entity-free) and still commits.

`Change { entity: &'static str, entity_id: Id, action: Action, before: Option<Value>, after: Option<Value> }`.
`Action` is an open set: `Action::CREATE | UPDATE | ARCHIVE | RESTORE | DELETE` constants plus
`Action::custom("convert")` (a `&'static str` newtype validated as `[a-z_]+`). Helpers: `Change::create(entity, id, after)`,
`Change::update(entity, id, before, after)` (computes the column diff, §6), `Change::delete(entity, id, before)`.

Retry semantics: a `BUSY`/`LOCKED` raised by SQL inside the closure must still reach `harvey_db::write` as a busy
`DbError` so the whole closure is retried; any other `CoreError` rolls back and is returned unchanged (not flattened to
`Internal`). A test proves both (inject a busy error once, then succeed; return `Validation`, get `Validation`).

Free functions:

- `ensure_version(current: UtcInstant, expected: UtcInstant) -> Result<(), CoreError>` →
  `Conflict { key: "conflict.stale" }` on mismatch (FR-43).
- `redact_change_log(tx: &mut WriteTx, entity: &'static str, entity_id: Id) -> Result<u64, CoreError>`: sets
  `before_json = NULL, after_json = NULL` on every row of that `(entity, entity_id)`; keeps entity, id, action,
  source, user, at. Returns rows touched. Other ids and other entities untouched (FR-08). Does not itself count as a
  `record` (the hard delete records its own `delete` row, with `before = null`, after redaction).

## 6. Before/after policy (documented in `docs/architecture.md`, "Mutation pipeline")

- `before` / `after` are JSON objects keyed by column name.
- `create`: `before = null`, `after` = all columns. `delete`: `before` = all columns, `after = null`.
- `update`: only changed columns, plus `id`, on both sides.
- Rich-text `<field>_json` columns (and their derived `<field>_text`):
  - `source = mcp` → stored in full (FR-165 undo needs them);
  - `source = app | widget` → `{"<field>_json": {"changed": true}}` in `after` and `before`, and `<field>_text`
    omitted. The row is always written; only the document body is elided.
  - Implemented once in `Change::update` / `create` / `delete` given the actor's source, so services do not repeat it.
- Hard delete (FR-08): `redact_change_log` then `record(delete, before = null, after = null)`.
- **Decision to confirm at the spec gate**: this default (full rich text for MCP only) vs. full history for all
  sources with coalescing of consecutive app updates. The default is what this spec builds.

## 7. `CoreError` (`thiserror`, `#[non_exhaustive]`)

`NotFound { entity: &'static str }`, `Validation { field: &'static str, key: &'static str }`,
`Conflict { key: &'static str }`, `PermissionDenied { resource: &'static str }`, `CalendarUnavailable`,
`Maintenance`, `SchemaMismatch`, `Storage`, `Internal`. `Display`/`Debug` hold keys and names only.

`From<DbError>`:

| `DbError` | `CoreError` |
| --- | --- |
| `Busy`, `Io(_)`, busy/locked `Sqlite` | `Storage` |
| `Maintenance` | `Maintenance` |
| `SchemaMismatch`, `NotInitialised` | `SchemaMismatch` |
| `Sqlite` UNIQUE / PRIMARY KEY (2067, 1555) with `constraint = "t.c"` | `Conflict { key: "conflict.unique.t.c" }` |
| `Sqlite` NOT NULL (1299) with `"t.c"` | `Validation { field: "t.c", key: "validation.required" }` |
| `Sqlite` CHECK (275) with an identifier name | `Validation { field: <name>, key: "validation.check" }` |
| `Sqlite` FOREIGN KEY (787) | `Validation { field: "foreign_key", key: "validation.reference_missing" }` |
| constraint codes without a usable name | same variant, generic key (`conflict.unique`, `validation.required`, `validation.check`) |
| anything else | `Internal`, logged with `tracing::error!` (error kind and code only) |

Keys derived from a runtime constraint list are turned into `&'static str` by a small interner (`OnceLock<Mutex<
HashSet<&'static str>>>`, `Box::leak`): bounded by the schema's constraint names, never by values (#31 already
refuses non-identifier text). The `From<CoreError> for AppError` lives in `harvey-app` (#36).

## 8. Units (`harvey_core::units`)

`Cents(i64)`, `Seconds(i64)`, `RateCents(i64)` (per hour), `Milli(i64)`, `BasisPoints(i32)`: `Copy, Eq, Ord, Hash,
Debug, Default`, `#[serde(transparent)]`, specta as `number` (integer), `sqlx` transparent. `checked_add`/`checked_sub`
returning `CoreError::Validation { field: "amount", key: "amount.overflow" }`. No `Display` that formats money (UI
does that).

`round_half_up(numerator: i128, denominator: i128) -> Result<i64, CoreError>`: half away from zero
(`5/2 → 3`, `-5/2 → -3`, `-1/2 → -1`, `1/3 → 0`), sign of the denominator handled, `denominator == 0` →
`Validation { field: "amount", key: "amount.division_by_zero" }`, result outside `i64` →
`Validation { field: "amount", key: "amount.overflow" }`. Table-driven tests incl. the FR-73 formula
`round_half_up(rounded_s × rate_cents, 3600)`; proptest `round_half_up(-x, d) == -round_half_up(x, d)`.

## 9. Privacy plumbing (NFR-02)

- `Redacted<T>(pub T)`: `Debug` and `Display` print `[redacted]`; `Deref`, serde transparent (it redacts logs, not
  storage).
- `redacted_debug!(Type, id_field)` (declarative macro): implements `Debug` as `Type { id: <id> }`. Rule written in
  `docs/architecture.md`: every domain struct holding personal data uses it (or `Redacted` fields); no
  `#[derive(Debug)]` on such structs.
- `telemetry::init(target: &'static str)`: installs a `tracing-subscriber` `fmt` layer writing to **stderr only**
  (never stdout: `harvey-mcp` uses stdout for MCP), level from `HARVEY_LOG` (default `info`), no file sink. Idempotent
  (a second call is a no-op, not a panic). Logging rule documented: entity names, ids, counts, error kinds/keys only —
  never field values, rich text, search queries, file names or paths.
- `telemetry::install_panic_hook()`: replaces the default hook; logs `panicked at <file>:<line>` and the thread name,
  **never the payload**, via `tracing::error!` and a direct `eprintln!` fallback. Does not abort (each binary keeps
  its `panic` strategy).
- Wiring here: first lines of `main` in `harvey-mcp` (`install_panic_hook(); telemetry::init("harvey-mcp")`) and
  `harvey-bench`. `harvey-app` → #36, `harvey-ffi` → #87. The existing `harvey-mcp` stdout-silence test stays green.
- Test: an integration test re-executes the test binary as a child (`std::env::current_exe()` + an env var selecting
  a panicking path) that installs the hook and panics with `format!("client Jeanne Dupont {}", …)`; the parent asserts
  the child's stderr contains `panicked at` and the file name, and does **not** contain `Jeanne`. Same check for
  `Redacted` / macro output.

## 10. Dependency guard

`crates/harvey-core/tests/dependency_guard.rs` (or a script run by `test-rust`) runs
`cargo tree -p harvey-core -e normal --prefix none --locked` and fails if any line starts with `tauri`, or with
`objc2` / `block2` unless reached only through `harvey-calendar` / `harvey-backup` (the crates that own those
platform traits; today they have none in normal deps). Skips with a clear message only if `cargo` is not on `PATH`.

## 11. Test service (acceptance proof)

Test-only, in `crates/harvey-core/tests/`: a migration set = production `MIGRATIONS` + a test migration creating
`widget_counter (id TEXT PK, value INTEGER NOT NULL, note_json TEXT NULL CHECK (json_valid(note_json)), note_text
TEXT NULL, audit columns, updated_at)`, applied to a temp DB through the #32 test helper (`migrate::testing`). Nothing
added to production migrations. A tiny `WidgetCounterService { ctx }` with `create`, `increment(expected_updated_at)`,
`set_note`, `hard_delete` proves:

1. data change + `change_log` row commit together; reading after commit sees both;
2. a closure error after the data change rolls back both (no row, no log);
3. `source`, `user_id`, `at` come from actor and `FakeClock`; `updated_at == change_log.at`;
4. a `write` that returns `Ok` without `record` panics in tests (`#[should_panic]`);
5. `touch` strictly increases `updated_at` under a frozen `FakeClock` (several updates in the same ms);
6. `ensure_version` → `Conflict { key: "conflict.stale" }` on a stale `updated_at`, and nothing is written;
7. `redact_change_log` nulls diffs for one id only (another id of the same entity, and another entity with the same
   id text, keep theirs);
8. rich-text policy: `set_note` from `Actor::app()` logs `{"note_json": {"changed": true}}`, from `Actor::mcp()`
   logs the full document;
9. busy retry through the pipeline, and `CoreError` returned unchanged;
10. `From<DbError>` table above, with a real UNIQUE / NOT NULL / FK violation whose value is a personal-looking
    string that never appears in `Debug`/`Display`.

## 12. Docs

`docs/architecture.md` gains a "harvey-core" section: module map and owning epics, `Ctx`/`Repository`/`WriteTx`
usage example, mutation rules (one `write` = data + log, no external I/O inside, `updated_at` via `touch`,
`ensure_version` for FR-43), before/after policy (§6), error model (§7), units and `round_half_up`, privacy rules
(§9). Per-entity SQL convention: `harvey_db::repos::<entity>` functions taking `&mut SqliteConnection`, added by
feature issues (module not created here).

## 13. Acceptance

- Everything in §3–§11 exists and is documented (`missing_docs` clean on public items of `harvey-core`).
- `cargo test --workspace --locked` and `--features fake-platform` green; clippy (`--all-features` and
  `fake-platform`) clean; `scripts/fmt.sh --check` clean; `cargo deny` and `deps-exact` green.
- `harvey-core` line coverage ≥ 90 % (`coverage-thresholds.json` already says 90).
- `.sqlx/` regenerated (`scripts/sqlx-prepare.sh`) if `query!` macros are used; `sqlx prepare --check` green.

## 14. Out of scope

Concrete services and tables (#37, #39, #54, …); `entity_changed` events, `CoreError → AppError`, app panic-hook
wiring (#36); maintenance checks in the write path (#35); rich-text model (#49); MCP exclusion filtering (#112);
`harvey-ffi` init (#87).

## 15. Tasks

| # | Node | Task | Depends on |
| --- | --- | --- | --- |
| 1 | back | Foundations: deps/pins, module layout, re-exports, `Actor`, `CoreError` + `From<DbError>`, units + `round_half_up`, privacy (`Redacted`, macro, telemetry, panic hook, wiring in mcp/bench), dependency guard, their tests | — |
| 2 | back (opus) | Mutation pipeline: `Ctx`, `Repository` for `Db`, `WriteTx` (`conn`, `now`, `record`, guard, `touch`), `Change`/`Action` + before/after policy, `ensure_version`, `redact_change_log`, test service and tests 1–10, `docs/architecture.md` | 1 |

One node, two sequential tasks: task 2 builds on task 1's error type and re-exports, and both touch `lib.rs`.
