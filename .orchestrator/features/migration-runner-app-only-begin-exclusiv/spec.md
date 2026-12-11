# Spec — Migration runner: app-only, BEGIN EXCLUSIVE, pre-migration snapshot hook, downgrade refused (#32)

Issue: GuillaumeOj/harvey#32 (parent epic #5). Depends on #31 (closed): `Db`, `DbConfig`, `OpenRole`, `OpenStatus`,
`DbError`, `DataDir`, `tx::write` in `crates/harvey-db`.
Spec refs: §6.9.1, §6.9.3, NFR-03, FR-135, §11, §12.2, FR-170.

Backend only: no screen, no design. Nodes `front`, `ui`, `ux` get no task. `back` owns everything below.

## 0. Base branch

The integration branch was cut from an old `main` that has no Rust workspace. Before any task starts, the lead brings in
`origin/main`, which must contain #31 (`crates/harvey-db/src/{connect,error,paths,tx}.rs`). Every path below is relative
to that tree.

## 1. Migration files and embedding

- Directory `crates/harvey-db/migrations/`. Files are named `NNNN_snake_case.sql`: 4 digits, starting at `0001`,
  contiguous, no gaps, description `[a-z0-9_]+`. One file is one schema version. FTS5 virtual tables and triggers go in
  their own files whose description ends in `_fts5` / `_triggers` (the `.sqlfluffignore` convention from #20).
- No migration ships here: the schema starts in #33. The directory holds only `CHECKSUMS` (see §4) and a `.gitkeep` if
  needed. Tests use fixture sets.
- `crates/harvey-db/build.rs` (already exists for the Team ID) also scans `migrations/`. It writes `$OUT_DIR/migrations.rs`
  with:
  - `pub static MIGRATIONS: &[Migration] = &[Migration { version: 1, name: "…", sql: include_str!("…") }, …];`
  - `pub const LATEST_SCHEMA_VERSION: u32 = <last version, 0 when empty>;`
  It fails the build with a clear message on a bad name, a duplicate, a gap or a number not starting at 1. It emits
  `cargo:rerun-if-changed=migrations`. Generated, never hand-edited.
- `LATEST_SCHEMA_VERSION` and `Migration` are public **without** any feature: `harvey-mcp` and the widget build
  `OpenRole::Client { expected_version: LATEST_SCHEMA_VERSION }` against them.
- Content rules (checked at runtime by `validate(&[Migration])`, called by the runner before any hook, and by a unit
  test over the embedded set): a statement may not start with `BEGIN TRANSACTION|DEFERRED|IMMEDIATE|EXCLUSIVE`,
  `COMMIT`, `END TRANSACTION`, `ROLLBACK`, `SAVEPOINT`, `RELEASE`, `PRAGMA user_version`, `PRAGMA foreign_keys`,
  `VACUUM`, `ATTACH`, `DETACH`. A bare `BEGIN … END` inside `CREATE TRIGGER` stays allowed. A violation is
  `DbError::Other("db.migration_invalid")`, before anything is touched. Migrations are deterministic: rows
  they insert never use `random()`, `datetime('now')` or `CURRENT_TIMESTAMP`, and seed ids are fixed literals
  (documented rule, not machine-checked; column `DEFAULT`s are unaffected).

## 2. Who may migrate

- Cargo feature `migrate` on `harvey-db`. The `migrate` module (runner, hooks trait, no-op hooks, test helpers) exists
  only with it.
- Dependency direction stays as in `docs/architecture.md` (`harvey-app → harvey-core → harvey-db`): `harvey-core`
  gets `migrate = ["harvey-db/migrate"]` and re-exports `harvey_db::migrate` under `#[cfg(feature = "migrate")]`;
  `harvey-app` enables `harvey-core/migrate` in its normal dependencies. `harvey-mcp`, `harvey-ffi`, `harvey-bench`
  never enable it.
- Proof (acceptance): a test (`crates/harvey-db/tests/migrate_gate.rs` running `cargo tree -e features`, or an equivalent
  CI step) asserts `harvey-db/migrate` is **absent** from the feature graph of `-p harvey-mcp` and `-p harvey-ffi` and
  **present** for `-p harvey-app`. (Workspace-wide builds unify features, so a `compile_fail` doctest cannot prove
  this; the per-package graph can.)
- Runtime guard as well: `run` on a `Db` opened with `OpenRole::Client` returns
  `DbError::Other("db.migrate_client_role")` and touches nothing.
- `harvey-db`'s own tests must run the migration tests under plain `cargo test -p harvey-db` (for example a
  self dev-dependency with `features = ["migrate"]`), so coverage counts them.

## 3. The runner

```rust
pub trait MigrationHooks: Send + Sync {
    fn acquire_maintenance(&self) -> HookFuture<'_>;                                       // #35 implements
    fn pre_migration_snapshot(&self, db: &Db, from: u32, to: u32) -> HookFuture<'_>;      // #64 implements
    fn release_maintenance(&self) -> HookFuture<'_>;                                       // #35 implements
}
pub type HookFuture<'a> = Pin<Box<dyn Future<Output = Result<(), DbError>> + Send + 'a>>;

pub async fn run(db: &Db, hooks: &dyn MigrationHooks) -> Result<MigrationOutcome, DbError>;
#[doc(hidden)] pub async fn run_with(db: &Db, hooks: &dyn MigrationHooks, migrations: &[Migration<'_>])
    -> Result<MigrationOutcome, DbError>;

pub enum MigrationOutcome { UpToDate { version: u32 }, Migrated { from: u32, to: u32, applied: Vec<u32> } }
pub struct NoopHooks;   // used until #35 / #64 land, and by `harvey-db-dev`
```

Deviations from the issue text, on purpose:
- Hooks are async (boxed futures, so `&dyn` still works): the snapshot of #64 will copy the database through SQLite,
  which in this codebase is async sqlx.
- `pre_migration_snapshot` also gets `to` and `&Db`: #64 names the file `pre-migration-v<from>-to-v<to>-…`.
- `MigrationOutcome` is an enum so "up to date" is not a `Migrated` with an empty list.

Steps of `run_with` (`run` = `run_with(MIGRATIONS)`, latest = last version of the list):

1. Role must be `App`, list must pass `validate`. Read `PRAGMA user_version` → `from`.
   `from > latest` → `DbError::SchemaMismatch { found: from, expected: latest }`, **no hook called, nothing written**
   (downgrade refused). `from == latest` → `Ok(UpToDate)`, no hook called.
2. `hooks.acquire_maintenance()`. Error → returned as is; nothing else runs (release is not called: nothing was acquired).
3. If `from > 0`: `hooks.pre_migration_snapshot(db, from, latest)`. Error → `DbError::SnapshotFailed`; the schema is
   not touched. Skipped when `from == 0`.
4. On the writer pool's single connection (acquiring it also stops in-process writes for the duration):
   `PRAGMA foreign_keys = OFF` → `BEGIN EXCLUSIVE` → re-read `user_version`; if it is no longer `from`, roll back with
   `DbError::Other("db.migration_raced")` → for each pending migration in order: run its SQL
   (multi-statement, `sqlx::raw_sql`), then `PRAGMA foreign_key_check`; a SQL error or any FK row →
   `DbError::MigrationFailed { version }` of that migration → `PRAGMA user_version = latest` **inside** the transaction
   → `COMMIT` → `PRAGMA foreign_keys = ON`.
5. Any error in 4 → `ROLLBACK`; `user_version` and schema unchanged. `foreign_keys` is set back to `ON` on every
   path; if that fails, the connection is detached/closed so the pool never hands out a connection with FKs off.
   A busy `BEGIN EXCLUSIVE` (after the 5 s busy timeout) surfaces as `DbError::Busy`; no retry loop here.
6. If step 2 succeeded, `hooks.release_maintenance()` always runs (success and every error of 3–5). If the migration
   failed, its error is returned and a release error is only logged. If the migration succeeded and release fails,
   the release error is returned (the database is migrated; the next start sees `UpToDate`).
7. On success `db.status()` reports `Ready` afterwards (status becomes interior-mutable); returns `Migrated`.
   Logs: versions and error keys only (`from`, `to`, applied versions). No SQL text, path or row.

New `DbError` variants (same privacy rules as #31, `Display` has no free text):
`MigrationFailed { version: u32 }` → "migration failed at version N"; `SnapshotFailed` → "pre-migration snapshot failed".

### User-facing key

`harvey-app`'s `AppError` gets a `MigrationFailed` variant, key `error.migration_failed`, and `ui/src/lib/errors.ts`
gets the French text (bindings regenerated by the existing export test):
« La mise à jour de la base de données a échoué. Vos données n’ont pas été modifiées. Harvey ne peut pas démarrer. »
`DbError::MigrationFailed`, `SnapshotFailed` and `migration_raced` map to it; downgrade keeps the existing
`AppError::SchemaMismatch`. Showing it at start-up is #36 (out of scope); the mapping code from `DbError` lives where
#34 will put it — here only the variant, key and text exist, with a unit test on the key.

## 4. Immutability guard

- `crates/harvey-db/migrations/CHECKSUMS`: one line per migration, `sha256sum` format (`<64 hex>  NNNN_name.sql`),
  in version order, a `#` comment header saying "append only; never edit a released migration, add a new one".
- Test (`tests/checksums.rs`): every listed file exists and hashes to its line; every migration file is listed; lines
  are in order. Editing a migration therefore fails CI unless `CHECKSUMS` is also edited, which shows in review.
- `scripts/migration-checksums.sh` appends lines for unlisted files; it never rewrites an existing line.
- `sha2` (already pinned in the workspace) as a dev-dependency of `harvey-db`.

## 5. sqlx offline data

- Binary `harvey-db-dev` in `harvey-db` (`required-features = ["migrate"]`, not shipped):
  `cargo run -p harvey-db --features migrate --bin harvey-db-dev -- create <dir>` creates `<dir>/harvey.sqlite` with
  `Db::open(App)` + `run(NoopHooks)` and prints the version.
- `scripts/sqlx-prepare.sh`: recreates `target/sqlx-dev/`, runs the binary, then
  `DATABASE_URL=sqlite:target/sqlx-dev/harvey.sqlite cargo sqlx prepare --workspace` (`--check` with `--check`).
  It checks that the installed `sqlx-cli` is the pinned version (`0.9.1`, same as `sqlx`) and fails with the install
  command otherwise. The pin lives in one place, documented in `docs/dev-setup.md`.
- `.sqlx/` committed. Builds use `SQLX_OFFLINE=true` (`.cargo/config.toml` `[env]`, not forced, so the prepare step can
  override it).
- No `query!` exists yet. `back` must verify what `cargo sqlx prepare --check` does with zero queries and make the
  script and CI pass honestly (no faked output); report it.

## 6. CI and docs

- `.github/workflows/ci.yml` `lint-rust`: after `cargo-deny`, install the pinned `sqlx-cli` (SHA-pinned action or
  `cargo install --locked`), run `scripts/sqlx-prepare.sh --check` (the comment left there by #31 marks the spot).
- `docs/schema.md` (new): naming, one file = one version, `_fts5` / `_triggers` files, determinism, CHECKSUMS workflow,
  and the rule in bold: **never edit a released migration; add a new one**. #33 adds tables to it.
- `docs/database.md`: a "Migrations" section (runner steps, hooks, errors, feature gate, "from each released schema"
  helper). `docs/dev-setup.md`: the migration naming example becomes `0005_notes_fts5.sql`; sqlx-cli install and
  `scripts/sqlx-prepare.sh`. `docs/ci.md`: the new lint-rust step.

## 7. Tests

Integration tests in `crates/harvey-db/tests/` with `HARVEY_DATA_DIR`-style temp dirs and fixture sets under
`tests/fixtures/migrations/<set>/` loaded at runtime into `run_with`:

- from empty (`from = 0`, snapshot skipped), from an intermediate version, already up to date (no hook called);
- newer DB (`user_version > latest`) → `SchemaMismatch`, no hook called, file unchanged;
- syntax error in migration k → `MigrationFailed { version: k }`, `user_version` and `sqlite_master` unchanged,
  earlier migrations of the same run rolled back too;
- FK violation caught by `foreign_key_check` → `MigrationFailed`, rolled back; FKs are `ON` again on the writer afterwards;
- a table rebuild that needs `foreign_keys = OFF` succeeds;
- recording hooks: order acquire → snapshot → (migrate) → release; snapshot failure → `SnapshotFailed`, schema
  untouched, release called; acquire failure → nothing else called; release called on migration error;
- `user_version` is set inside the transaction (assert from a second connection that it never shows `latest` while
  the schema is old — e.g. a hook-free observer after a failed run, plus the success case);
- client role refused; invalid migration content refused before any hook;
- feature gate test (§2), checksum test (§4), build-script naming rules (unit-tested as a pure function shared with
  `build.rs` via `include!` or a small module);
- **"from each released schema" helper** (§11): `migrate::testing::migrated_to(dir, k, migrations)` applies migrations
  `1..=k` and returns a `Db`; the test inserts fixture rows, runs the runner to latest and asserts the rows survive.
  Exercised here on a fixture set; every schema issue reuses it.

`harvey-db` line coverage ≥ 90 % (existing gate). CI: `test-rust` (ubuntu + macos), `lint-rust` (sqlx check),
`lint-docs` (sqlfluff on fixture-free `migrations/`).

## 8. Out of scope

Maintenance lock (#35), encrypted snapshot (#64 / #62), schema (#33), calling the runner at app start-up and the
start-up error screen (#36), `DbError → CoreError → AppError` mapping layer (#34).

## 9. Tasks (planned)

| # | Node | Model | Task | Depends on |
| --- | --- | --- | --- | --- |
| T1 | back | opus | Runner core: build-time embedding + `LATEST_SCHEMA_VERSION`, `validate`, `migrate` module (hooks, `NoopHooks`, `run`/`run_with`, outcome), new `DbError` variants, interior status, feature gate through core/app + gate test, CHECKSUMS + test + append script, `AppError::MigrationFailed` + French text, testing helper, all §7 tests, `docs/schema.md` + `docs/database.md` | — |
| T2 | back | sonnet | sqlx tooling: `harvey-db-dev` binary, `scripts/sqlx-prepare.sh`, `.sqlx/`, `SQLX_OFFLINE`, CI `lint-rust` step, `docs/dev-setup.md` + `docs/ci.md` | T1 |

Done when: both merged, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `cargo test --workspace
--features fake-platform`, `scripts/sqlx-prepare.sh --check`, `scripts/sqlfluff.sh lint` and the coverage gate pass on
the integration branch.
