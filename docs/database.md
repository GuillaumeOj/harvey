# Database (`harvey-db`)

One SQLite file in WAL mode, opened the same way by Harvey.app, `harvey-mcp` and the widget. Everything below lives in
`crates/harvey-db`.

## Where it lives

`paths::DataDir::resolve()` picks the directory, in this order:

1. `HARVEY_DATA_DIR`, when set and non-empty (e2e and tests). It must be an absolute path.
2. On macOS: `~/Library/Group Containers/<TeamID>.com.harvey/Harvey` (release) or
   `…/<TeamID>.com.harvey.dev/Harvey` (development: debug builds, or the `dev-ids` feature).
3. Anywhere else there is no default: `DbError::DataDirInvalid`.

The home directory comes from the password database, never `$HOME`. A directory on iCloud Drive
(`~/Library/Mobile Documents`, also through a symlink) is refused with `DbError::DataDirInICloud` (FR-129).
`DataDir::from_path` applies the same checks to an explicit path (the widget's App Group URL, tests).
The Team ID and `dev-ids` are explained in [`dev-setup.md`](dev-setup.md).
Next to `harvey.sqlite` the type gives the paths of `maintenance.lock`, `harvey-app.lock`, `snapshots/`, `tmp/` (work
files of `harvey-backup`), `backup-log.json` and `high-water-mark.json`. `maintenance.lock` is created by the
[maintenance holder](#maintenance-lock-and-generation) and `tmp/` (0700) by the first backup; Harvey.app empties `tmp/`
at each startup, under the app lock and before the migrations. `backup-log.json` (0600) has one entry per backup
attempt, without path or folder name; the entry of a backup that the retention deleted stays, with `pruned_at`, and the
last 200 entries without a file are kept. The log is outside the database, so a restore does not touch it, and an
unreadable one is moved aside. `snapshots/` (0700) is created by the first [local copy](#local-copies).
`high-water-mark.json` and `high-water-mark.lock` are created by the first [raised mark](#high-water-marks).
`LocalDir` (`HARVEY_LOCAL_DIR`, else `~/Library/Application Support/com.harvey[.dev]/`) holds device-local settings: `local.json` ([Settings](#settings)).

## Opening it

`Db::open(DbConfig)` with a role:

| Role | May create | Version rule |
| --- | --- | --- |
| `App { latest_version }` | the directory (0700) and the file (0600) | newer than `latest_version`: `SchemaMismatch`, nothing written. Older: `status()` is `NeedsMigration { from }` until the [runner](#migrations) succeeds. |
| `Client { expected_version }` | nothing: a missing file is `NotInitialised` | `0`: `NotInitialised`. Not `expected_version`: `SchemaMismatch`. |

There is one writer connection and a pool of readers (default 4). Every connection gets `journal_mode=WAL`,
`foreign_keys=ON`, `synchronous=NORMAL` and `busy_timeout` (default 5 s). Readers are opened read-write with
`query_only=ON` (a read-only WAL connection still creates `-wal` / `-shm` and fails the same way on a non-writable
directory). At start-up the writer checks that WAL is active and that FTS5 and JSON1 work.
Every connection's options, the backup snapshot's included (`snapshot_options`: read-only, no
switch to WAL, temporary data in memory), start from one base function: it is where a future SQLCipher `PRAGMA key` goes.
The only connections outside sqlx are the two of the [restore copy](#restore-copy) (`open_for_copy`, same file): they need
that pragma too.

## The write rule

All writes go through `tx::write`, never through a pool directly:

```rust
write(&db, |conn| Box::pin(async move {
    sqlx::query("INSERT INTO matter (reference) VALUES (?)").bind(reference).execute(&mut *conn).await?;
    Ok::<_, DbError>(())
}))
.await?;
```

`write` runs the closure inside `BEGIN IMMEDIATE`, so the write lock is taken first and a later `SQLITE_BUSY` cannot
appear halfway. On `BUSY` or `LOCKED` (at `BEGIN`, in the closure or at `COMMIT`) it rolls back and **re-runs the
whole closure** after 50 ms, 200 ms, 800 ms (±50 %), then gives up with `DbError::Busy`. Any other error rolls back and is
returned at once. `read` does the same on the readers with a deferred `BEGIN` (a consistent snapshot).

The error type is any `E: TxError` (`From<DbError>` plus `is_busy()`): `DbError` itself, or harvey-core's
`CoreError`, whose `Storage` is the busy case. An error of the closure is returned unchanged.

**The closure is pure database work**: no filesystem, EventKit or network calls, no user interaction, no channel
awaits, and no side effect that cannot be repeated.

The closure returns `Box::pin(async move { … })`, a `TxFuture<'env, 'c, _>`: a boxed `Send` future that borrows the
connection for `'c` and may borrow the caller's data for `'env` (`reference: &str` above). So `write` and `read`
futures are `Send` and run in `tokio::spawn`, a Tauri command or an rmcp handler. Since the closure may run more than
once, the `async move` block must not move a captured value out: capture references or `Copy` values instead.

### `read_stream`

`read_stream` is for the one caller that sends rows out while its transaction is open: the full export
([`export-format.md`](export-format.md)). It takes one connection of the reader pool, opens a deferred transaction and
takes the snapshot with a first `SELECT`. Only that part is retried on `BUSY` / `LOCKED`. The closure then runs **at most
once** (`FnOnce`): any later error, a busy one included, rolls back and is returned as is. The closure may await a
channel, but does no blocking I/O. Writers are not blocked; the WAL cannot be fully checkpointed until it ends.
Dropping the future rolls back and frees the reader. Everything else uses `read`.

## Errors and privacy

`DbError` keeps the SQLite extended code, and for `UNIQUE` / `NOT NULL` / `PRIMARY KEY` / `CHECK` failures the column
list (`matter.reference`) when it is made of identifiers only. It never holds a bound value, a row, SQL text or a path:
the original `sqlx::Error` is dropped on conversion, and I/O errors keep their `ErrorKind` only. `Busy` maps to
`AppError::Storage` in #34. `RowNotFound` is a `fetch_one` that found nothing; prefer `fetch_optional`.

## Rich-text columns

A rich-text field `<field>` (a note body, a description) is stored in two columns (§7.1):

| Column | Type | Content |
| --- | --- | --- |
| `<field>_json` | `TEXT NULL` | The canonical BlockNote JSON of `harvey_core::richtext::RichText::to_json` |
| `<field>_text` | `TEXT NULL` | Its plain text, derived by Rust (search, FTS, export, previews) |

Both are `NULL` when the document is empty (no block, or only empty paragraphs): write them with
`RichText::to_columns`, read `<field>_json` back with `RichText::from_column`, which re-validates the stored JSON and
re-derives the text. Reading allows twice the input size limit (`MAX_STORED_JSON_BYTES`, 16 MiB), so a note stored
under the 8 MiB input limit stays readable when a later release grows its canonical form. `<field>_text` is never written from client input. A BlockNote upgrade that changes the JSON
shape ships a migration that rewrites every `_json` column through Rust (`richtext::BLOCKNOTE_VERSION`).

## Ids and time

### Ids

Every row id is an `id::Id`: a UUIDv7 (`Id::new()`, from the system time, monotonic within a process). Typed code
uses `EntityId<T>`, the same id tagged with its entity, so a `UserId` (`EntityId<User>`) cannot be passed where
another entity's id is expected. Each entity has a marker type in `harvey_db::id` implementing `Entity`
(`NAME` = table name); `Debug` prints `user:0190a5c0-…`.

There is **one text form**, everywhere (SQLite `TEXT`, serde, `Display`, TypeScript `string`): lowercase, hyphenated,
36 characters. Parsing (`FromStr`, SQLite decode, serde) is strict: only that form of a version 7 UUID with the RFC
4122 variant. Uppercase, braces, URN, unhyphenated, nil, max and other versions are refused with `IdError`, which never
holds the input text (it may come from a URL). `SEEDED_USER_ID` (`0190a5c0-0000-7000-8000-000000000001`) is v1's
only user: every `created_by` / `updated_by` written by v1 code.

### Instants and dates

| Type | Columns | Text form | Range |
| --- | --- | --- | --- |
| `time::UtcInstant` | `*_at` | `2026-03-29T01:00:00.000Z` (24 characters, `Z` only) | `0001-01-01T00:00:00.000Z` to `9999-12-30T22:00:00.999Z` |
| `time::LocalDate` | `*_date` | `2026-03-29` | years 0001–9999 |

`UtcInstant` is always truncated to the millisecond, toward the past (`from_timestamp`), so a value compares the same
in memory and as stored text. Both forms are fixed width: comparing the texts, in SQL or in Rust, gives the
chronological order. Parsing is strict (exact shape, real date and time, no leap second); `TimeError` holds no input.
`local_date_of(instant, &tz)` is the calendar date of an instant in a zone: a time entry belongs to the local date of
its start.

**One implementation**: these types are the only place where instants and dates are formatted or parsed. No crate
writes them with `format!` or `strftime`. They store as `TEXT`, serialize as JSON strings and export as `string`.

### The clock

Code that needs "now" or "today" takes a `time::Clock` (`Arc<dyn Clock>`), never `Timestamp::now()`:

- `now()` is a `UtcInstant` (already truncated), `time_zone()` the user's zone, `today()` = `local_date_of(now, zone)`.
- `SystemClock`: system time, and `TimeZone::system()` read on each call (jiff notices a changed system zone; an unknown
  zone gives UTC).
- `FakeClock`, behind the feature `test-util` (dev-dependencies only, checked by `tests/migrate_gate.rs`: no shipped package's feature graph has it): clones share their state, so a test keeps a
  handle while the code under test holds `Arc<dyn Clock>`. Zone `Europe/Paris` by default. `set`, `advance` (negative
  allowed), `set_time_zone`, and `at_local` / `set_local("2026-10-25T02:30:00")`, which resolve a local time with jiff's
  `compatible` rule: in a DST gap the later reading, in a fold the earlier instant.
- `time::fixtures` (same feature): `paris()`, the 2026 DST start (`DST_START`, `DST_START_GAP_0230`) and end
  (`DST_END`, `DST_END_FOLD_0230_FIRST` / `_SECOND`), and `MIDNIGHT_CROSSINGS` (local midnights in winter, summer and
  on both DST nights). Their tests check each constant against the time zone database.

## Migrations

The files and their rules are in [`schema.md`](schema.md). `harvey_db::LATEST_SCHEMA_VERSION` and `Migration` are
public in every build: `harvey-mcp` and the widget open the database with
`OpenRole::Client { expected_version: LATEST_SCHEMA_VERSION }`.

### Who may migrate

The runner is the `harvey_db::migrate` module, behind the cargo feature `migrate`. Only Harvey.app has it:
`harvey-core` forwards it (`migrate = ["harvey-db/migrate"]`, re-exported as `harvey_core::migrate`) and `harvey-app`
enables it. `harvey-mcp`, `harvey-ffi` and `harvey-bench` never do; `crates/harvey-db/tests/migrate_gate.rs` checks
each package's own feature graph with `cargo tree` (a workspace build unifies features, so a compile-time check
could not). At run time, a `Db` opened with `OpenRole::Client` is refused with `DbError::Other("db.migrate_client_role")`.
`harvey-db` has itself as a dev-dependency with `migrate`, so plain `cargo test -p harvey-db` runs the migration tests.

### The runner

```rust
let outcome = harvey_core::migrate::run(&db, &hooks).await?;   // UpToDate { version } | Migrated { from, to, applied }
```

`run` applies the embedded migrations (`run_with` takes a list: tests pass fixture sets). In order:

1. Refuses a client role, then a list that fails `validate`. Reads `PRAGMA user_version` (`from`). A database newer
   than the last migration is `SchemaMismatch { found, expected }`: no hook runs, nothing is written (no downgrade).
   Equal: `UpToDate`, no hook.
2. `hooks.acquire_maintenance()`. On error the run stops there (release is not called).
3. When `from > 0`, `hooks.pre_migration_snapshot(db, from, to)`. Any error becomes `SnapshotFailed`; the schema is
   not touched. Skipped from 0: there is nothing to save.
4. On the writer pool's only connection (in-process writes wait for it): `PRAGMA foreign_keys = OFF`,
   `BEGIN EXCLUSIVE` (busy after the busy timeout: `Busy`, no retry), then `user_version` again (changed since step 1:
   `Other("db.migration_raced")`). Each pending migration runs (`sqlx::raw_sql`, several statements) followed by
   `PRAGMA foreign_key_check`; an SQL error or any violation is `MigrationFailed { version }`.
   `PRAGMA user_version = <to>` is set **inside** the transaction, then `COMMIT`: a reader sees the old version with the
   old schema or the new version with the new one, never a mix.
5. Any error rolls the whole run back, earlier migrations of the run included. The connection is then closed instead
   of going back to the pool, on every path (cancellation included): it may have `foreign_keys` off or hold
   connection-scoped state a migration set (a pragma such as `locking_mode` or `synchronous`, a temp table or
   trigger), so the next write gets a fresh connection with the standard options, `foreign_keys` on.
6. `hooks.release_maintenance()` runs whenever step 2 succeeded, on success and on every error. It does not run when
   the run future is dropped (cancelled) half-way, so the maintenance lock must not outlive its holder. A migration
   error wins over a release error (which is only logged); after a successful migration a release error is returned,
   and the database stays migrated.
7. On success `db.status()` becomes `Ready`. Logs hold versions and error keys only.

The hooks are async (`HookFuture`, a boxed future, so `&dyn MigrationHooks` works). `NoopHooks` does nothing; it is
used in tests. `MaintenanceHooks` (#35) takes the [maintenance lock](#maintenance-lock-and-generation) for the run; the
snapshot is the `PreMigrationSnapshot` that it is given: `PreMigrationCopy` in Harvey.app.

### The copy before a migration

`harvey_core::backup::PreMigrationCopy` (#64) is the snapshot of Harvey.app. Under the maintenance lock, it
keeps `snapshots/pre-migration-v<from>-to-v<to>-YYYYMMDD-HHMMSS.harvey-backup` (local time), in the format of the
[backups](adr/007-backup-encryption.md). Nothing deletes it. Any failure is `SnapshotFailed`: the schema is not touched and
Harvey does not start. Each start whose migration then fails leaves one more copy.

The runner does not call it from version 0 nor when the schema is up to date: no copy, and no access to the Keychain.

**Its key.** The recovery key cannot be typed before Harvey starts, so a missing key must not stop the start. For this copy
only:

| Keychain | Key of the copy |
| --- | --- |
| the active key is there | that key |
| nothing is active, and nothing or one usable key is stored | the usual rule: created or adopted, and made active. If `local.json` cannot be written, the start goes on and the next backup adopts it |
| the active key is missing or unreadable, or several are stored and none is active | another stored key that loads, else a new one: stored, **not** made active |
| access refused, or Keychain locked | none: `SnapshotFailed`, and the next launch asks again. The key may well be there |

In the third case this Mac can open the copy, and the other backups still ask for the recovery key.

### Local copies

The files of `<data dir>/snapshots/`, 0600 and encrypted. They do not depend on the backup folder and are not in
`backup_list`. None is ever replaced: a second one of the same second ends with `-2`.

| File | Written | Deleted |
| --- | --- | --- |
| `Harvey-…` | with a backup, or without a folder at the same times, when the data changed since the last one | all but the 3 newest sound ones and the newest one made while the live database was damaged. Nothing is deleted while it is damaged |
| `pre-migration-v<from>-to-v<to>-…` | before each migration | never |
| `pre-restore-…` | before each [restore](#restore) | never |

Data changed when the last `change_log` id did, the rows of `recent_matter` left out: opening a matter makes no copy and no
backup. `harvey_db::repos::change_log::last_id_to_back_up` is the one definition, for both.

Any of them can be restored through the file panel: see [Going back by hand](#going-back-by-hand). An older schema is
migrated in the private copy, as for any backup.

### Errors

| Error | When | Shown as |
| --- | --- | --- |
| `SchemaMismatch { found, expected }` | the database is newer than this build | `AppError::SchemaMismatch` |
| `MigrationFailed { version }` | migration `version` failed; everything rolled back | `AppError::MigrationFailed` |
| `SnapshotFailed` | the pre-migration snapshot failed; nothing changed | `AppError::MigrationFailed` |
| `Other("db.migration_raced")` | another writer changed `user_version` during the run | `AppError::MigrationFailed` |
| `Other("db.migration_invalid")` | a migration breaks the content rules (a build defect) | — |
| `Other("db.migrate_client_role")` | the runner was called on a client `Db` (a build defect) | — |

`AppError::MigrationFailed` (`error.migration_failed`) reads « La mise à jour de la base de données a échoué. Vos
données n’ont pas été modifiées. Harvey ne peut pas démarrer. ». The `DbError → AppError` mapping is #34; the start-up
screen is #36.

### Testing from each released schema

`harvey_db::migrate::testing::migrated_to(data_dir, k, migrations)` opens the database as the app and applies
migrations `1..=k` with `NoopHooks`. A schema test inserts rows written against version `k`, runs the runner to the
latest version and checks the rows survive, for every `k`. Fixture sets for the runner's own tests live in
`crates/harvey-db/tests/fixtures/migrations/<set>/`, named like real migrations.

## Maintenance lock and generation

Migrations and restores rewrite the shared file while `harvey-mcp` and the widget may be using it. Module
`harvey_db::maintenance` (#35) keeps them apart with two signals:

- **The lock.** An advisory `flock(2)` on `<data dir>/maintenance.lock` (std `File::try_lock`). Harvey.app holds it
  exclusively for the whole operation; everyone else only probes it with a shared lock released at once. The kernel
  releases it when its holder dies, even on `SIGKILL`. It is per open file description, so a second open in the same
  process is refused too. The file's existence means nothing: the holder creates it (`0600`) when missing; a client
  opens it read-only, and a missing file means "not in maintenance".
- **The row.** `maintenance.state` says which operation runs (`migrating`, `restoring`), and
  `maintenance.generation` goes up by one at the end of every migration and restore. See
  [`schema.md`](schema.md#maintenance).

**Ordering invariant.** The holder takes the lock *before* it writes the non-idle state, and writes `state = 'idle'`
with the bump *before* it releases the lock. So a non-idle row with the lock free (a **stale row**) only exists after
a crash, or a guard dropped with no Tokio runtime. Clients treat a stale row as maintenance too, until the app
recovers it.

### Holder (feature `maintenance-holder`, Harvey.app only)

`migrate` enables `maintenance-holder`; `tests/migrate_gate.rs` checks that `harvey-mcp`, `harvey-ffi` and
`harvey-bench` never get it.

- `MaintenanceGuard::acquire(db, op, clock)` takes the exclusive lock of the data directory of `db`, without blocking
  (held → `Maintenance`).
  A client's probe holds the lock for microseconds, so the attempt is retried for up to 50 ms before giving up. Then,
  in one `BEGIN IMMEDIATE` transaction, it reads `generation_before` and sets `state = op`, `started_at` and
  `updated_at` from the clock. If that write fails, the lock is released.
- `finish()` writes `generation = max(generation_before, current) + 1`, `state = 'idle'`, `started_at = NULL` as an
  upsert (a restored row with an older generation or a non-idle state, or a missing row, is re-asserted), then
  releases the lock, and returns the new generation. On a write error the lock is still released; the row is left
  for recovery.
- **`Drop` without `finish`** is a safety net. Inside a Tokio runtime, a spawned task does the `finish` write and only
  then closes the file. With no runtime only the file is closed, and the row stays non-idle until recovery. Call
  `finish()` on success and on error.
- `recover(db, clock)` runs at app startup, after the migrations and before the app opens its `ManagedDb` (a pending
  migration already resets a stale row when it releases the lock). It takes the lock without blocking. If
  the row says `migrating` or `restoring`, it logs it, resets the row to idle and bumps the generation
  (`Recovered(op)`); otherwise it returns `Clean`, after a read only: it does not wait for another process's write.
- `MaintenanceHooks` (feature `migrate`) holds a guard between the runner's `acquire_maintenance` and
  `release_maintenance`; release calls `finish()`.

### Client (`ManagedDb`, no feature gate)

`harvey-mcp`, the widget and the app's own service pools open the database through `ManagedDb::open(config)`.
It opens the `Db` and runs `check()` once (so it fails with `Maintenance` during maintenance). Before each operation,
`check()`:

1. probes the lock (shared, non-blocking, released at once): held → `Maintenance`;
2. runs one query on the reader pool, `SELECT state, generation FROM maintenance WHERE id = 1`: not idle →
   `Maintenance`. A missing row counts as idle at generation 0;
3. when the generation differs from the one its `Db` was opened at, opens a new one through
   `Db::open` with the same config, so `user_version` is checked again. Client role: `SchemaMismatch` and
   `NotInitialised` come straight from the factory. App role: a database that needs a migration is refused with
   `SchemaMismatch { found: from, expected: latest_version }`; a `ManagedDb` never migrates.

It returns the `Db` (`Arc<Db>`) to run the operation on. An async mutex makes concurrent callers reconnect once, and
the generation is stored only after a successful reopen. A reconnect does not close the old `Db`: an operation that
got it from an earlier `check()` runs to its end, and its pools close when the last `Arc` drops (closing it under
the mutex could also wait forever on a connection the reconnecting task holds). If the reopen fails, no `Db` is kept:
every later `check()` tries again and returns that error until the database is usable.

`status()` says which operation holds the database: `Held(op)` when the lock is held (`Migration` if the row cannot be
read) or the row is not idle, else `Idle`. It never reconnects, so it fails with `PoolClosed` after a restore: the
app's `maintenance_status` uses `check()` (`AppDb::maintenance_state`). `generation()` is the last generation seen;
`close()` closes the pools at once, for shutdown (a later `check()` opens them again).

The app's own `ManagedDb` also sees `Maintenance` while the app holds the guard. The migration runner and the restore
engine work on a plain `Db`.

Between the probe and the operation a holder may take the lock. A read then sees one consistent snapshot, before or
after the operation. A write is refused: `Repository::write` (harvey-core), the one write path of the app, MCP and the
widget, calls `maintenance::ensure_idle` inside its `BEGIN IMMEDIATE` transaction and answers `Maintenance` unless the
row is idle. The holder marks the row in a write transaction too, so a write either commits before the operation starts
or not at all. Only the holder's own writes (the guard, `recover`, the migrations, the restore copy) skip this check:
they use `harvey_db` directly.

**Why not `PRAGMA data_version`.** It changes on every commit by another connection, so it cannot tell "someone
wrote a row" from "the file was replaced or the schema changed". The generation changes only when a migration or a
restore ends.

Logs go to stderr with the `harvey-db:` prefix: operation names and generation numbers only, never paths or values.
`Display` and `Debug` of every type here hold no path or value.

### Testing

`crates/harvey-db/tests/maintenance_holder.rs` covers the holder in process. `tests/maintenance.rs` covers the
client against a holder in a real child process. The test binary re-runs itself on one hidden test
(`--exact child_process_role --ignored`), with an env var choosing the role. The child prints a ready line once it
holds the guard; the parent waits on that line (with a deadline, never a fixed sleep), then either closes the
child's stdin to make it call `finish()`, or kills it with `SIGKILL`.

The multi-process concurrency harness (#38) checks the whole picture with real writer processes on one file: three
writers at once, a long reader, a migration and a restore under the lock with clients connected, and a writer
killed inside its transaction. See [testing-concurrency.md](testing-concurrency.md).

## Restore copy

`harvey_db::restore` (#65, feature `restore`) puts a prepared database in place of the live one while `harvey-mcp` and the
widget may have it open. Only `harvey-app` enables the feature, through `harvey-core/backup`: `tests/migrate_gate.rs` checks that `harvey-mcp`,
`harvey-ffi` and `harvey-bench` cannot, even with all their features, and `crates/harvey-core/tests/dependency_guard.rs`
that `rusqlite` is in no other shipped graph. `rusqlite` is there for SQLite's backup API, which sqlx does not have; both
link the same SQLite library.

Two calls, under one `MaintenanceGuard` of kind `Restore` (another kind is refused with `db.restore_guard`):

1. `copy_into_live(guard, prepared, busy_timeout)`, after every other change to the prepared file.
   - First, in one transaction on the prepared file, it copies the live `maintenance` row (`restoring`, the live
     generation) and raises the `change_log` counter of `sqlite_sequence` to the live one, never lowering it. The file is
     left in `journal_mode = DELETE`: a single file.
   - Then one `step(-1)` of the backup API, so one transaction on the live database: the one of the guard's `Db`.
   - It takes the guard and gives it back with the result: the copy runs on a blocking thread, which keeps the lock even if
     the future is dropped. After an error it can be called again.
2. `guard.finish()`, on success and on error: generation + 1, row idle, lock released. The guard reads and writes through
   the `Db` it was acquired on, so that `Db` must still be open for both calls.

What SQLite guarantees, checked in `tests/restore.rs`:

- the live database stays in WAL mode, whatever the mode of the prepared file;
- a reader does not block the copy. It keeps its snapshot to the end of its transaction, and its next one sees the new
  content, on the same connection;
- a writer does: SQLite waits for `busy_timeout`, then the copy is tried again with the `Db`'s retry policy, then the
  result is `DbError::Busy`;
- a copy that fails, or whose process dies, leaves the live database unchanged. After the copy and before `finish`, the
  content is complete and the row says `restoring`. Either way `recover` gives idle and generation + 1;
- the page sizes must be the same: a WAL database cannot change its own, so the copy fails with `SQLITE_READONLY`.

The copy goes through the `-wal`: count on free space for the size of the prepared file until the next checkpoint.

## Restore

`harvey_core::backup::restore` (#65, feature `backup`, Harvey.app only) builds on the copy above. `RestoreService` has two
steps, and does one thing at a time: an open panel, a prepare or a commit refuses the others.

**Prepare** works on a private copy, `tmp/restore-…/harvey.sqlite` (0700/0600), and only reads the live database:

1. find the file (an id of the backup list, looked for in the backup folder, or the open panel), and have iCloud download it if
   needed;
2. decrypt it and compare its SHA-256;
3. `integrity_check`, then the schema version (newer: `SchemaMismatch`; none: damaged), then the page size. It must be the
   live one: no Harvey build sets it, and SQLite could not copy the file;
4. migrate an older schema with the migration runner, then `foreign_key_check`;
5. count the rows and ask each `RestoreImpactProvider` for its warnings.

The copy is deleted by the next prepare, a cancel, a successful commit, after 30 minutes, or by the next start.

**Commit** runs on its own task, to its end:

| # | Step | If it fails |
| --- | --- | --- |
| 0 | Load the backup key (a Keychain prompt must not keep others in maintenance), wait 10 s at most for a backup that is copying the live database (then `backup.in_progress`), open a `Db` for the guard | nothing changed |
| 1 | `RestoreHost::pause`: the export's lock, the change feed | nothing changed |
| 2 | `MaintenanceGuard::acquire(Restore)`, then `maintenance_changed(true)` | nothing changed |
| 3 | `RestoreHost::close_pools` | 8, then the error |
| 4 | Safety copy `snapshots/pre-restore-YYYYMMDD-HHMMSS.harvey-backup` (local time), encrypted. None, no restore | same |
| 5 | `before_copy` hooks (the [retention settings](#settings), the numbering schemes), then the live counters go to the [high-water marks](#high-water-marks) | same |
| 6 | `raise_counters` hooks, in the prepared copy. One transaction with `before_copy` | same |
| 7 | `copy_into_live` | same |
| 8 | `guard.finish()`; if it fails, `recover` once | the row waits for the next start |
| 9 | `restored()` if step 7 succeeded, `maintenance_changed(false)`, then resume what step 1 paused, delete the prepared copy | logged |
| 10 | `after_restore` hooks, on a task of their own | logged |

- What a backup to the user's folder does meanwhile: see [Backups](architecture.md#backups-to-the-users-folder).
- Until step 7 commits, a failure leaves the live content unchanged; only the generation goes up. The prepared copy is
  kept for another try.
- When step 8 fails twice, step 9 sends `restart_required()` instead of the first two: the app still refuses every command
  until its next start. If the
  copy was made, the commit is a success all the same.
- A crash is a stale row, whatever the step: the next start recovers it. Before step 7 commits, the content is the old
  one; after it, the restored one, counters included.
- A failed try can leave its safety copy in `snapshots/`. Nothing deletes the `pre-restore-…` files.

### Going back by hand

`<data dir>` is the App Group container (`DataDir`), under `~/Library/Group Containers/`, which the Finder hides: use ⇧⌘G in
the Finder or in the open panel.

- Harvey starts: restore a file of `<data dir>/snapshots/` like any backup, by choosing the file
  (`backup_restore_pick_file`). It is encrypted with this Mac's key.
- Harvey does not start: quit Claude Desktop and Harvey, move `harvey.sqlite` with its `-wal` and `-shm` out of `<data dir>`,
  start Harvey on a new database, then restore the same way. The high-water marks are still there, but they hold the
  numbering counters only as of the last restore (see [High-water marks](#high-water-marks)).

## High-water marks

`HighWaterMarks` (`high-water-mark.json`, FR-137) keeps the highest value each numbering counter reached, outside the
database, so a restore cannot make a number come back.

```json
{ "version": 1, "marks": { "<key>": 12 } }
```

- Keys match `[a-z0-9_.:/-]+`: ids and periods, never a name or a reference. Values are integers, zero or more.
- `raise(&[(key, value)], now)` keeps the larger of the two values and returns every mark. `read(now)` returns them too.
  Unknown top-level fields and a higher `version` survive a rewrite.
- Harvey.app and `harvey-mcp` may both raise: each change holds an exclusive `flock` on `high-water-mark.lock` (at most 5 s
  of waiting, then `Busy`) and replaces the file atomically (`0600`).
- A corrupt file is moved to `high-water-mark.json.corrupt-<UTC timestamp>` and logged without its content; the marks start
  again empty. A file that cannot be read (permissions, disk) is an error and stays: its marks may be fine.

The numbering counters (#69) are marked as `numbering:<target>:<reset>:<scope>:<period_key>:<scope_key>`, for example
`numbering:matter:yearly:global:2026:`. The key names the schemes that count together, not one scheme, so a mark still
counts when the scheme was changed after the backup. The value is the next one to give.

Marks are raised from the live counters when a restore commits, not at each allocation. So:

- a restore keeps every number given before it, by the live database or by an earlier restore;
- when the live numbering tables cannot be read at that moment, the restore goes on with a warning, and the numbers
  given since the last restore are not protected;
- a mark for a reset and scope that neither the backup nor the live database has a scheme for raises nothing;
- with a per-area scope, the key holds the area's id. An area created after the backup is gone after the restore: one
  created again with the same code has another id, and its count starts at 1.

## Settings

Every setting is declared once in `crates/harvey-core/src/settings/registry.rs`, with the `settings!` macro: a key
(`domain.name` or `domain.group.name`, each part `[a-z][a-z0-9_]*`), a Rust type, a default, a scope, an exposure and an optional
validator. The macro generates a typed handle per key (`DISPLAY_REFERENCE_ONLY: Setting<bool>`), the type-erased
`REGISTRY` and `SettingsValues`: one optional field per `Ui` key, serde-renamed to the dotted key, exported to
TypeScript. Features add their keys to that table.

| Scope | Stored in | `change_log` | Restored with a backup |
| --- | --- | --- | --- |
| `Shared` | the `settings` table (`key`, `value_json`, audit columns) | yes | yes, but the retention |
| `Device` | `local.json` in `LocalDir` | no | no |

`Ui` settings are readable and writable by the webview (`settings_get` / `settings_update`); `Internal` ones by Rust
only. `harvey-core::settings::SettingsService` does both scopes. Only Harvey.app may write (another actor source is
`PermissionDenied`), and only Harvey.app builds the service with the file store: `harvey-mcp` and the widget never
read `local.json`.

**Reads.** No row (or no key in `local.json`) gives the default. A stored value that no longer decodes into the
type or fails its validator also gives the default, with a warning that names the key only, never the value. Rows
whose key is not declared are ignored and left in place.

**Shared writes.** One `ctx.write` transaction: read the row, upsert it (`updated_at` via `tx.touch`,
`created_by` / `updated_by` = the actor), then `tx.record` with entity `settings`, `entity_id` = the key, sides
`{"value": …}`: `Change::create` for the first write, `Change::update` after. Writing the value already in effect
(the stored one, or the default when there is no row) is a no-op: no row, no `change_log`, no event. The comparison
runs before the transaction, because a write transaction must record a change. Defaults are never written.

**Backup settings.** `backup.interval_hours` is `Shared`, `Ui` (1 to 168, default 4). `backup.folder` (path and
bookmark together), `backup.key_ref` and `backup.recovery_key_saved_at` are `Device`, `Internal`: they belong to one Mac,
and the path never reaches the webview.

The retention (#64) has three more `Shared`, `Ui` settings, whole numbers:

| Key | Default | Range | Keeps |
| --- | --- | --- | --- |
| `backup.retention.all_hours` | 48 | 1 to 8 760 | every backup that is at most this old |
| `backup.retention.daily_days` | 30 | 1 to 3 650 | the last backup of today and of each of this many days before |
| `backup.retention.monthly_months` | 12 | 1 to 120 | the last backup of this month and of each of this many months before |

A change deletes nothing by itself: it applies after the next good backup. Before a deletion, and only there, a stored
value that is not valid does not count as the default: nothing is deleted.

Although `Shared`, the three survive a [restore](#restore), which keeps the live values (`KeepRetention`): with older
ones, the next backup could delete history that the user chose to keep. A setting without a live row was never chosen on
this Mac, and keeps the value of the backup, as on a new Mac. A live value that cannot be read or is not valid does not stop the restore: the restored one stays, with a warning.
The row is copied as it is, `updated_by` included, and no `change_log` row is added.

**`local.json`.** `harvey_db::LocalSettingsFile` does the I/O, `harvey-core` implements `DeviceStore` on it.

- Format: `{ "version": 1, "values": { "<key>": <value> } }`. A rewrite keeps unknown keys in `values`, unknown
  top-level fields and a higher `version` (a newer Harvey's file is read key by key).
- Missing file: every value is its default. The directory is created `0700`, the file is written `0600`.
- Atomic write: a temp file `local.json.tmp-<pid>-<n>` (`0600`) in the same directory, `fsync`, `rename`, then
  `fsync` of the directory. A crash leaves the old file whole; a leftover temp file is never read.
- A file that cannot be read or parsed (not JSON, not an object, `values` not an object) is renamed to
  `local.json.corrupt-<UTC timestamp>`, logged without its contents, and read as empty. Write failures are
  `CoreError::Storage`.
- `SettingsService` loads the file once, lazily, and keeps it in memory. Writes are read-modify-save under a mutex;
  the cache changes only after a successful save.

**Why device writes are not in `change_log`.** `change_log` describes the shared data: the change poller turns it into
`entity_changed` events, MCP undo reads it, and it is restored with the database. Device settings are none of these.
They belong to one Mac (window frame, local preferences), must survive a restore of the database unchanged, and are
not data an MCP client may undo. Logging them would make a restore bring back another Mac's values, or an undo
change this Mac's window. Harvey.app emits `entity_changed { entity: "settings" }` itself after a device write, so
every window still refreshes.
