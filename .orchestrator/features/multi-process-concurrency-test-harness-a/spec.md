# Multi-process concurrency test harness (#38)

Parent epic: #5. Depends on #34 (mutation pipeline, merged) and #35 (maintenance lock, generation, `ManagedDb`;
closed on GitHub, **not yet in this integration branch**: see "Base" below). Blocks #65.

## Goal

Prove, with real OS processes on one SQLite file, the properties that three writers (app, `harvey-mcp`, widget)
depend on: no write ever fails with "database locked", nothing committed is lost, `change_log` stays one row per
mutation and strictly ordered, and migration / restore under the maintenance lock interact correctly with connected
clients. This issue *is* tests: no production behaviour changes.

## Base

Tasks build on `harvey_db::maintenance` (`ManagedDb`, `MaintenanceGuard`, `MaintenanceHooks`, `Generation`) from
#35. The integration branch was cut from a `main` without it. Before any task starts, the integration branch must be
rebased on an `origin/main` that contains #35 (the lead asks the user; the sandbox cannot reach GitHub).

## Decisions

### 1. Writer binary

- `[[bin]] name = "harvey-writer"`, `path = "tests/bin/harvey-writer.rs"`, `required-features = ["test-util",
  "migrate"]` in `crates/harvey-core/Cargo.toml`. Under `tests/` so it counts as test code (excluded from the
  coverage gate). The harness finds it with `env!("CARGO_BIN_EXE_harvey-writer")`. No new dependency: hand-rolled
  argument parsing; `tokio` runtime and `serde_json` come from existing (feature-unified) dependencies. If a
  dependency is unavoidable, it is a dev-dependency with an exact pin and the lead is told why.
- Arguments: `--data-dir <dir>`, `--role app|mcp|widget`, `--schema-version <n>` (the version this writer is
  "built for": `OpenRole::Client { expected_version }` for mcp/widget), `--ops <N>` and/or `--duration-ms <ms>`,
  `--rate <ops/s>` (0 = as fast as possible), `--burst <k>` (app: k rows per transaction), `--scenario <name>`,
  `--seed <u64>`, `--writer-id <text>` (e.g. `mcp-0`), `--go-file <path>` (start barrier), plus the scenario
  control files listed below. Unknown argument → exit code 2.
- Opens through the **real** factory: `DbConfig::new(DataDir, role)` → `ManagedDb::open`; each operation calls
  `ManagedDb::check()` then builds a `Ctx` (`Actor::app()/mcp()/widget()`, `SystemClock`) on the returned `Arc<Db>`
  and writes with `Ctx::write`, which records `Change::create("concurrency_item", id, after)` through
  `WriteTx::record`. No shortcut in the write path: retries are the pipeline's own `RetryPolicy`.
- Modes (a single `match` on `--scenario`, the binary's part of the scenario registry):
  - `setup`: app role; migrates to `--schema-version` with `migrate::run_with(db, &MaintenanceHooks, &test_set)`.
  - `write`: the writer loop.
  - `read-hold`: opens a read transaction, reads `count(*)` and a checksum, sleeps `--hold-ms`, reads again in the
    same transaction, reports both (they must be equal), commits.
  - `maintain-migrate`: app role; `run_with` to `--schema-version` under the real `MaintenanceHooks`, holding the
    lock at least `--hold-ms` (a hook-free sleep after `acquire` is allowed: the hold is the test's knob, not the
    write path).
  - `maintain-rewrite`: app role; `MaintenanceGuard::acquire(.., MaintenanceOp::Restore, ..)`, in one transaction
    copies `concurrency_item` to a scratch table, deletes and re-inserts every row unchanged (stand-in for #65's
    online-backup copy), holds `--hold-ms`, `finish()`.
  - `crash`: a write whose closure, after its `INSERT` and before returning, writes `<data-dir>/in-tx` (holding
    the uncommitted row's `seq`) and sleeps forever; the harness `SIGKILL`s it.
- Writer loop semantics: `seq` starts at 1 and only advances on a committed write, so a writer's rows are exactly
  `seq = 1..=committed`. A `Maintenance` error is counted in `maintenance_rejections` and the same `seq` is retried
  after a short sleep; `SchemaMismatch` is counted and ends the loop (exit 0, reported). Any other error is counted
  by kind and the loop continues.
- Table rows: `concurrency_item(id TEXT PK (UUIDv7), writer TEXT, seq INTEGER, payload TEXT, created_at TEXT,
  UNIQUE(writer, seq)) STRICT`; payload is seeded random filler (no personal data).
- Summary on stdout, one JSON object, keys fixed: `writer`, `role`, `seed`, `committed`, `busy_retries` (retries
  seen through a counter the writer can read without changing the pipeline; if the pipeline exposes none, the
  field is the number of `Storage` errors that ended a write after the retries, and the doc says so),
  `maintenance_rejections`, `schema_mismatch`, `generations_seen` (list, in order), `errors` (`{kind: count}`),
  `elapsed_ms`. Logs go to stderr only.

### 2. Test migration set

- Production migrations are not modified. The test set = `harvey_db::MIGRATIONS` + `T1` (version
  `LATEST_SCHEMA_VERSION + 1`: `concurrency_item`) + `T2` (`+ 2`: an additive change, e.g. a nullable column and an
  index, enough to make a version-N client see `SchemaMismatch`). SQL lives in `crates/harvey-core/tests/
  concurrency/migrations/*.sql`, included with `include_str!` by the binary. "Version N" in the scenarios =
  `LATEST + 1`, "N+1" = `LATEST + 2`.
- `.sqlfluff` / lint rules apply to these files like any SQL in the repo.

### 3. Harness

- `crates/harvey-core/tests/concurrency.rs` (+ `tests/concurrency/` modules: `spawn.rs`, `verify.rs`,
  `scenarios.rs`), its own test target. Run alone with
  `cargo test -p harvey-core --test concurrency --features test-util`.
- Each test: own `tempfile` dir as data dir (`DataDir` pointing at it, the `HARVEY_DATA_DIR` equivalent passed via
  `--data-dir`), `setup` first, then spawn writers with `std::process::Command`, release them together by creating
  the go file, wait with a per-process timeout (kill + fail on timeout), parse summaries.
- **Reusable verifiers** (`verify.rs`): `assert_commits_present(db, summaries)` (per writer `count(*)` = committed
  and `seq` = `1..=committed`), `assert_change_log_matches(db, summaries)` (exactly one `change_log` row per
  committed row, joined on `entity_id`, with the writer's source), `assert_change_log_monotonic(db)` (`id` strictly
  increasing, no duplicates, `at` non-decreasing per source is **not** asserted: clocks of separate processes),
  `assert_integrity(db)` (`integrity_check` = `ok`, `foreign_key_check` empty), `assert_no_busy(summaries)`.
- Seeds: a base seed from `HARVEY_CONCURRENCY_SEED` or the current time, each writer `base + index`. On any failure
  the panic message includes the base seed and every summary (and the stderr tail of each writer).
- Scale: `HARVEY_CONCURRENCY_SCALE` (float, default `1.0`; e.g. `0.2` for a quick local run) multiplies
  durations and op counts. Default budget: whole target < 60 s on CI, scenario 1 ≈ 10 s.
- **Scenario registry**: one table `SCENARIOS: &[Scenario { name, run: fn(&Env) -> Report }]` in
  `scenarios.rs`, one `#[test]` per entry calling a shared runner. Adding a scenario = one function + one table
  row (+ a binary mode if it needs one).

### 4. Scenarios

1. **three_writers**: app (bursts of `--burst` rows, fast), mcp (steady rate), widget (single-row) for ≈ 10 s,
   overlapping. All five verifiers; no `Busy`, no other error.
2. **long_reader**: `read-hold` for ≈ 3 s while app + mcp write. Reader's two reads equal; writers' commits and
   rate are not blocked (each writer commits during the hold window); verifiers pass.
3. **migration_while_mcp_connected**: setup at N; mcp writer built for N running; `maintain-migrate` to N+1 with a
   hold. Assert: mcp summary has `maintenance_rejections > 0` and `schema_mismatch = 1` (ends after release),
   its rows before maintenance all present; `user_version` = N+1 and the T2 change present in full (no partial
   migration); then an mcp writer built for N+1 commits and passes the verifiers.
4. **maintenance_generation**: mcp + widget writing; `maintain-rewrite` with a hold. Assert: both writers count
   `maintenance_rejections > 0`, `generations_seen` shows the new generation after release, writes after release
   land; nothing lost (commits present after the rewrite); `maintenance.generation` = before + 1, state `idle`.
5. **crash**: app + widget writing; a `crash` writer reaches `in-tx`, gets `SIGKILL`. Assert: others finish with
   no error, the killed writer's in-flight `seq` is absent, verifiers pass (the killed writer's committed rows,
   if any, are excluded from "committed" checks since it printed no summary: assert its rows have contiguous
   `seq` instead).

### 5. Platforms and CI

- Must pass on ubuntu-24.04 and macos-15. The macOS `test-rust` leg only builds `MACOS_ONLY_CRATES`, so a
  dedicated step `cargo test -p harvey-core --test concurrency --features test-util --locked` runs on **both**
  legs (clear logs); the ubuntu llvm-cov run must not run it a second time if that is cheap to avoid (e.g. exclude
  the target there), otherwise accept the double run and say so.
- `flock` differences (BSD vs Linux) are documented if any is observed.

### 6. Docs

`docs/testing-concurrency.md`: how to run (commands, env vars, reading a failure), the writer modes and summary
format, the verifiers, how to add a scenario, and how #65 adds "restore while MCP writes" with the real online
backup (`maintain-rewrite` replaced by the restore engine), and how #111 / #87 swap the stand-in writers for the
real `harvey-mcp` binary and the widget FFI (same summary contract, same verifiers). Linked from `docs/database.md`
and `docs/ci.md`.

## Out of scope

Real restore engine (#65), real `harvey-mcp` / widget FFI in the harness (#111, #87), benchmarks (#118).

## Acceptance

- Scenarios 1–5 pass locally and in `test-rust` on ubuntu and macOS; no `Busy` / "database locked" surfaced.
- Verifiers are reusable helpers; seed and summaries printed on failure; suite < 60 s on CI.
- `docs/testing-concurrency.md` exists; production code and migrations unchanged (unless a real bug is found: then
  it is fixed in its crate with a unit test, and the lead is told).

## Tasks (planned)

| # | Node | Task | Depends on |
|---|------|------|------------|
| 1 | back | Writer binary (all modes), test migration set, harness core (spawn, barrier, timeouts, seeds, scale), verifiers, registry, scenarios 1, 2, 5 | base rebased |
| 2 | back | Scenarios 3, 4 (`maintain-migrate`, `maintain-rewrite` exercised), CI step on both legs, `docs/testing-concurrency.md` | 1 |

No UI/UX/frontend work.
