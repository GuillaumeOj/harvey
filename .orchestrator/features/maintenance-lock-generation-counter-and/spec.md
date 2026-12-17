# Spec: Maintenance lock, generation counter and reconnect behaviour (#35)

Issue: GuillaumeOj/harvey#35 (epic #5). Spec refs: §6.9.3, §6.9.4, §7.2, §10, FR-136, FR-170.

## Why

Migrations (#32) and restores (#65) rewrite the shared SQLite database while `harvey-mcp` and the widget may be
using it. Two mechanisms keep them safe:

- the **maintenance lock** tells every other process to stand aside (`DbError::Maintenance`, shown as
  « Harvey est en maintenance. Réessayez dans un instant. »);
- the **generation counter** in the `maintenance` row tells every process to drop its pools and reopen them
  through the connection factory after a migration or restore, so nobody keeps stale connections or prepared
  statements, and the schema version is checked again.

## Baseline (what this builds on)

All of it is in `crates/harvey-db` on `main` once #31, #32 and #33 are merged:

- `paths::DataDir::maintenance_lock()` → `<data dir>/maintenance.lock` (`$HARVEY_DATA_DIR/maintenance.lock` with the
  override). Nothing creates the file yet.
- `connect::{Db, DbConfig, OpenRole, OpenStatus}`: `Db::open(config)` checks `user_version`; `Db::close()` closes both
  pools; `Db.writer` (1 connection) and `Db.reader` (query-only) are `pub(crate)`.
- `error::DbError::Maintenance` exists (unused). `DbError::SchemaMismatch { found, expected }`, `NotInitialised`.
- `migrate::MigrationHooks { acquire_maintenance, pre_migration_snapshot, release_maintenance }` (feature `migrate`)
  and `NoopHooks`.
- `time::{Clock, UtcInstant, SystemClock}`, `FakeClock` (feature `test-util`).
- Migration `0001_base.sql`: `maintenance(id = 1, state IN ('idle','migrating','restoring'), started_at NULL,
  generation INTEGER NOT NULL DEFAULT 0, updated_at)`, seeded `(1, 'idle', NULL, 0, …)`.
- `harvey-app`'s `AppError::Maintenance` (key `error.maintenance`) and the French text in `ui/src/lib/errors.ts`
  already exist.

**Precondition:** the integration branch must be rebased on `main` with #31–#33 merged before tasks start (it was
cut from an older `main`).

## Decisions

1. **Locking primitive: `std::fs::File` locks** (`try_lock`, `try_lock_shared`, `unlock`; stable since Rust 1.89,
   workspace toolchain is 1.100). On macOS and Linux they are `flock(2)`: advisory, per open file description,
   released by the kernel when the holder dies. No new dependency, no `unsafe`. `File::open`/`OpenOptions` set
   `O_CLOEXEC` on Unix, so the lock never leaks into a child process.
2. **The file's existence means nothing.** Only the lock state counts. The holder creates the file (mode `0600`) if
   missing; clients open it read-only and treat a missing file as "not in maintenance".
3. **Ordering invariant.** The holder takes the `flock` *before* writing `state = migrating|restoring`, and writes
   `state = idle` + the generation bump *before* releasing the `flock`. So "row not idle while the lock is free"
   only happens after a crash (or a guard dropped without a runtime), and is treated as maintenance until the app
   recovers it.
4. **Clients stand aside on a stale row too.** `check()` returns `Maintenance` when the exclusive lock is held **or**
   when the row's `state` is not `idle`. Conservative: after a crash mid-restore, MCP and the widget refuse to work
   until Harvey.app restarts and runs startup recovery. (Read in the same single-row query as the generation, so it
   costs nothing.)
5. **Both migration and restore bump the generation.** `finish` writes
   `generation = max(generation_before, generation_now) + 1`, where `generation_before` was read at `acquire`. It
   is an upsert (`INSERT … ON CONFLICT(id) DO UPDATE`), so a restored database whose row was overwritten with an
   older generation, or with a non-idle state, is re-asserted.
6. **`Drop` without `finish`** releases the lock and bumps, best-effort: if a Tokio runtime is current, `Drop`
   moves the open lock file, a clone of the writer pool and the clock into a spawned task that does the `finish`
   write and only then closes the file (so the ordering invariant holds). With no runtime, it only closes the
   file; the row stays non-idle and startup recovery (or an explicit `recover`) fixes it. Callers should call
   `finish()`; `Drop` is the safety net.
7. **Feature gate.** The holder API (`MaintenanceGuard`, `recover`) is behind a new feature
   `maintenance-holder`; `migrate` enables it (the `MigrationHooks` implementation is behind `migrate`).
   `tests/migrate_gate.rs` is extended: `maintenance-holder` is in `harvey-app`'s graph and absent from
   `harvey-mcp`, `harvey-ffi` and `harvey-bench`. The client API (`ManagedDb`, `status`) has no feature gate.
8. **Reconnect = reopen through the factory.** On a generation change `ManagedDb` closes the old `Db` and calls
   `Db::open` with the same `DbConfig`. Client role: `NotInitialised` / `SchemaMismatch` come straight from the
   factory. App role: a reopened `Db` whose status is `NeedsMigration { from }` is refused with
   `SchemaMismatch { found: from, expected: latest_version }` (the restore engine, #65, migrates under its own
   guard; a `ManagedDb` never migrates).
9. **Generation type.** `Generation(i64)` newtype (SQLite `INTEGER`), `Copy + Ord + Debug`.
10. **Probe grace (added during task 1).** A client's shared probe holds the lock for microseconds, so the holder's
    exclusive "non-blocking" attempt retries for up to 50 ms (`PROBE_GRACE`, 2 ms steps) before returning
    `Maintenance`. A real holder keeps the lock for the whole operation, so a second instance still fails at once in
    practice (within 50 ms).
11. **Hooks keep the guard in a slot (decided during task 1).** `MaintenanceHooks` stores the guard between
    `acquire_maintenance` and `release_maintenance`; #32's `MigrationHooks` trait is unchanged. If a run is cancelled,
    the guard stays in the slot until the hooks are reused (a new acquire finishes the leftover guard first) or
    dropped (the guard's `Drop` writes idle + bump, then unlocks).
12. **Logging.** Recovery and reconnects log to stderr with the `harvey-db:` prefix used by the migration runner:
    operation names and generation numbers only, never paths or values.

## API contract (consumed by #36, #38, #65, #87, #111)

Module `harvey_db::maintenance`, re-exported from `lib.rs`.

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MaintenanceOp { Migration, Restore }           // row state 'migrating' | 'restoring'

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MaintenanceStatus { Idle, Held(MaintenanceOp) }

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Generation(pub i64);

// ---- Holder (feature `maintenance-holder`; Harvey.app only) ----
#[derive(Debug)]
pub struct MaintenanceGuard { /* owns: lock File, writer pool clone, Arc<dyn Clock>, op, generation_before */ }

impl MaintenanceGuard {
    /// Creates the lock file (0600) if missing, takes the exclusive flock non-blocking
    /// (held by another instance → DbError::Maintenance), reads generation_before, then
    /// sets state = op, started_at = now, updated_at = now (BEGIN IMMEDIATE via tx::write).
    /// If the row write fails, the lock is released and the error returned.
    pub async fn acquire(data_dir: &DataDir, db: &Db, op: MaintenanceOp, clock: Arc<dyn Clock>)
        -> Result<Self, DbError>;
    pub fn op(&self) -> MaintenanceOp;
    pub fn generation_before(&self) -> Generation;
    /// generation = max(before, current) + 1, state = 'idle', started_at = NULL, updated_at = now
    /// (upsert), then releases the flock. Returns the new generation. On a write error the lock
    /// is still released and the row is left for recovery.
    pub async fn finish(self) -> Result<Generation, DbError>;
}

pub enum Recovery { Clean, Recovered(MaintenanceOp) }
/// App startup (#36 calls it before migrating): takes the exclusive lock non-blocking (held →
/// Maintenance); if the row says migrating/restoring, logs, resets to idle and bumps the
/// generation; releases the lock. Creates the lock file if missing.
pub async fn recover(data_dir: &DataDir, db: &Db, clock: Arc<dyn Clock>) -> Result<Recovery, DbError>;

// ---- MigrationHooks (feature `migrate`) ----
/// Holds the guard between acquire_maintenance and release_maintenance (MaintenanceOp::Migration);
/// release calls finish(). pre_migration_snapshot delegates to `snapshot` (NoopHooks until #64).
pub struct MaintenanceHooks<'a> { /* data_dir, db, clock, snapshot: &'a dyn MigrationHooks, guard slot */ }
impl<'a> MaintenanceHooks<'a> {
    pub fn new(data_dir: &'a DataDir, db: &'a Db, clock: Arc<dyn Clock>, snapshot: &'a dyn MigrationHooks) -> Self;
}
impl MigrationHooks for MaintenanceHooks<'_> { … }

// ---- Client (no feature gate; MCP, widget, the app's own service pools) ----
#[derive(Debug)]
pub struct ManagedDb { /* DbConfig, current Arc<Db>, seen Generation, reconnect mutex */ }

impl ManagedDb {
    /// Db::open(config), then reads the generation (and runs check() once).
    pub async fn open(config: DbConfig) -> Result<Self, DbError>;
    /// Before each operation (tool call, FFI call, service call):
    ///  1. shared non-blocking flock on the lock file, released at once; WouldBlock → Maintenance;
    ///     file missing → not in maintenance;
    ///  2. one query on the reader pool: SELECT state, generation FROM maintenance WHERE id = 1;
    ///     state != 'idle' → Maintenance;
    ///  3. generation != seen → close the old Db, Db::open(config) (re-checks user_version),
    ///     remember the new generation. Concurrent callers reconnect once (async mutex).
    /// Returns the Db to run this operation on.
    pub async fn check(&self) -> Result<Arc<Db>, DbError>;
    /// For the app UI: Held(op) when the exclusive lock is held or the row is not idle
    /// (op from the row; Migration if the row is unreadable), else Idle. Never reconnects.
    pub async fn status(&self) -> Result<MaintenanceStatus, DbError>;
    pub fn generation(&self) -> Generation;   // last seen
    pub async fn close(&self);
}
```

Names of private fields and helper functions are the implementer's choice; the public names and behaviour above are
the contract.

## Rules and edge cases

- Only Harvey.app holds the lock; MCP and the widget only probe it (shared, released immediately).
- A second `acquire` (another process, or another open file description in the same process) fails at once with
  `Maintenance`; it never blocks.
- Writes rejected during maintenance are rejected, not queued: the caller gets `Maintenance` and may retry.
- Check order: lock probe first, then the row. Between the probe and the operation a holder may take the lock; the
  operation then meets SQLite's own locking (`BEGIN EXCLUSIVE` for migrations, the backup API's write lock for
  restores) and the next `check()` reports maintenance. Multi-process stress is #38.
- `PRAGMA data_version` is not the generation (it changes on every write by another connection).
- The app's own `ManagedDb` also reports `Maintenance` while the app holds the guard (flock is per open file
  description); the restore engine and the migration runner work on a plain `Db`, not on a `ManagedDb`.
- `Display`/`Debug` of every new type and error carry no paths or values.
- Works on Linux (CI ubuntu) and macOS.

## Out of scope

- Restore engine with the online backup API → #65 (uses `MaintenanceGuard` with `MaintenanceOp::Restore`).
- `maintenance_changed` event and UI overlay → #65 / #66.
- Calling `recover` and `MaintenanceHooks` from the app startup sequence → #36.
- `CoreError::Maintenance` (harvey-core, #34, not merged yet) and the `DbError → CoreError → AppError` mapping → #34;
  `AppError::Maintenance` and `error.maintenance` already exist and are unchanged here.
- MCP error text and server-loop reconnect → #111; widget FFI → #87; multi-process stress → #38.

## Acceptance criteria

- [ ] `MaintenanceGuard::acquire` takes an exclusive flock and updates the `maintenance` row (state, `started_at`,
      `updated_at` from the clock); a second acquire from another process, or another open in the same process,
      fails with `Maintenance`.
- [ ] While held, `ManagedDb::check()` in another process returns `Maintenance`.
- [ ] After `finish()`, a client's next `check()` reconnects (a new `Db`, not the old one) and continues; with a
      changed `user_version` it returns `SchemaMismatch`.
- [ ] Generation re-asserted: rewriting the row with an older generation (and a non-idle state) before `finish`
      still yields `max(before, now) + 1` and `idle`; a missing row is re-inserted.
- [ ] Crash recovery: a child process holding the lock and killed with SIGKILL leaves the lock free; `recover`
      resets a stale `restoring` row to idle, bumps the generation and returns `Recovered(Restore)`.
- [ ] Stale row (non-idle, lock free) → `check()` returns `Maintenance`; `status()` returns `Held(op)`.
- [ ] `Drop` without `finish` inside a Tokio runtime releases the lock and bumps the generation.
- [ ] `MaintenanceHooks` wired: running the #32 runner with it takes the lock during the migration (a probe from a
      hook-recording snapshot double sees `Maintenance`), bumps the generation and leaves the row idle; a failing
      migration still releases and bumps.
- [ ] Missing lock file → `check()` is not in maintenance.
- [ ] `tests/migrate_gate.rs` covers `maintenance-holder`.
- [ ] `docs/database.md` gains a "Maintenance lock and generation" section; `docs/schema.md` `maintenance` row
      semantics updated.
- [ ] `cargo test -p harvey-db`, clippy, rustfmt green; `harvey-db` line coverage ≥ 90 %.

## Tests

- `crates/harvey-db/tests/maintenance.rs`. Child processes by re-executing the test binary
  (`std::env::current_exe()` with `--exact <hidden child test> --nocapture` and an env var selecting the role):
  the child acquires the guard, prints a ready line, then waits; the parent probes, then kills it (SIGKILL) or
  tells it to finish (closing its stdin).
- In-process tests for the row logic, the upsert, recovery, hooks, reconnect, missing file; `FakeClock` for
  `started_at` / `updated_at`.
- Schema change after finish: a test opens with a fixture migration set (`migrate::testing`) or bumps
  `user_version` under the guard, then checks a client built for the old version gets `SchemaMismatch`.
- CI: existing `test-rust` (ubuntu + macOS) and `lint-rust` jobs; no workflow change expected.

## Tasks (planned)

| # | Node | Task | Depends on |
|---|---|---|---|
| 1 | back | Holder: `maintenance` module core (`MaintenanceOp`, `Generation`, lock file helpers), `MaintenanceGuard` (acquire/finish/Drop), `recover`, feature `maintenance-holder`, `MaintenanceHooks` for the #32 runner, gate test, unit + in-process tests. Plan first. | — |
| 2 | back | Client: `ManagedDb` (`check`, `status`, reconnect through the factory), child-process integration tests (`tests/maintenance.rs`), docs (`database.md`, `schema.md`), coverage ≥ 90 %. | 1 |

No UI, UX or frontend work: the overlay and the event are #65 / #66.
