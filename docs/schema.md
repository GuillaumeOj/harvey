# Schema and migrations

The schema of `harvey.sqlite` is the sum of the SQL files in `crates/harvey-db/migrations/`. How the runner applies
them is in [`database.md`](database.md#migrations). Tables are documented here as they are added (#33 onwards).

**Never edit a released migration; add a new one.**

A migration that has been merged to `main` may already have run on a user's database. Changing it does not change
that database, so two installs would end up with different schemas under the same version number. Fix a mistake with
a new migration that alters the schema forward.

## Files

- One file is one schema version: `NNNN_description.sql`, 4 digits starting at `0001`, contiguous, no gap, no
  duplicate; the description is `[a-z0-9_]+`. Example: `0005_notes_fts5.sql`. `PRAGMA user_version` holds the number
  of the last migration applied.
- `build.rs` embeds every file (`MIGRATIONS`) and sets `LATEST_SCHEMA_VERSION` to the last number (0 when there are
  none). A bad name, a duplicate, a gap or a list that does not start at `0001` fails the build. Only `CHECKSUMS` and
  hidden files (`.gitkeep`, a Finder `.DS_Store`, editor swap files: all ignored) may sit next to the migrations.
- `CREATE VIRTUAL TABLE … USING fts5` and `CREATE TRIGGER` statements go in their own files whose description ends in
  `_fts5` or `_triggers`: sqlfluff cannot parse them and skips those files (see [`dev-setup.md`](dev-setup.md)).
  Every other migration must pass `scripts/sqlfluff.sh lint`.

## Content rules

The runner owns the transaction, the version and the foreign-key mode. `harvey_db::migrate::validate` refuses, before
anything runs (`DbError::Other("db.migration_invalid")`), a statement that starts with:

- `BEGIN`, `COMMIT`, `END`, `ROLLBACK`, `SAVEPOINT`, `RELEASE` (any transaction statement);
- `PRAGMA user_version`, `PRAGMA foreign_keys`;
- `VACUUM`, `ATTACH`, `DETACH`.

The `BEGIN … END` body of a `CREATE TRIGGER` is allowed. A migration may rebuild a table (create, copy, drop, rename):
it runs with `foreign_keys = OFF`, and `PRAGMA foreign_key_check` must find no violation once it is done.

Migrations are deterministic, so every install gets the same rows: rows they insert never use `random()`,
`datetime('now')` or `CURRENT_TIMESTAMP`, and seed ids are fixed literals. This is a review rule, not a machine check;
column `DEFAULT`s are not affected.

## `CHECKSUMS`

`migrations/CHECKSUMS` lists the SHA-256 of every migration in `sha256sum` format (`<64 hex>  NNNN_name.sql`), in
version order, under a comment header. `crates/harvey-db/tests/checksums.rs` fails when a listed file is missing or
no longer matches its line, when a migration is not listed, or when the lines are out of order. Editing a migration
therefore also means editing `CHECKSUMS`, which shows in review.

Adding a migration:

1. Write `NNNN_description.sql` with the next number; run `scripts/sqlfluff.sh fix` on it (the pre-commit hook does
   too) until it is final.
2. Run `scripts/migration-checksums.sh`. It appends a line for each file not listed yet and never rewrites an
   existing line; it refuses a new file that sorts before the last listed one.
3. Add a test from each released schema (`harvey_db::migrate::testing::migrated_to`, see
   [`database.md`](database.md#testing-from-each-released-schema)).
