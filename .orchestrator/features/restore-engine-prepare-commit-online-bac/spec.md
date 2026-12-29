# Restore engine: prepare/commit, online backup API, maintenance lock, high-water marks (#65)

Spec refs: FR-136, FR-137, FR-138 (hook only), FR-142, §6.5, §6.8, §6.9, §6.10, §7.2, §10, §11 (concurrency row), E2E
path 8, NFR-02. Backup format and key rules: ADR-007. Commands and types: `api-contract.md`.

## Goal

Harvey.app can replace the content of the live database with a backup, safely, while `harvey-mcp` and the widget may
have it open. A restore has two steps: **prepare** (open, check, migrate a private copy, show what it holds) and
**commit** (safety copy, then the copy into the live database). Numbering never goes backwards. #66 builds the wizard on
this; #69, #99 and #108 plug into its hooks.

**No screen here**, so nothing for `ux`, `ui` or `front`: the wizard is #66 (`needs-design`). The only change under `ui/`
is the generated `bindings.ts`.

## What is there, and what is missing

- #62 (merged): `BackupService::open_backup` decrypts and verifies; `snapshot_encrypted` makes an encrypted copy.
- #35, #32 (merged): `MaintenanceGuard`, `recover`, `ManagedDb`, the migration runner. **Harvey.app does not use the
  first three yet**: startup runs `NoopHooks`, never calls `recover`, and every command works on a plain `Db`. A crash
  during a restore would leave MCP and the widget in maintenance for ever. This feature wires them.
- #63 (backup folder, `backup_list`) and #64 (local safety copies) are **not merged**. #63 is being built in parallel.

## Where this spec differs from the issue

| Issue | Decision | Why |
| --- | --- | --- |
| Safety snapshot, then the lock | **Lock first, then the snapshot** | A write by MCP between the two would be in neither the snapshot nor the restored database. The price is a longer maintenance: the time to copy and encrypt the database. |
| Copy, then raise the counters in the live database | **Raise them in the prepared copy, under the lock, then copy once** | The copy is one transaction, so the live database never exists with lowered counters, even after a crash. Same result. |
| `numbering-hwm.json` | `high-water-mark.json` | The name `DataDir::high_water_mark()` and `docs/database.md` already have. |
| `backup_restore_commit` without argument | `backup_restore_commit(prepared_id)` | It commits what the user was shown, not whatever was prepared last. |
| `import_recovery_key` makes the key active | Only when this Mac has no active key; otherwise the key is stored next to it | Opening an old file must not change the key of new backups without a word (ADR-007). |

## Decisions

### Prepare

1. One prepared restore at a time, in memory. A new prepare, a cancel, the expiry (30 minutes, `Clock`) and the end of
   the process delete it. A crash leaves files that startup deletes (`clean_temp_files`, already there).
2. **Source**: `listed { id }` (from `backup_list`) or `picked { token }` (native open panel in Rust; the path stays in
   Rust). `listed` goes through a `BackupLocator` trait. Until #63 is merged its only implementation answers `NotFound`;
   whichever of the two features merges second wires it.
3. **Evicted iCloud file**: start the download, wait for it, report progress. Behind a trait, with a fake. The percentage
   is `null` when macOS does not give one. No fixed timeout, since a large file on a slow line is legitimate: the user
   can cancel, and an error from iCloud is `Storage`.
4. Then, on a private copy in `tmp/` (directory `0700`, file `0600`), in this order: decrypt and check the SHA-256 (#62);
   `integrity_check`; refuse a newer schema (`SchemaMismatch`); migrate an older one with the #32 runner;
   `foreign_key_check`; count the rows; ask the impact providers.
5. Key missing or refused → `PermissionDenied { resource: "backup_key" }`. A key that does not match a file naming no
   key → `Validation { backup, backup.wrong_key_or_damaged }`. The wizard offers the recovery key for both.
6. `RestoreImpactProvider`: gets a read connection on the live database and one on the prepared copy, returns typed
   warnings. Registry empty in M1.

### Commit

7. It runs on its own task, to its end, even when the window closes. Single flight. An unknown or expired id is
   `Conflict { backup.restore_expired }`. A quit waits for it within the on-quit budget; past that, a killed commit is a
   crash, which decision 13 covers.
8. Steps:

   | # | Step | If it fails |
   | --- | --- | --- |
   | 1 | Take the export's one-at-a-time lock, pause the change feed | `Conflict`; nothing changed |
   | 2 | `MaintenanceGuard::acquire(Restore)`; emit `maintenance_changed` | `Maintenance`; nothing changed |
   | 3 | Close the app's own pools: running operations end, later ones get `Maintenance` | — |
   | 4 | Safety copy `snapshots/pre-restore-YYYYMMDD-HHMMSS.harvey-backup`, encrypted, synced, renamed into place | Lock released; live database unchanged |
   | 5 | Hooks: `before_copy`, then the live counters into `high-water-mark.json` | same |
   | 6 | In the prepared copy: counters raised, `change_log` sequence raised, `maintenance` row set to `restoring` with the live generation | same |
   | 7 | Online backup API, `step(-1)`: prepared copy → live database | SQLite rolls back; same |
   | 8 | `guard.finish()`: generation + 1, row `idle`, lock released | Row left to `recover` at the next start |
   | 9 | Resume the feed (its reset emits the wildcard `entity_changed`), emit `maintenance_changed`, delete the prepared copy | logged |
   | 10 | `after_restore` hooks (#108), outside the lock | logged; the restore stands |

9. **Binding**: `rusqlite` 0.43.0, feature `backup`. It is already pinned in the workspace and in `Cargo.lock`, shares
   sqlx's SQLite library, and has a safe API (`unsafe_code` stays denied). Only `harvey-db` behind a new feature
   `restore` uses it, enabled by `harvey-app` alone; the `cargo tree` guards check it. A busy destination is retried
   within a bound, then `Storage`.
10. **A safety copy that cannot be made stops the restore**, whatever the reason (disk full, Keychain, damaged live
    database). It is never pruned (#64's rule).
11. **No write is lost silently.** Today a client that passed `check()` just before the lock can still commit during the
    maintenance. `Repository::write` therefore also reads `maintenance.state` inside its `BEGIN IMMEDIATE` transaction
    and answers `Maintenance` unless it is `idle`. This covers the app, MCP and the widget with one short query.
12. `change_log` ids: the restored `sqlite_sequence` value is raised to the live one, so an id is never used twice. #63
    skips a backup when `max(change_log.id)` has not moved, which would otherwise be wrong after a restore.
13. **Crash**: before step 7 the live database is unchanged; after it, the restored content is complete, counters
    included. In both cases the row says `restoring`, and the next start runs `recover` (idle, generation + 1).

### High-water marks

14. `harvey_db::HighWaterMarks` on `<data dir>/high-water-mark.json`: `{ "version": 1, "marks": { "<key>": <n> } }`.
    `raise(&[(key, value)])` keeps the larger value and never lowers one. Written `0600`, atomically, under a lock file,
    because MCP will also advance matter counters. Keys are `[a-z0-9_.:/-]+`: ids and periods, never a name or a
    reference. A corrupt file is moved aside and logged, and the marks restart from the live counters.
15. The live counters are read at each commit, so the marks are right even if a caller forgot to record an advance. The
    file matters when the live database is gone or new.
16. `RestoreHook`, one trait with default no-op methods: `live_counters`, `before_copy` (#99 saves the invoices to
    re-enter), `raise_counters(prepared, marks)` (#69, #99), `after_restore` (#108). An error of the first three stops
    the restore with the live database unchanged. Registered at startup, documented in `docs/architecture.md`.

### App

17. `AppState` keeps one `ManagedDb` and no plain `Db`. `ctx()` becomes async and calls `check()`: during a restore every
    command answers `Maintenance`; after it, the next one reconnects.
18. Startup: open → migrate under `MaintenanceHooks` → `recover` → open the `ManagedDb` → seed → feed.
19. Commands, all in `capabilities/settings.json` only, all additions to §10 except the first two:
    `backup_restore_prepare(source)`, `backup_restore_commit(prepared_id)`, `backup_restore_pick_file()`,
    `backup_restore_cancel()`, `backup_recovery_key_import(text)`. New event: `backup_restore_progress`.
20. Only `Source::App` may restore. The typed recovery key goes into a zeroising wrapper on arrival. No path, key, row
    value or file name in a log or an error.

### Going back by hand (documented in `docs/database.md`)

- Harvey starts: restore the `pre-restore-…` file of `snapshots/` through the wizard (« Choisir un fichier… »).
- Harvey does not start: quit Claude Desktop and Harvey, move `harvey.sqlite` with its `-wal` and `-shm` out of the
  folder, start Harvey on a new database, then restore the same way. The high-water marks are still there.

## Tests

- **Integration (Linux and macOS, fakes)**: backup → change → restore → every table has the backup's row count and
  content hash (`maintenance` excepted); older schema migrated; newer refused; wrong key, then recovery key; corrupted
  file; expiry with `FakeClock`; a failure injected at each commit step leaves the live database identical and the lock
  free; a counter registered by a test hook ends at `max(file, live, restored)`; ids of `change_log` keep growing; no
  plaintext file left; modes; no path, key or value in logs.
- **Processes**: a child killed before and after step 7, then a start: consistent content, `idle`, generation up.
- **Harness (#38)**: `maintain-rewrite` becomes a real copy through the backup API ("restore while MCP writes"): MCP and
  widget writers are refused during the lock, reconnect after it, and what they write then is there.
- `harvey-db`, `harvey-core`, `harvey-backup` ≥ 90 %, `harvey-app` ≥ 70 %.
- **By hand** (added to `docs/manual-checklist.md`): a restore from an evicted iCloud file; a restore on a second Mac
  with the recovery key. Both need #66's screens.

## Tasks (all `back`, in this order)

| # | Task | Depends on | Model |
| --- | --- | --- | --- |
| 1 | `harvey-db`: feature `restore` (online copy into the live database under a `Restore` guard), `HighWaterMarks`, guards | — | opus |
| 2 | `harvey-app`: services on `ManagedDb`, startup with `MaintenanceHooks` and `recover`; the state check in `Repository::write` | 1 | opus |
| 3 | `harvey-core`: prepare, commit, hooks and impact registries, safety copy, key import rule, integration and crash tests (plan first) | 1, 2 | opus |
| 4 | `harvey-app`: commands, open panel, iCloud download, events, quit, capability, bindings; SPEC §10 and docs | 3 | opus |
| 5 | Concurrency harness scenario, `docs/testing-concurrency.md`, manual checklist | 4 | default |

There is one backend node and each task uses the previous one's API, so nothing runs in parallel.

## Risks

- **#63 in parallel.** It also changes `BackupService`, `AppState`, startup and the settings capability. Expect conflicts
  for the second one merged; before our pull request we rebase, wire `listed` if #63 is in, and make a commit wait for a
  running backup.
- **#64** should reuse the safety copy writer of task 3 for its pre-migration copies.

## Out of scope

The wizard, its French messages and the maintenance overlay (#66); the invoice list and re-entry (#99); the calendar
(#108); the numbering counters (#69); retention (#64); restoring from the startup error screen.
