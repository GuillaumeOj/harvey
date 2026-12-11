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
The Team ID and `dev-ids` are explained in [`dev-setup.md`](dev-setup.md). Next to `harvey.sqlite` the type gives the paths of
`maintenance.lock`, `harvey-app.lock`, `snapshots/` and `high-water-mark.json`; nothing creates them yet.
`LocalDir` (`HARVEY_LOCAL_DIR`, else `~/Library/Application Support/com.harvey[.dev]/`) holds device-local settings.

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
The options are built in one function: it is where a future SQLCipher `PRAGMA key` goes.

## The write rule

All writes go through `tx::write`, never through a pool directly:

```rust
write(&db, async move |conn| {
    sqlx::query("INSERT INTO matter (reference) VALUES (?)").bind(reference.clone()).execute(&mut *conn).await?;
    Ok(())
})
.await?;
```

`write` runs the closure inside `BEGIN IMMEDIATE`, so the write lock is taken first and a later `SQLITE_BUSY` cannot
appear halfway. On `BUSY` or `LOCKED` (at `BEGIN`, in the closure or at `COMMIT`) it rolls back and **re-runs the
whole closure** after 50 ms, 200 ms, 800 ms (±50 %), then gives up with `DbError::Busy`. Any other error rolls back and is
returned at once. `read` does the same on the readers with a deferred `BEGIN` (a consistent snapshot).

**The closure is pure database work**: no filesystem, EventKit or network calls, no user interaction, no channel
awaits, and no side effect that cannot be repeated. Declare it `async move` and clone what it needs: a closure that
borrows its environment makes the future not `Send`, and the compiler reports it as "implementation of `Send` is not
general enough".

## Errors and privacy

`DbError` keeps the SQLite extended code, and for `UNIQUE` / `NOT NULL` / `PRIMARY KEY` / `CHECK` failures the column
list (`matter.reference`) when it is made of identifiers only. It never holds a bound value, a row, SQL text or a path:
the original `sqlx::Error` is dropped on conversion, and I/O errors keep their `ErrorKind` only. `Busy` maps to
`AppError::Storage` in #34.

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
5. Any error rolls the whole run back, earlier migrations of the run included. `foreign_keys` is set back to `ON` on
   every path and read back. Then the connection is closed instead of going back to the pool, on every path
   (cancellation included): a migration may leave connection-scoped state on it (a pragma such as `locking_mode` or
   `synchronous`, a temp table or trigger), so the next write gets a fresh connection with the standard options.
6. `hooks.release_maintenance()` runs whenever step 2 succeeded, on success and on every error. It does not run when
   the run future is dropped (cancelled) half-way, so the maintenance lock must not outlive its holder. A migration
   error wins over a release error (which is only logged); after a successful migration a release error is returned,
   and the database stays migrated.
7. On success `db.status()` becomes `Ready`. Logs hold versions and error keys only.

The hooks are async (`HookFuture`, a boxed future, so `&dyn MigrationHooks` works). `NoopHooks` does nothing; it is
used until the maintenance lock (#35) and the encrypted snapshot (#64) implement the trait.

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
