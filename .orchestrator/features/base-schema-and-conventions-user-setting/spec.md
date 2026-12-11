# Spec: base schema and conventions (#33)

Issue: [#33](https://github.com/GuillaumeOj/harvey/issues/33), epic #5. Builds on #31 (connection factory, `DbError`,
`tx::write`) and #32 (migration runner, `build.rs`-embedded migrations, `CHECKSUMS`, `migrate::testing::migrated_to`,
`harvey-db-dev`, `scripts/sqlx-prepare.sh`). Unblocks #34 (harvey-core skeleton) and #35 (maintenance lock).

Spec refs: §1.4, §6.4, §6.9.4, §7.1, §7.2 (`user`, `settings`, `change_log`, maintenance), NFR-05, NFR-09, §11.

Backend only: no UI, no Tauri command, no frontend task. Everything lives in `crates/harvey-db` plus `docs/`.
`harvey-core` is **not** touched (its re-exports are #34's job).

## 1. Dependencies (exact pins, `[workspace.dependencies]`)

| Crate | Pin | Features | Notes |
| --- | --- | --- | --- |
| `uuid` | `=1.29.3` (already in `Cargo.lock`) | `std`, `v7` | no `serde` feature: our own impls |
| `jiff` | `=1.0.3` (already in `Cargo.lock`) | defaults (`std`, `tz-system`, `tzdb-zoneinfo`, `tzdb-bundle-platform`, …) | reads the macOS / Linux tz database; no `serde` feature |
| `proptest` | latest, exact pin | defaults | dev-dependency of `harvey-db` only |

`harvey-db` also gains `serde` and `specta` (workspace pins, already there) as normal dependencies. `cargo deny --locked
check` and `scripts/deps-exact.ts` must stay green.

## 2. `harvey_db::id`

- `Id`: newtype over `uuid::Uuid`, `Copy + Eq + Ord + Hash`.
  - `Id::new()` → `Uuid::now_v7()` (system time, not the `Clock`: ids only need uniqueness and rough time order;
    `uuid` keeps them monotonic within a process).
  - **One canonical text form**, used everywhere (DB, serde, `Display`, `FromStr`): lowercase hyphenated, 36 chars.
  - **Strict parsing** (`FromStr`, SQLite decode, serde deserialize): exactly 36 chars, lowercase hex, hyphens at 8/13/18/23,
    version 7, RFC 4122 variant. Uppercase, braces, URN, simple (no hyphens), nil, max and non-v7 UUIDs are rejected
    with `IdError` (no input text in the error: it may come from a URL). #48's `harvey://` parser relies on this.
  - `sqlx::Type<Sqlite>` / `Encode` / `Decode` as `TEXT`; `serde` as string; `specta::Type` as `string`.
  - `const fn from_u128_unchecked(u128) -> Id` for compile-time literals (debug-assert v7 in a test, not at runtime).
- `EntityId<T: Entity>`: phantom-typed wrapper over `Id` so a `UserId` cannot be passed where a `MatterId` is expected.
  - `trait Entity { const NAME: &'static str; }` (`NAME` = table name, e.g. `"user"`).
  - Manual `Clone/Copy/Eq/Ord/Hash/Debug` (no bounds on `T`); `Debug` prints the entity name and the id only,
    e.g. `user:0190a5c0-…`.
  - Same text form, sqlx, serde and specta (`string`) behaviour as `Id`; `From<EntityId<T>> for Id`,
    `EntityId::<T>::new()`, `EntityId::from_id(Id)`, `const fn from_u128_unchecked`.
  - Marker types live in `harvey_db::id` (later features add theirs): this issue adds `User` and `pub type UserId = EntityId<User>`.
- `pub const SEEDED_USER_ID: UserId` = `0190a5c0-0000-7000-8000-000000000001` (a valid v7, RFC variant). Every
  `created_by` / `updated_by` written by v1 code is this id (§1.4).

## 3. `harvey_db::time`

### Value types

- `UtcInstant`: newtype over `jiff::Timestamp`, **always truncated to the millisecond** and limited to years
  0001–9999 (fixed width).
  - Text form `YYYY-MM-DDTHH:MM:SS.sssZ` (24 chars), so lexicographic order = chronological order.
  - `UtcInstant::from_timestamp(ts) -> Result<_, TimeError>` truncates toward the past (never rounds up) and refuses
    out-of-range years. `as_timestamp()`, `Display`, `FromStr` (strict: exact 24-char shape, `Z` only, no offset,
    no other precision, valid calendar date and time).
  - sqlx `TEXT`, serde string, specta `string`. `Ord`, `checked_add(SignedDuration)`.
- `LocalDate`: newtype over `jiff::civil::Date`, years 0001–9999, text `YYYY-MM-DD` (strict parse), sqlx `TEXT`,
  serde string, specta `string`, `Ord`.
- `local_date_of(instant: UtcInstant, tz: &TimeZone) -> LocalDate`: the calendar date of that instant in `tz`
  (a time entry belongs to the local date of its start).
- One implementation only: every crate formats and parses `*_at` / `*_date` through these types. No hand-written
  `format!`/`strftime` elsewhere.

### `Clock`

```rust
pub trait Clock: Send + Sync + std::fmt::Debug {
    fn now(&self) -> UtcInstant;          // already ms-truncated: what is stored is what is compared
    fn time_zone(&self) -> TimeZone;
    fn today(&self) -> LocalDate { local_date_of(self.now(), &self.time_zone()) }   // provided
}
```

Object-safe (`Arc<dyn Clock>`, `&dyn Clock`). **Deviation from the issue text, on purpose**: `now()` returns
`UtcInstant` (not a bare `jiff::Timestamp`) and `today()` returns `LocalDate` (not `civil::Date`), so values from the
clock are storable as is and an in-memory comparison equals the stored-text comparison (#34's `touch()` relies on it).
`as_timestamp()` / `LocalDate::as_date()` give the jiff values when arithmetic is needed.

- `SystemClock`: `now()` = `Timestamp::now()` truncated; `time_zone()` = `TimeZone::system()` on each call (jiff caches
  it and re-detects a changed system zone; that covers the nice-to-have). Unknown system zone → jiff's UTC fallback.
- `FakeClock` (feature **`test-util`**, usable from every crate's tests): `Clone`, shares state (`Arc<Mutex<…>>`) so a
  test keeps a handle while services hold `Arc<dyn Clock>`.
  - Default zone `Europe/Paris`. `FakeClock::new(UtcInstant)`, `set(UtcInstant)`, `advance(SignedDuration)` (negative
    allowed: "clock went backwards" tests), `set_time_zone(TimeZone)`.
  - `FakeClock::at_local("2026-03-29T01:59:00")` / `set_local(…)`: civil date-time in the current zone, resolved with
    jiff's `compatible` disambiguation (gap → later instant, fold → earlier instant). Documented on the function.
  - `time::fixtures` (same feature), documented constants/constructors for Europe/Paris 2026:
    DST start `2026-03-29 02:00 → 03:00` (UTC `01:00:00.000Z`), DST end `2026-10-25 03:00 → 02:00`
    (UTC `01:00:00.000Z`), and local-midnight crossings (`23:59:59.999` local → `00:00:00.000` local).
  - The `harvey-db` self dev-dependency gets `test-util` next to `migrate`.

## 4. Migration `0001_base.sql`

### Conventions (written at the top of `docs/schema.md`, NFR-09)

As listed in #33 (primary keys, audit columns, `*_at` / `*_date`, money / durations / rates / quantities / VAT units,
rich text pairs, polymorphic owners, booleans, enums, no SQL timestamp defaults or triggers). Decisions added here:

- **`STRICT` on every table** (SQLite ≥ 3.37, bundled by sqlx 0.9.1). Column types are therefore only `INTEGER`,
  `TEXT`, `REAL`, `BLOB`, `ANY`.
- **Named constraints**, so `DbError` and #34's constraint-name → error-key mapping get a stable identifier:
  `CONSTRAINT ck_<table>_<column>[_<rule>] CHECK (…)`, indexes `ix_<table>_<cols>`, unique indexes `ux_<table>_<cols>`.
  `UNIQUE` table constraints are written as named unique indexes.
- Seeds use fixed literals: id `SEEDED_USER_ID`, instant `2026-01-01T00:00:00.000Z` (`SEED_INSTANT` in Rust docs/tests).
- `change_log.entity_id` has no foreign key (entities are hard-deleted; their log rows stay, redacted).
- Documented exceptions: singleton tables, `change_log` (integer key, `at`/`user_id` instead of audit columns),
  `maintenance` (no `created_*` / `*_by`: written by the lock code, not by a user).

### Tables (exactly as #33; constraint names indicative)

- `user` — `id TEXT PK`, `display_name TEXT NOT NULL`, `email TEXT NULL`,
  `is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))`, audit columns (FK to `user(id)`, self-reference).
  Seed exactly one row: `SEEDED_USER_ID`, `'Utilisateur'`, `NULL`, `1`, `created_by = updated_by = id`,
  timestamps `SEED_INSTANT`.
- `settings` — `key TEXT PK NOT NULL`, `value_json TEXT NOT NULL CHECK (json_valid(value_json))`, audit columns. No seed.
- `change_log` — `id INTEGER PRIMARY KEY AUTOINCREMENT`, `entity TEXT NOT NULL`, `entity_id TEXT NOT NULL`,
  `action TEXT NOT NULL`, `source TEXT NOT NULL CHECK (source IN ('app', 'mcp', 'widget'))`,
  `user_id TEXT NOT NULL REFERENCES user (id)`, `at TEXT NOT NULL`,
  `before_json` / `after_json TEXT NULL CHECK (x IS NULL OR json_valid(x))`.
  Indexes `ix_change_log_entity_entity_id_id`, `ix_change_log_at`, `ix_change_log_source_id`. `action` is an open set
  validated in Rust by #34 (no CHECK).
- `maintenance` — `id INTEGER PRIMARY KEY CHECK (id = 1)`,
  `state TEXT NOT NULL CHECK (state IN ('idle', 'migrating', 'restoring'))`, `started_at TEXT NULL`,
  `generation INTEGER NOT NULL DEFAULT 0`, `updated_at TEXT NOT NULL`. Seed `(1, 'idle', NULL, 0, SEED_INSTANT)`.

The file passes `scripts/sqlfluff.sh lint`. If sqlfluff flags the table name `user` (RF04, keyword as identifier),
add `user` to `ignore_words` of that rule in `.sqlfluff` (one place) rather than renaming the table or adding `noqa`
on every `REFERENCES user`. If the pinned sqlfluff cannot parse `STRICT`, stop and report to the lead before choosing
a workaround. `CHECKSUMS` gets the new line via `scripts/migration-checksums.sh`; `LATEST_SCHEMA_VERSION` becomes 1
(generated). Existing #31/#32 tests that assumed an empty embedded list are updated, not weakened.

### `.sqlx/`

No `sqlx::query!` macro is added (no repositories yet; tests use runtime `sqlx::query`), so `.sqlx/` stays as is;
`scripts/sqlx-prepare.sh --check` must still pass with the new schema.

## 5. Docs

- `docs/schema.md`: a **Conventions** section at the top (above the existing migration-file rules), then a
  **Tables** section documenting `user`, `settings`, `change_log`, `maintenance` (columns, constraints, seeds,
  exceptions, the AUTOINCREMENT note: `sqlite_sequence` is restored with a backup, so `change_log` ids can go down after
  a restore — consumers (#36, #65) must handle it).
- `docs/database.md`: a short **Ids and time** section: `Id` / `EntityId`, the canonical text forms, `Clock`,
  `SystemClock`, `FakeClock` + fixtures, and the "one formatting implementation" rule.
- Rust doc comments on every public item.

## 6. Tests (acceptance)

- Migration from empty with the real `MIGRATIONS` (via `migrated_to` / `Db::open` + runner): four tables exist and are
  `STRICT`; seeded `user` and `maintenance` rows match the constants; `PRAGMA foreign_key_check` clean;
  `user_version = 1`.
- CHECK / constraint rejections: bad `source`, invalid JSON in `settings.value_json` and `change_log.before_json`
  / `after_json`, second `maintenance` row (`id = 2`), bad `maintenance.state`, `is_active = 2`, `change_log.user_id`
  pointing to no user; AUTOINCREMENT ids strictly increase and are not reused after a delete.
- `Id`: v7 generation, round trip through SQLite `TEXT`, serde (`"…"`), specta exports `string`; strict-parse
  rejection table (uppercase, v4, nil, max, braces, simple, 35/37 chars, wrong variant); `SEEDED_USER_ID` is v7.
  `EntityId` same, plus a compile-level separation check (doc test with `compile_fail` is enough).
- `time`: property tests (`proptest`): `UtcInstant` format → parse round trip; string order = chronological order;
  `LocalDate` round trip and order. Strict-parse rejection tables for both.
- `FakeClock` table-driven tests: DST start and end in Europe/Paris (incl. a timer started 2026-10-25 02:30 local, the
  ambiguous hour, is a well-defined UTC instant), local midnight crossings for `today()` and `local_date_of()`, zone
  change (`set_time_zone`) changes `today()` but not `now()`, `advance` negative.
- `SystemClock` smoke test (now is ms-truncated and close to `Timestamp::now()`).
- `harvey-db` line coverage ≥ 90 %. CI jobs green: `test-rust`, `lint-rust` (clippy, fmt, deny, sqlx check),
  `lint-docs` (sqlfluff, markdownlint).

## 7. Out of scope

Writing `change_log` rows, action validation, redaction, before/after policy (#34); maintenance lock file and
generation logic (#35); settings registry and `local.json` (#37); `ref_value` and domain tables (#39, features);
re-exports from `harvey-core` (#34).

## 8. Plan

Two backend tasks, sequential (same crate, and the migration test needs `SEEDED_USER_ID` and `UtcInstant`):

1. **back — primitives**: dependencies, `id` and `time` modules, `FakeClock` + fixtures behind `test-util`, their tests
   and proptests, `docs/database.md` section. Opus (DST/time edge cases).
2. **back — migration**: `0001_base.sql`, `CHECKSUMS`, `.sqlfluff` tweak if needed, migration/constraint tests,
   `docs/schema.md` conventions and tables, fix-ups of #31/#32 tests for `LATEST_SCHEMA_VERSION = 1`. Depends on 1.

Before creating the tasks, the lead rebases the integration branch on `main` (it currently predates #31/#32).
