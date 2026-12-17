# Multi-process concurrency tests

Harvey.app, `harvey-mcp` and the widget are three OS processes writing one SQLite file (see
[database.md](database.md)). The concurrency harness (#38) runs real processes on one file and checks what they rely
on:

- no write ever fails with "database locked";
- nothing committed is lost;
- `change_log` has exactly one row per mutation, in order;
- a migration or a restore under the maintenance lock interacts correctly with connected clients.

It is test code only. Production code and migrations are not touched.

## Running it

```sh
cargo test -p harvey-core --test concurrency --features concurrency-harness
```

Once built, the whole target takes about 11 s locally (5 scenarios run in parallel; the longest, `three_writers`, is
10 s), and under 3 s at `HARVEY_CONCURRENCY_SCALE=0.2`. CI runs exactly this command in its own
step on both `test-rust` legs (see [ci.md](ci.md)).

Both the target and `harvey-writer` need the `concurrency-harness` feature (`test-util` + `migrate`). Without it they
are not built, so a plain `cargo test` and the CI coverage run leave the harness out.

| Variable | Default | Effect |
| --- | --- | --- |
| `HARVEY_CONCURRENCY_SEED` | the current time | Base seed. Writer `i` gets `base + i` (`setup` is writer 0). Set it to replay a run. |
| `HARVEY_CONCURRENCY_SCALE` | `1.0` | Multiplies every scenario duration and op count. `0.2` gives a quick local run (a few seconds). Maintenance holds never go below 1 s, and the windows before and after them never below 300 ms, whatever the scale. |

One scenario: `cargo test -p harvey-core --test concurrency --features concurrency-harness -- crash`. Add `--nocapture` to print
every summary of a passing run.

### Reading a failure

A failing scenario panics with:

- the assertion that failed;
- `base seed N (replay with HARVEY_CONCURRENCY_SEED=N)` and the scale;
- one line per process, in the order they ended: exit status (`exit 0`, `signal 9`, `killed: timed out after …`) and
  its summary line;
- the last 20 lines of each process's stderr (`harvey-db:` logs, and the writer's own error on exit 1).

A process that runs past its deadline (its expected run time plus 30 s) is killed and the test fails. So does a writer
that never connects: `go()` names the missing writers after 30 s.

## Layout

| Path | What |
| --- | --- |
| `crates/harvey-core/tests/bin/harvey-writer.rs` | The writer process (`[[bin]] harvey-writer`). |
| `crates/harvey-core/tests/concurrency.rs` | The test target (`[[test]] concurrency`): one `#[test]` per scenario. |
| `crates/harvey-core/tests/concurrency/protocol.rs` | The contract shared by both: test migrations, `Summary`, marker files. |
| `crates/harvey-core/tests/concurrency/spawn.rs` | `Env` (temp data dir, barrier, seeds, scale, failure log) and `Running` (one process). |
| `crates/harvey-core/tests/concurrency/verify.rs` | The reusable verifiers. |
| `crates/harvey-core/tests/concurrency/scenarios.rs` | The scenario registry and the scenarios. |
| `crates/harvey-core/tests/concurrency/migrations/` | The test migrations' SQL. |

## Test migrations

The test set is `harvey_db::MIGRATIONS` plus two migrations:

- **T1** creates `concurrency_item`, at version `LATEST_SCHEMA_VERSION + 1` ("N");
- **T2** adds a nullable `note` column and an index, at `LATEST + 2` ("N+1"). That is enough for a client built for N
  to get `SchemaMismatch`.

The SQL is in `tests/concurrency/migrations/`, linted by `scripts/sqlfluff.sh` like the production migrations.

```sql
concurrency_item (id TEXT PK /* UUIDv7 */, writer TEXT, seq INTEGER, payload TEXT, created_at TEXT,
                  UNIQUE (writer, seq)) STRICT   -- + note TEXT NULL at N+1
```

## The writer

`harvey-writer` goes through the real code paths only:

1. `DbConfig::new(data dir, role)` and `ManagedDb::open`: `App { latest_version }` for `--role app`,
   `Client { expected_version }` for `mcp` and `widget`, where the version is `--schema-version`.
2. `ManagedDb::check()` before each operation.
3. `Ctx::new(db, SystemClock, Actor)`, then `Ctx::write`. Each row is recorded with
   `WriteTx::record(Change::create("concurrency_item", id, after))`.

Retries are the pipeline's own `RetryPolicy`; the writer adds none on top. Payloads are seeded hex filler, never
personal data. Logs go to stderr; the summary goes to stdout.

| Argument | Meaning |
| --- | --- |
| `--data-dir <dir>` | The data directory (the `HARVEY_DATA_DIR` equivalent). Required. |
| `--scenario <mode>` | The mode, below. Required. |
| `--role app\|mcp\|widget` | Who writes (`change_log.source`); default `app`. |
| `--schema-version <n>` | The version this writer is "built for"; default N. |
| `--ops <n>`, `--duration-ms <ms>` | Stop after `n` transactions or after `ms`, whichever comes first. Neither: one transaction. |
| `--rate <ops/s>` | Transactions per second; `0` = as fast as possible. |
| `--burst <k>` | Rows per transaction (default 1). |
| `--seed <u64>`, `--writer-id <text>` | The filler seed; the `writer` column and the summary's name. |
| `--go-file <path>` | Take part in the start barrier (below). |
| `--hold-ms <ms>`, `--delay-ms <ms>` | The hold of `read-hold` / `maintain-*`; a sleep after the barrier. |

An unknown argument, a missing value or a bad number exits with code 2. A failure before any work (data dir, open)
exits with code 1. Otherwise the exit code is 0 and the errors are counted in the summary.

### Modes

| Mode | Does |
| --- | --- |
| `setup` | App role: migrates to `--schema-version` with `migrate::run_with` under the real `MaintenanceHooks`. |
| `write` | The writer loop (below). |
| `read-hold` | One read transaction. Takes a snapshot (`count`, `seq_sum`, `max_id`, `change_log` count), sleeps `--hold-ms`, then snapshots again in the same transaction. Reports both and the hold window. |
| `maintain-migrate` | App role: like `setup`, but holds the lock `--hold-ms` after `acquire` before migrating. The hold is a sleep in a hook wrapper, not in the write path. |
| `maintain-rewrite` | App role. Takes `MaintenanceGuard::acquire(.., Restore, ..)`. In one transaction it copies `concurrency_item` to a temp table, deletes every row and inserts them back unchanged. Then it holds `--hold-ms` and calls `finish()` (generation + 1). This is the stand-in for #65's restore. |
| `crash` | The writer loop for `--ops`, then one more write. After its `INSERT` and before returning, that write writes `<data dir>/in-tx` (the uncommitted `seq`) and waits forever. The harness `SIGKILL`s it. |

**Writer loop.**

- `seq` starts at 1 and advances only on a commit, so a writer's rows are exactly `seq = 1..=committed`.
- A `Maintenance` refusal (from `check()` or the write) is counted and the same `seq` is retried after 20 ms.
- `SchemaMismatch` is counted and ends the loop, with exit 0. This includes a mismatch at open, for a writer built
  for an older version.
- A busy error is counted in `busy_retries`. Any other error is counted by kind in `errors`. In both cases the loop
  goes on.

### Barrier and marker files

The harness passes `--go-file <tmp>/go` to every process except `setup`.

1. Each such process connects, then writes `<go file>.<writer id>.ready` (`protocol::ready_file`). It also writes it
   if it ends before the barrier, so the harness never waits on a process that is gone.
2. It then polls for the go file. `Env::go()` writes the go file once every ready file exists.

`crash` signals the harness through `<data dir>/in-tx` (`protocol::IN_TX_FILE`).

### Summary

There is one JSON line on stdout: `protocol::Summary`, which both sides (de)serialise.

| Key | Meaning |
| --- | --- |
| `writer`, `role`, `seed` | Who: `role` is `app`, `mcp` or `widget`. |
| `committed` | Rows committed (`maintain-rewrite`: rows rewritten). |
| `busy_retries` | See below. |
| `maintenance_rejections` | `Maintenance` refusals (at open, `check()` or write), each retried. |
| `schema_mismatch` | 1 when the writer stopped on `SchemaMismatch`. |
| `generations_seen` | Every maintenance generation seen, in order, without repeats. |
| `errors` | Any other failure, `{"<where>: <error>": count}`. |
| `elapsed_ms` | From the go file to the end. |
| `outcome` | `setup` and `maintain-migrate`: `{from, to}`. |
| `read_hold` | `read-hold`: `{first, second, hold_from, hold_to}`. |

**`busy_retries` is not a contention counter.** The pipeline exposes no count of its own retries, so the writer cannot
see them. `busy_retries` counts only the busy errors that **reach the writer**:

- a `check()` that failed as busy;
- a write that came back `CoreError::Storage` after `RetryPolicy` spent all its retries, on top of SQLite's 5 s busy
  timeout.

So `busy_retries = 0` means "no operation ever failed as busy", which is the property the harness asserts. It does
**not** mean the writers never waited on each other: they do, inside SQLite's busy handler and the pipeline's backoff,
and that is invisible here. Use `elapsed_ms`, `committed` and the long-reader window check to reason about throughput.

## Verifiers

`verify.rs` holds the verifiers. They take a `Db` (`Env::db(version)` opens one as a client) and the summaries of the
writers whose rows they check. Pass only processes that write `concurrency_item` rows under their own `writer` id,
not `read-hold` or `maintain-*`.

| Verifier | Checks |
| --- | --- |
| `assert_commits_present(db, summaries)` | Per writer: `count(*) = committed` and `seq` spans `1..=committed`. With `UNIQUE (writer, seq)`, that means exactly those rows. |
| `assert_change_log_matches(db, summaries)` | Per writer: one `create` `change_log` row per item, with the writer's `source`. Over the whole table: as many `change_log` rows as items, no id logged twice, no row without its item. |
| `assert_change_log_monotonic(db)` | `change_log.id` has no duplicate and no gap (nothing deletes from it, and a rolled-back insert does not use up an `AUTOINCREMENT` value). Each writer's rows appear in `seq` order. `at` is **not** compared: separate processes have separate clocks. |
| `assert_integrity(db)` | `PRAGMA integrity_check` is `ok`; `PRAGMA foreign_key_check` is empty. |
| `assert_no_busy(summaries)` | `busy_retries = 0` for every writer. |
| `assert_all(db, writers)` | The five, plus `committed > 0` and `errors` empty for each writer. |

`verify::ints(db, sql, binds)` runs one read query and returns its first row as `[i64; N]`, for scenario-specific
checks.

## Scenarios

| # | Test | Processes | Asserts |
| --- | --- | --- | --- |
| 1 | `three_writers` | app (100 tx/s × 5 rows), mcp (40/s), widget (20/s), 10 s | `assert_all`; no maintenance, no mismatch. |
| 2 | `long_reader` | app + mcp for 5 s; `read-hold` of 3 s starting after 1 s | Both reads equal and non-empty. Each writer commits at least a quarter of its nominal rate inside the hold window (`created_at` between `hold_from` and `hold_to`). `assert_all`. |
| 3 | `migration_while_mcp_connected` | mcp built for N; `maintain-migrate` to N+1 with a 2 s hold after 1 s; then mcp built for N+1 | The N writer: `maintenance_rejections > 0`, `schema_mismatch = 1`, rows from before all present. Migration `{from: N, to: N+1}`, generation + 1. `user_version = N+1`, the T2 column and index present. The N+1 writer commits at the new generation. Verifiers on both. |
| 4 | `maintenance_generation` | mcp + widget for 5 s; `maintain-rewrite` with a 2 s hold after 1 s | Both writers: `maintenance_rejections > 0`, `generations_seen = [g, g+1]`, rows created after the release. The row is `idle` at `g + 1`. `assert_all`: nothing lost by the rewrite. |
| 5 | `crash` | app + widget for 4 s; a `crash` writer killed after 20 commits | The others: `assert_all`. The killed writer: the in-flight `seq` is absent, and exactly `seq = 1..in-flight-1` are there with their `change_log` rows. |

Thanks to the floors on the holds and windows (see the variables table), `maintenance_rejections > 0` does not depend
on timing: a client checks every 25–50 ms and backs off 20 ms after a refusal, so a 1 s hold refuses it dozens of
times.

**Platforms.** CI runs the target on both `test-rust` legs (`macos-15`, `ubuntu-24.04`). The maintenance lock is
`std` `File::try_lock`, which is `flock(2)` on both. No difference between BSD and Linux `flock` has shown up so far;
record one here if a leg ever behaves differently.

## Adding a scenario

1. Write `fn my_scenario(env: &Env) -> Report` in `scenarios.rs`:
   - `env.setup(version)`;
   - `env.spawn(Writer::…)` for each process (the `app`, `mcp` and `widget` presets, or `Writer::new(mode, role, id)`
     with its builders);
   - `env.go()`, then `.wait()` each process for its `Summary` (or `.kill()` one);
   - then the assertions and verifiers.

   Scale durations and counts with `env.ms` / `env.n`.
2. Add a row to `SCENARIOS`.
3. Add its name to the `scenarios!` list in `tests/concurrency.rs`. `registry_has_a_test_per_scenario` fails if the
   two lists differ.
4. If it needs a new behaviour, add a mode to `harvey-writer`: one `Mode` variant, one arm of `run`, and its fields in
   `protocol::Summary` when it reports something new.

## Next steps

- **#65, restore while MCP writes.** Replace `maintain-rewrite`'s body (the copy, delete and re-insert) with the real
  restore engine's online backup, under the same `Restore` guard and hold. Scenario 4 then becomes "restore while MCP
  writes" unchanged: rejections during the hold, the new generation, writes after the release, nothing lost relative
  to the restored content (adjust `assert_commits_present` if the restore brings back an older snapshot).
- **#111, #87: the real processes.** Swap the stand-in `mcp` and `widget` writers for the real `harvey-mcp` binary and
  the widget FFI driver, each printing the same `Summary` line and honouring the same `--go-file` and ready-file
  contract. The verifiers and scenarios stay as they are: they only read the database and the summaries.
