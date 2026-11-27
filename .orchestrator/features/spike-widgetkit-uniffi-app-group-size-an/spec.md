# Spike #26 — WidgetKit + UniFFI + App Group (size and memory budget)

Issue: GuillaumeOj/harvey#26 (parent #4, depends on #17 which is merged on `main`).
Blocks: #87 (harvey-ffi timer surface), #88 (production widget), #116 (release pipeline).
Time box: ≤ 4 days. Output: thinnest end-to-end slice, kept in its final locations and
marked as spike code, plus **ADR-003** with a go/no-go decision, budgets and evidence.

## 1. Goal

Prove, with numbers, that a sandboxed WidgetKit extension can run an App Intent that calls
Rust through UniFFI (`harvey-ffi`) and writes to a SQLite DB in the App Group container
**while Harvey is not running**, and that the extension stays within a size and memory
budget we can enforce later.

## 2. Preconditions (lead)

- The integration branch is behind `origin/main` (it lacks the #17 Cargo workspace and the
  #24 ADR files). The lead brings `main` in **before any task starts**
  (`rebase_base`). Every task assumes the workspace from #17
  (Rust 1.100.0, edition 2024, exact pins, `[profile.release] lto="thin"`,
  `codegen-units=1`, `strip="symbols"`) and `docs/adr/000-template.md`.
- App Group ID for development: `$(TeamID).com.fusily.harvey.dev` (spec §6.5). If the
  ADR-001 entitlement draft on `main` says something else (an early draft used
  `com.harvey.dev`), the spike follows the spec and ADR-003 records the mismatch as a
  follow-up for #116. It does not edit ADR-001, which is immutable.
- No real Team ID in the repo. It is read from a git-ignored `widget/Local.xcconfig`
  (`DEVELOPMENT_TEAM = …`) and from the `HARVEY_TEAM_ID` environment variable for
  scripts and the CLI. A `widget/Local.xcconfig.example` is committed.

## 3. Deliverables and ownership

| Area | Path | Owner |
|---|---|---|
| Rust FFI spike | `crates/harvey-ffi/` (`src/spike.rs`, Cargo features, tests, examples) | back |
| Workspace pins | root `Cargo.toml` (`uniffi`, `sqlx`, `tokio`, … exact `=x.y.z`), `Cargo.lock` | back |
| Bindings build script | `scripts/build-ffi.sh` → `widget/Generated/` | back |
| Size matrix script | `scripts/spike/ffi-size-matrix.sh` | back |
| Memory harness | `crates/harvey-ffi/examples/spike_mem.rs` | back |
| CLI stand-in for `harvey-mcp` | `crates/harvey-ffi/examples/spike_cli.rs` | back |
| Xcode project | `widget/project.yml` (XcodeGen), `widget/HarveySpikeHost/`, `widget/HarveyWidget/`, entitlements | front |
| Widget build / install / measure scripts | `scripts/spike/widget-build.sh`, `scripts/spike/widget-measure.sh` | front |
| Measurement results | `docs/adr/evidence/003-widget/*.txt` (raw outputs, no personal data) | user runs, lead commits |
| ADR-003 | `docs/adr/003-widget-uniffi-app-group.md`, index row in `docs/adr/README.md` | back (last task) |

`ui` and `ux` are not used: the spike's widget is a throwaway layout (one number, one
button, one ticking timer). The production widget design belongs to #88.

The FFI surface shared by back and front is fixed in [`api-contract.md`](api-contract.md).

## 4. Rust side (`harvey-ffi`)

- **UniFFI**: exact pin (latest stable at implementation time), proc-macro mode
  (`uniffi::setup_scaffolding!()`, `#[uniffi::export]`), no UDL. The `uniffi-bindgen` binary
  comes from the **same pinned version**: an in-workspace bin target
  (`crates/harvey-ffi/src/bin/uniffi-bindgen.rs` behind a `bindgen` feature, or the
  documented `uniffi` `cli` feature), so it is versioned by `Cargo.lock` and no global
  install is needed.
- **Spike API** (see contract): `spike_open(db_dir)`, `spike_counter_get()`,
  `spike_counter_increment()`, `spike_schema_check(expected)`, `spike_runtime_info()`.
  Throwaway table `spike_counter(id INTEGER PRIMARY KEY CHECK (id = 1), value INTEGER NOT NULL)`
  in `<db_dir>/spike.sqlite`. **Never** a production table or `harvey.sqlite`.
- **DB access**: the spec's data layer is `sqlx` (SQLite, bundled). The connection factory
  (#31) does not exist yet, so the spike opens a connection with the same pragmas: WAL,
  `foreign_keys=ON`, `synchronous=NORMAL`, `busy_timeout=5000`. Runtime queries only (no
  `query!` macros, so no `DATABASE_URL`). Writes use `BEGIN IMMEDIATE`. The transaction
  is opened and committed inside one `block_on`, so it never spans an await on external
  I/O or a return to Swift.
- **Runtime model, two variants measured**:
  - **A (default, spec-aligned)**: `sqlx` + `tokio` `current_thread` runtime built lazily
    once per process in a `OnceLock`. Every FFI call is synchronous: `RUNTIME.block_on(...)`.
  - **B (comparison)**: no async at all, synchronous `rusqlite` behind a Cargo feature
    `spike-sync`. It exists only to measure size and memory. If it cannot share
    `libsqlite3-sys` with `sqlx` in one workspace (the `links = "sqlite3"` conflict), it may
    live in a standalone crate under `crates/harvey-ffi/spike-sync/` that is **excluded**
    from the workspace, with its own lockfile and exact pins. Back records which approach
    was used. `cargo clippy --workspace --all-features` must still pass on Linux.
  - ADR-003 must spell out the cost of B: it would split the data layer away from
    `harvey-core`'s sqlx repositories (issue note).
- **Schema guard**: `spike_schema_check(expected)` reads `PRAGMA user_version` and returns
  `FfiError::SchemaMismatch` when it differs. This shows how #87 will surface
  "Ouvrez Harvey pour mettre à jour". `spike_open` on a directory that does not exist
  returns `NotInitialized` ("Ouvrez Harvey une première fois"). The spike never migrates:
  it creates only its own throwaway table.
- **Panics**: UniFFI turns a Rust panic into a Swift error, which only works with
  `panic = "unwind"`. The size matrix also measures `panic = "abort"`, and ADR-003 states
  the trade-off: with abort, a panic kills the widget process.
- **Size matrix** (`scripts/spike/ffi-size-matrix.sh`): uses custom profiles in the root
  `Cargo.toml` (`[profile.ffi-*]` inheriting `release`; the default `release` profile is
  not changed). It builds `--target aarch64-apple-darwin --locked` for each combination of
  `lto` ∈ {off, thin, fat}, `opt-level` ∈ {3, s, z}, `panic` ∈ {unwind, abort}, with variant A
  and variant B where possible. It prints a table with the `libharvey_ffi.a` size and the
  size of a minimal stripped executable that links it (a proxy for the extension's
  contribution). The exact `.appex` size comes from front's build (§5).
- **Memory harness** (`examples/spike_mem.rs`): reads its own `phys_footprint` (through
  `proc_pid_rusage` / `task_info`; macOS only, behind `cfg(target_os = "macos")`) at
  these points: start, after `spike_open` (runtime and pool created), after 1 and 100
  increments, and after a get. It runs for A and B. This works inside the agent sandbox
  because the process measures itself.
- **CLI stand-in** (`examples/spike_cli.rs`): a non-sandboxed process, like `harvey-mcp`.
  It resolves `~/Library/Group Containers/$HARVEY_TEAM_ID.com.fusily.harvey.dev/` from
  `$HOME`, prints the path, then prints or increments the counter in `spike.sqlite`.
  It is used to prove that the app, the CLI and the widget see the same file.
- **Tests** (run on Linux and macOS): `spike_open` / `get` / `increment` against a temp dir;
  idempotent open; increment persists across reopen; `NotInitialized` on a missing dir;
  `SchemaMismatch` on a wrong `user_version`; two connections incrementing concurrently
  (busy timeout + `BEGIN IMMEDIATE`) give the right total.
- **Coverage**: the spike module is marked `// SPIKE(#26): replaced by #87` and excluded
  from the future coverage gate with a comment. No gate exists yet (#21).
- Existing gates stay green: `cargo build/test --workspace --locked` with and without
  `--features fake-platform`; `cargo clippy --workspace --all-targets --all-features --locked
  -- -D warnings`; `scripts/fmt.sh --check`.
- `scripts/build-ffi.sh`: `cargo build -p harvey-ffi --release --locked --target
  aarch64-apple-darwin`, then the pinned bindgen `generate --library … --language swift`
  → `widget/Generated/` (`harvey_ffi.swift`, `harvey_ffiFFI.h`, `harvey_ffiFFI.modulemap`).
  The generated files are git-ignored and rebuilt by the Xcode pre-build step.

## 5. Swift side (`widget/`)

- **Project tooling**: XcodeGen with a committed `widget/project.yml`. The version is
  pinned in `widget/.xcodegen-version` (2.49.0 is installed on the dev Mac) and checked by
  the build script. The generated `.xcodeproj` is git-ignored. Front evaluates this
  against a hand-maintained `.xcodeproj` (diff noise, review, CI reproducibility) and
  records the result for ADR-003. Tuist is not installed and not considered unless
  XcodeGen fails.
- **Targets** (deployment target macOS 14.0, arm64):
  - `HarveySpikeHost`: a minimal SwiftUI host app. It is **not sandboxed** (it stands in
    for Harvey.app, which is not sandboxed under ADR-001) and has the App Group
    entitlement. It shows the resolved App Group path and the counter (through the FFI),
    with an Increment button and a "Reload widget" button (`WidgetCenter.reloadAllTimelines`).
    It embeds the extension in `Contents/PlugIns/`.
  - `HarveyWidgetExtension`: a WidgetKit extension, sandboxed, App Group only (spike copy of
    `widget.dev.entitlements`). The widget kind is `HarveySpikeWidget`, systemSmall.
    `SpikeIncrementIntent: AppIntent` is bound to `Button(intent:)`. A `TimelineProvider`
    reads the counter. `Text(timerInterval:)` counts from a fixed start, to check live
    ticking without timeline reloads. Error states (`NotInitialized`, `SchemaMismatch`)
    render as French placeholder text.
- **Container path**: Swift resolves it with
  `FileManager.default.containerURL(forSecurityApplicationGroupIdentifier:)` and passes
  `…/Harvey-spike/` to `spike_open`. It never uses `$HOME`, which inside the sandbox points
  to the extension's own container. Both the host and the extension log the resolved path.
- **Instrumentation**: `Logger(subsystem: "com.fusily.harvey.dev.spike")` plus `OSSignposter`
  intervals for the intent (`perform` start → FFI return → `WidgetCenter.reloadTimelines`)
  and for `getTimeline` (enter → FFI return → completion). Also log `spike_runtime_info()`
  and the process `phys_footprint` at each point.
- **Scripts**:
  - `scripts/spike/widget-build.sh [--unsigned | --signed]`: runs `scripts/build-ffi.sh`,
    then `xcodegen generate`, then `xcodebuild -configuration Release`. `--unsigned`
    (`CODE_SIGNING_ALLOWED=NO`) runs in the agent sandbox and reports `.appex` size
    (`du -sk`, plus `size`/`stat` of the extension binary). `--signed` uses
    `widget/Local.xcconfig` and an Apple Development identity, and installs the host into
    `/Applications/HarveySpikeHost.app`.
  - `scripts/spike/widget-measure.sh`: a runbook script **the user runs outside the
    sandbox**. It finds the extension pid, samples `footprint` / `vmmap --summary` during
    timeline generation and intent execution, extracts the signpost and log timings
    (`log show --predicate 'subsystem == "com.fusily.harvey.dev.spike"'`), and checks the
    path with the CLI stand-in. It writes the raw output to `docs/adr/evidence/003-widget/`,
    redacting the home directory and Team ID.
  - Agents verify the unsigned build. Signing, installing, adding the widget to the
    desktop and measuring need the user's machine and certificate (§7).

## 6. Measurements to record in ADR-003

1. `.appex` size on disk, and the static lib's contribution, for the profile matrix (A vs B).
2. Peak `phys_footprint` of the extension during timeline generation and intent execution,
   compared with the WidgetKit extension memory limit observed on the test macOS
   version(s): the jetsam limit from `log show` / crash reports, or Apple's documented value.
3. Intent latency: tap → `perform` start → DB write committed → timeline reloaded (from
   signposts), median and max over ≥ 20 taps, cold and warm process.
4. Rust-only memory delta from the harness: runtime A vs B.
5. Signing matrix: ad-hoc vs Apple Development. Does the sandboxed extension get App Group
   access? Is a provisioning profile needed for the team-prefixed group on macOS (the
   ADR-001 assumption)? Does macOS 15+ show the "access data from other apps" prompt?
6. Widget availability: is the widget offered in the gallery before and after the host app
   has been launched once from `/Applications`, and from another location (FR-81)? With a
   repeatable test procedure (`pluginkit -m -v -p com.apple.widgetkit-extension`,
   `chronod` reset steps).
7. Same-path proof: the host app, the CLI stand-in and the widget all report the same
   `~/Library/Group Containers/<TeamID>.com.fusily.harvey.dev/` and see the same counter
   value.

Budgets in ADR-003: `max .appex size` and `max peak memory`, each = measured × 1.5,
rounded up, with the platform limit stated next to it. #87, #88 and #116 enforce them.

## 7. Test machines — decision needed from the user

The dev Mac runs **macOS 27.0.1** (Xcode 27.2). The issue asks for macOS 14 and 26, and
neither is available to the agents. Default if the user does not say otherwise: measure on
macOS 27 (this Mac), plus macOS 14 in a VM only if the user provides one. ADR-003 states
exactly which versions were measured, and lists the missing ones as an open question for
#88's `test-widget` CI job (GitHub macOS runners).

## 8. ADR-003 content (final task)

It follows `docs/adr/000-template.md`. Status: Accepted (or Rejected for a no-go).
- **Decision**: go/no-go; runtime model (A or B); UniFFI version and proc-macro mode; how
  bindings are generated; project tooling (XcodeGen or `.xcodeproj`); build commands for
  the release pipeline (#116); signing requirements for development and release; App
  Group ID.
- **Budgets**: max `.appex` size, max peak memory, latency target, platform limit.
- **Evidence**: tables from §6 with macOS versions and hardware (model class only, no
  serials or names), and links to the spike code and `docs/adr/evidence/003-widget/`.
- **Consequences**: for #87 (FFI surface, runtime, error mapping, panic strategy), #88
  (project, intents, timeline, XCTest, CI runner versions), #116 (embedding, signing
  order, entitlement files, group ID mismatch if any).
- Index row in `docs/adr/README.md`, moved out of the reserved-numbers table. If the
  spike contradicts the spec, the same PR proposes the spec change (§6.7).

## 9. Acceptance (from the issue)

- [ ] A widget button runs an App Intent that calls Rust through UniFFI and writes to
      `spike.sqlite` in the App Group container with the host app **not running**, and
      the widget timeline shows the new value.
- [ ] The host app and the CLI stand-in read the same file at the same path.
- [ ] `.appex` size, peak memory and intent latency are measured and recorded, with the
      macOS versions stated.
- [ ] ADR-003 has the decision, budgets, build commands and signing requirements.
- [ ] `cargo build/clippy/test --workspace --locked` pass on macOS. Linux is checked by
      keeping `harvey-ffi` free of macOS-only dependencies (macOS-only code under
      `cfg(target_os = "macos")`). The real Linux run happens in CI once #21 lands; if
      Docker is available locally, back also runs it in a `rust:1.100` container.

## 10. Plan

1. **back — harvey-ffi spike** (plan_first): §4 complete, including the size matrix and
   memory harness results (as text output in the task report).
2. **front — widget Xcode project** (depends on 1): §5. The unsigned build works in the
   sandbox, and the scripts are ready for the user. Front may ask ui for a light review of
   the widget layout (optional).
3. **user — signed run and measurements**: the lead asks the user to run
   `scripts/spike/widget-build.sh --signed` and `scripts/spike/widget-measure.sh`, plus the
   availability test. The lead commits the evidence files.
4. **back — ADR-003** (depends on 2 and on the evidence files): §8.

Risks: crates.io network access from the sandbox (agents ask for it); `xcodebuild` and
`swift` need a writable `DARWIN_USER_TEMP_DIR` in the sandbox (front asks for sandbox
access if `TMPDIR` overrides don't work); WidgetKit memory limits are undocumented and
vary by OS version, so the ADR records the observed limit.
