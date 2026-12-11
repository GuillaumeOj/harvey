# #31 — Connection factory (pragmas, data dir, dev IDs) and `BEGIN IMMEDIATE` retry helper

Issue: GuillaumeOj/harvey#31 (parent epic #5, depends on #17, closed and on `main`).
Blocks: #32 (migration runner), #35 (maintenance lock), then #33/#34/#36/#38/#111/#87.
Spec refs: §6.9.1–3, §6.5, §6.2, §6.8, §1.4, NFR-03, NFR-08, FR-129. ADR-001 (IDs, paths),
ADR-004 on the #27 spike branch (connection mode, path resolution), ADR-005 (`HARVEY_DATA_DIR` /
`HARVEY_LOCAL_DIR` for e2e).

## 1. Goal

One place in `crates/harvey-db` that (a) resolves where the live database lives, with
production / development isolation, (b) opens it the same way for Harvey.app, `harvey-mcp` and
the widget, refusing schema versions it was not built for, and (c) runs every write in a short
`BEGIN IMMEDIATE` transaction with a bounded retry, so a user never sees "database locked".

## 2. Preconditions and decisions made by the lead

- **Base.** The integration branch was cut from a stale local `main` (da1e6a6, no Cargo
  workspace). Commit `baf531a` copies the tree of `origin/main` at 11187ea into it (the sandbox
  blocks a git fast-forward; `.vscode/` could not be copied and is unchanged on `main`). The copy
  disappears when the PR is rebased. Every task assumes the #17 workspace: Rust 1.100, edition
  2024, exact pins, `[workspace.lints]` with `unsafe_code = "deny"`, coverage gate 90 % for
  `harvey-db` (`coverage-thresholds.json`).
- **Group IDs follow `main`, not the issue text.** ADR-001 and spec §6.5 renamed the identifiers:
  production group `<TeamID>.com.harvey`, development `<TeamID>.com.harvey.dev`. The issue's
  `com.fusily.harvey[.dev]` is outdated (#111 also still says `com.fusily`; it must follow this).
- **Reader connections are read-write opened with `PRAGMA query_only = ON`**, not
  `SQLITE_OPEN_READONLY` (ADR-004: a read-only connection on WAL still creates and leaves
  `-wal`/`-shm`, and fails the same way on a non-writable directory).
- **`HARVEY_LOCAL_DIR`.** ADR-005 says #31 wires `HARVEY_DATA_DIR` and `HARVEY_LOCAL_DIR`. This
  feature adds the *resolution* of both in `harvey-db::paths` (pure functions). Reading them at
  app startup is #36 (owns `harvey-app` startup); `local.json` itself is #37.
- **Team ID at build time.** A release-channel build without `HARVEY_TEAM_ID` fails in
  `harvey-db/build.rs`. The CI job that builds the unsigned release (`ci.yml`,
  `scripts/release/build.sh`, release channel) therefore sets an explicit, commented placeholder
  `HARVEY_TEAM_ID: "0000000000"` (unsigned, never distributed). The signed pipeline (#116)
  already needs the real value to fill the entitlements; #116 should also refuse the placeholder
  (follow-up noted in the PR, not done here).
- **Existing spike code is not migrated.** `harvey-ffi`'s spike (`spike.rs`, `spike_cli`) and the
  `harvey-mcp` spike open SQLite themselves. Moving them onto the factory belongs to #87 / #111.
  The factory is the only *production* path from now on.
- No UI work: `front`, `ui`, `ux` are not used.

## 3. Dependencies (root `[workspace.dependencies]`, exact pins already present)

| Crate | Pin (existing) | `harvey-db` use |
| --- | --- | --- |
| `sqlx` | `=0.9.1`, `default-features = false`, `sqlite-bundled`, `runtime-tokio` | add `macros` at crate level; never `migrate`, never `sqlite-unbundled` |
| `tokio` | `=1.54.1`, no default features | `time` (backoff); dev: `rt-multi-thread`, `macros`, `test-util` if useful |
| `thiserror` | `=2.0.21` | `DbError` |
| `libc` | `=0.2.191` | `getpwuid_r`, `getuid` |
| `tempfile` | `=3.27.0` | dev-dependency |

No new third-party crate. Jitter for the backoff comes from an injectable source (default: a
tiny xorshift seeded from the clock), not a `rand` dependency. `Cargo.lock` updated with
`--locked`-compatible changes only.

`unsafe_code`: `harvey-db` keeps the workspace `deny`; the single `getpwuid_r` call sits in one
function with `#[allow(unsafe_code)]`, a `// SAFETY:` comment and a comment pointing to the
#17 rule (the online backup API later, #65, will add the second one).

## 4. Module `paths` — data directory resolution

```rust
pub enum Channel { Release, Dev }            // Channel::current(): build-time
pub struct DataDir { /* dir, container_root */ }
impl DataDir {
    pub fn resolve() -> Result<DataDir, DbError>;                  // env + real home + channel
    pub fn from_path(dir: impl Into<PathBuf>) -> Result<DataDir, DbError>; // widget App Group URL, tests
    pub fn dir(&self) -> &Path;               // …/Harvey  or  $HARVEY_DATA_DIR
    pub fn container_root(&self) -> &Path;    // …/Group Containers/<TeamID>.<group>; = dir() when overridden
    pub fn database(&self) -> PathBuf;        // dir/harvey.sqlite
    pub fn maintenance_lock(&self) -> PathBuf;// dir/maintenance.lock      (#35)
    pub fn app_lock(&self) -> PathBuf;        // dir/harvey-app.lock       (#36 acquires, #111 probes)
    pub fn snapshots_dir(&self) -> PathBuf;   // dir/snapshots/            (backup epic)
    pub fn high_water_mark(&self) -> PathBuf; // dir/high-water-mark.json  (backup epic)
}
pub struct LocalDir { /* dir */ }             // device-local settings (#37)
impl LocalDir { pub fn resolve() -> Result<LocalDir, DbError>; pub fn local_settings(&self) -> PathBuf; }
pub const APP_GROUP_SUFFIX_RELEASE: &str = "com.harvey";
pub const APP_GROUP_SUFFIX_DEV: &str = "com.harvey.dev";
pub const DEV_PLACEHOLDER_TEAM_ID: &str = "0000000000";
```

File names are `pub const`s (`DATABASE_FILE`, `MAINTENANCE_LOCK_FILE`, `APP_LOCK_FILE`,
`SNAPSHOTS_DIR`, `HIGH_WATER_MARK_FILE`, `LOCAL_SETTINGS_FILE = "local.json"`). Nothing here
creates, opens or locks those files: constants and paths only.

Resolution rules (`DataDir::resolve`):

1. `HARVEY_DATA_DIR` set and non-empty → that directory. Must be absolute (else
   `DbError::DataDirInvalid`). Lexically normalised (`.`/`..` removed); no requirement that it
   exists.
2. Otherwise, on macOS → `<real home>/Library/Group Containers/<TeamID>.<suffix>/Harvey`, with
   `suffix` = `com.harvey` (Release) or `com.harvey.dev` (Dev).
3. Otherwise (non-macOS, no override) → `DbError::DataDirInvalid`. Linux is tests/CI only.

`LocalDir::resolve`: `HARVEY_LOCAL_DIR` (same validation) else
`<real home>/Library/Application Support/com.harvey[.dev]/` on macOS, else `DataDirInvalid`.

- **Real home**: `getpwuid_r(getuid())`, never `$HOME` and never the cwd (the sandboxed widget's
  `$HOME` is its extension container; ADR-004). Failure → `DataDirInvalid`.
- **iCloud Drive refused (FR-129)**: a data dir (override or `from_path`) equal to or under
  `<real home>/Library/Mobile Documents` → `DbError::DataDirInICloud`. Compared after lexical
  normalisation **and** after canonicalising the longest existing ancestor (symlinks into iCloud
  Drive are caught). FR-129 is about the live DB only: `LocalDir` is not checked.
- **Channel** (`Channel::current()`, `const`): `Dev` when `debug_assertions` **or** feature
  `dev-ids`; otherwise `Release`.
- **Team ID**: `build.rs` reads `HARVEY_TEAM_ID` (`cargo:rerun-if-env-changed`), checks it is
  exactly 10 ASCII uppercase letters/digits (else build error, whatever the channel), and emits
  `cargo:rustc-env=HARVEY_RESOLVED_TEAM_ID=…`. Missing value: Dev channel → `DEV_PLACEHOLDER_TEAM_ID`
  with a `cargo:warning`; Release channel → build error with a message naming the variable and
  the `dev-ids` feature. The build script decides the channel from `CARGO_CFG_DEBUG_ASSERTIONS`
  and `CARGO_FEATURE_DEV_IDS`, matching `Channel::current()`.
- **Testability**: the whole decision is one pure function, e.g.
  `resolve_with(env: &Env, home: &Path, channel: Channel, team_id: &str, os: Os) -> Result<DataDir, DbError>`,
  table-tested on Linux for every row above. `resolve()` only gathers the real inputs.
- Feature `dev-ids` on `harvey-db`; forwarded as `dev-ids` by `harvey-core` and by each binary
  crate that depends on it (`harvey-app`, `harvey-mcp`, `harvey-ffi`, `harvey-bench`, whichever
  reach `harvey-db`), so a release-mode dev/e2e build selects it from the top crate.

## 5. Module `connect` — connection factory

```rust
pub enum OpenRole {
    App { latest_version: u32 },              // may create dir (0700) + file, may migrate (#32)
    Client { expected_version: u32 },         // MCP, widget: never create, never migrate
}
pub struct DbConfig {
    pub data_dir: DataDir,
    pub role: OpenRole,
    pub busy_timeout: Duration,               // default 5 s
    pub reader_connections: u32,              // default 4
    pub retry: RetryPolicy,                   // see §6
}
pub enum OpenStatus { Ready, NeedsMigration { from: u32 } }
pub struct Db { /* writer: SqlitePool (max 1), reader: SqlitePool (default 4), status, role */ }
impl Db {
    pub async fn open(config: DbConfig) -> Result<Db, DbError>;
    pub fn status(&self) -> OpenStatus;       // Client is always Ready
    pub async fn close(&self);                // #35 reconnect
}
```

Pool accessors stay `pub(crate)` unless #32/#34 need them; the `write`/`read` helpers are the
public way in. One private function builds `SqliteConnectOptions`, with a comment marking it as
the single place for a future SQLCipher `PRAGMA key` (§1.4).

Options on **every** connection of both pools: `journal_mode(Wal)`, `foreign_keys(true)`,
`synchronous(Normal)`, `busy_timeout(config.busy_timeout)`, default statement cache,
`create_if_missing(false)` except the App writer's first connection. Reader pool adds
`pragma("query_only", "ON")`.

Open sequence:

1. **App**: create `data_dir.dir()` with mode `0700` (recursive; existing directory left as is).
   Create the DB file with mode `0600` if absent (`create_new`; `AlreadyExists` is fine) so the
   WAL/SHM files inherit owner-only permissions. **Client**: DB file absent →
   `DbError::NotInitialised`; never create anything.
2. Open the writer pool (`max_connections = 1`), then the reader pool.
3. On the writer: `PRAGMA journal_mode` must read back `wal` (else `DbError::Other`);
   FTS5 probe (`CREATE VIRTUAL TABLE temp.fts_probe USING fts5(x)` then `DROP`), JSON1 probe
   (`SELECT json_valid('{}')` = 1). Failure → `DbError::Other` (static key).
4. Read `PRAGMA user_version`:
   - Client: `0` → `NotInitialised`; `≠ expected` → `SchemaMismatch { found, expected }`.
   - App: `> latest` → `SchemaMismatch` (downgrade refused, nothing written); `< latest` →
     `NeedsMigration { from }`; `==` → `Ready`.
5. Any failure after a pool was opened closes the pools before returning the error.

## 6. Module `tx` — write and read helpers

```rust
pub struct RetryPolicy { pub max_retries: u32, pub backoff: Vec<Duration>, pub jitter: Jitter }
// default: 3 retries, 50 ms → 200 ms → 800 ms, ±50 % jitter (after SQLite's own busy_timeout)
pub async fn write<T, F>(db: &Db, f: F) -> Result<T, DbError>
where F: for<'c> AsyncFnMut(&'c mut SqliteConnection) -> Result<T, DbError>;
pub async fn read<T, F>(db: &Db, f: F) -> Result<T, DbError>
where F: for<'c> AsyncFnMut(&'c mut SqliteConnection) -> Result<T, DbError>;
```

- `write`: on the writer pool, `begin_with("BEGIN IMMEDIATE")` (present in sqlx 0.9.1; keeps
  sqlx's rollback-on-drop, so a cancelled future does not leave a transaction open), run `f`,
  `commit`. Any error → rollback.
- **Busy**: SQLite primary code 5 (`SQLITE_BUSY`, all extended `5 | n<<8`) or 6
  (`SQLITE_LOCKED`, extended) at `BEGIN`, inside `f` or at `COMMIT` → roll back (explicitly
  after a failed `COMMIT`, which leaves the transaction open) and **re-run the whole closure**
  after the next backoff step. After `max_retries` → `DbError::Busy`. Other errors are returned
  at once, never retried.
- If the rollback itself fails, the connection is detached/closed rather than returned to the
  pool in a transaction.
- `read`: on the reader pool, deferred `BEGIN` (consistent snapshot for multi-statement reads),
  then commit. Busy handling: same policy (WAL readers rarely see it).
- Doc comment on both, in bold: `f` is pure database work — no external I/O (EventKit,
  filesystem, network), no user interaction, no channel awaits. It may run more than once.
- A `COMMIT`-time `BUSY` is hard to produce with real SQLite: use a test-only fault-injection
  seam (`#[cfg(test)]` or a `#[doc(hidden)]` hook) to prove the closure is re-run.

## 7. `DbError`

`thiserror`, `#[non_exhaustive]`:

`Busy`, `NotInitialised`, `SchemaMismatch { found: u32, expected: u32 }`, `DataDirInICloud`,
`DataDirInvalid`, `Maintenance` (unused until #35), `Io(std::io::ErrorKind)`,
`Sqlite { code: i32 /* extended code */, constraint: Option<String> }`,
`Other(&'static str)` (a static context key, e.g. `"db.wal_unavailable"`).

- `From<sqlx::Error>`: keep only the SQLite extended code. `constraint` is parsed from the
  message only for `UNIQUE` / `NOT NULL` / `PRIMARY KEY` / `CHECK constraint failed: <list>` and
  kept only if it matches `^[A-Za-z0-9_.]+(, [A-Za-z0-9_.]+)*$` (e.g. `matter.reference`);
  sqlx-sqlite does not fill `DatabaseError::constraint()`. The original `sqlx::Error` is never
  stored (its text can hold file paths).
- `From<std::io::Error>` keeps the `ErrorKind` only.
- `Display` and `Debug` never contain bound values, row contents, SQL text or paths
  (`Debug` derived is fine given the fields above). `DbError::is_busy()` helper.
- Mapping `Busy` → `AppError::Storage` is #34's job; documented on the variant.

## 8. Tests and acceptance

Unit (in modules): path resolution table (env override, relative/empty override, release vs dev
suffix, team placeholder, non-macOS without override, iCloud exact/under/symlinked, `from_path`
checks, `LocalDir`), error mapping and constraint parsing, retry policy maths.

Integration (`crates/harvey-db/tests/`, temp dirs via `DataDir::from_path`, short timings):

- `pragmas.rs`: on **each** connection of both pools (hold N connections at once):
  `journal_mode = wal`, `foreign_keys = 1`, `synchronous = 1`, `busy_timeout = 5000`
  (default config); reader `query_only = 1`, a write through the reader fails.
- `roles.rs`: matrix — Client: missing file, `user_version 0`, `≠ expected`, `= expected`;
  App: fresh (creates dir `0700`, file `0600`, `NeedsMigration { from: 0 }`), `<`, `=`, `>`
  (refused, file untouched). Client never creates the directory or file.
- `write.rs`: uses `BEGIN IMMEDIATE` (a second `Db` on the same file holding
  `BEGIN IMMEDIATE` for less than the budget → the write waits then succeeds; beyond the
  budget → `Busy`; closure retried after an injected `BUSY` at commit; closure error → rollback,
  nothing written; non-busy error not retried).
- `errors.rs`: a `UNIQUE` violation on a row containing a sample personal string (e.g.
  `"Jeanne Dupont"`) and a missing DB under a path containing the user name → `Display` and
  `Debug` contain neither the value nor the path; `constraint` = `t.col`.
- Startup probes pass (FTS5, JSON1, WAL).

Acceptance = the issue's list plus: `cargo build --release --locked` fails without
`HARVEY_TEAM_ID` and passes with it or with `--features harvey-db/dev-ids`;
`cargo test/clippy --workspace --all-targets --all-features --locked` green on Linux and macOS;
`scripts/fmt.sh --check` green; `harvey-db` ≥ 90 % lines; CI release job still green.

## 9. Docs

- `docs/database.md` (new, short): where the DB lives (prod/dev/override), the factory roles,
  the write rule (`write` + `BEGIN IMMEDIATE`, pure closures), error privacy. Linked from
  `docs/architecture.md`.
- `docs/dev-setup.md`: `HARVEY_TEAM_ID` (release builds), `HARVEY_DATA_DIR` /
  `HARVEY_LOCAL_DIR`, `dev-ids`.
- `docs/testing-e2e.md` / ADR-005 wording: `harvey-db` resolves the variables; the app reads them
  from #36 (ADRs are immutable: only `testing-e2e.md` is edited).

## 10. Tasks (all `back`, sequential: same crate)

1. **Paths, build script, `DbError`, deps** — `paths` module, `build.rs`, `dev-ids` feature and
   forwarding, `DbError` + mappings, workspace/crate `Cargo.toml`, CI placeholder in `ci.yml`,
   unit tests, docs (`dev-setup.md`). 
2. **Connection factory and `write`/`read` helpers** (depends on 1, Opus) — `connect`, `tx`,
   integration tests, `docs/database.md`, `testing-e2e.md`, coverage ≥ 90 %.

Each task ends with `/code-review` + `/simplify` by its owner, then the lead merges.

## 11. Out of scope

Migration runner and `LATEST_SCHEMA_VERSION` (#32); schema (#33); maintenance lock and reconnect
(#35); `change_log` in the write helper (#34); app startup wiring and `harvey-app.lock`
acquisition (#36); `local.json` (#37); multi-process tests (#38); moving the spikes onto the
factory (#87, #111); refusing the CI placeholder Team ID in signed builds (#116).
