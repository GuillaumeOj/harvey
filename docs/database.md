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
| `App { latest_version }` | the directory (0700) and the file (0600) | newer than `latest_version`: `SchemaMismatch`, nothing written. Older: `status()` is `NeedsMigration { from }` (the runner is #32). |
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
