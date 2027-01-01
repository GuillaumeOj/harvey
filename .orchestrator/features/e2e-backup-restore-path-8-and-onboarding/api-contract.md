# Contract: test build and harness (#68)

Between `back` (test build) and `front` (harness and specs). Change it through the lead.

## Test build (`harvey-app`, feature `e2e`)

### `HARVEY_E2E_PICK_PATH`

An absolute path to an existing folder, read at each panel.

| Panel | Answer | Unset or empty |
| --- | --- | --- |
| Backup folder (`backup_pick_folder`, both windows) | the folder | cancelled |
| Save the recovery key (`backup_recovery_key_export`, `file`) | `<folder>/Harvey-cle-de-recuperation.txt` | cancelled |
| Backup to restore (`backup_restore_pick_file`) | unchanged: `HARVEY_FAKE_RESTORE_FILE` | cancelled |
| Export | unchanged: `HARVEY_FAKE_EXPORT_*` | cancelled |

No panel opens in the e2e build. Under `#[cfg(feature = "e2e")]` only: `fake-platform` alone keeps the native panels.
The path is never logged nor sent to the webview, as with the real panels.

### Test counter

- **Live value**: the row `e2e.counter` of `settings`; `value_json` is a JSON integer ≥ 0. No row: no counter.
- **Mark**: key `e2e:counter` in `high-water-mark.json`.
- `E2eCounter` is a `RestoreHook`, registered last in `registry()` (`crates/harvey-app/src/restore.rs`), in a module
  compiled under `any(test, feature = "e2e")` and registered under `feature = "e2e"`.
  - `live_counters`: `[("e2e:counter", value)]`, or nothing without a row.
  - `raise_counters`: when `mark > restored`, sets `value_json` to the mark and changes **no other column**. Otherwise it
    writes nothing. With a mark and no restored row, it inserts the row.
- The settings registry does not know the key: reading and writing settings in the app must go on as before.

### Release check

`scripts/release/40-verify.sh` check 6 fails when the strings of the main binary hold `HARVEY_E2E_` or `e2e.counter`.

## Harness (`e2e/`)

### `support/app.ts`

- `startApp` also creates the temp folder `harvey-e2e-backup-…` and sets `HARVEY_E2E_PICK_PATH` to it.
- `RunningApp` gains `dataDir`, `localDir` and `backupDir`; `currentApp(): RunningApp` gives them to a spec (it throws
  when no app runs).
- `stopApp(true)` copies the backup folder under `artifacts/<spec>/data/backup/`.
- Artefacts of a retry go to `artifacts/<spec>-retry/`; those of the first attempt stay.

### `helpers/db-fingerprint.ts`

```ts
export interface TableFingerprint { readonly count: number; readonly sha256: string }
export type Fingerprint = Readonly<Record<string, TableFingerprint>>;

/** Every compared table of `<dataDir>/harvey.sqlite`, read in one transaction. */
export function fingerprint(dataDir: string, options?: { exceptRows?: Readonly<Record<string, string>> }): Promise<Fingerprint>;
```

- The `sqlite3` CLI with `-readonly`, through `execFile` (no shell). One `BEGIN … COMMIT` for the whole read.
- Tables from `pragma_table_list`, type `table` only, without `sqlite_*` and `maintenance`. No table: an error.
- Per row, `quote()` of each column in the order of the table, so that `NULL`, `''`, `1` and `'1'` differ. Rows in the
  order of the primary key, else `rowid`. SHA-256 in TypeScript, over column names then rows, with unambiguous separators.
- `exceptRows`: an SQL condition per table for the rows to leave out. Used once, for `settings: "key = 'e2e.counter'"`.
- Errors name the table and never the content of a row.

### `helpers/test-counter.ts`

`setLiveCounter(dataDir, value)`, `liveCounter(dataDir)` and `counterMark(dataDir)`. The first is the only write to the
database from outside the app: one upsert in `BEGIN IMMEDIATE`, with a busy timeout.

### `helpers/pages/`

`onboarding.ts`, `settings-window.ts` (open from the main window, switch to it, go to a section, switch back),
`settings-backup.ts`, `restore-wizard.ts` and `contacts.ts`. Functions, not classes, as `support/onboarding.ts`. Selectors
from `support/selectors.ts` only. `support/onboarding.ts` keeps `onStep` and `skipOnboarding` for the other specs.
