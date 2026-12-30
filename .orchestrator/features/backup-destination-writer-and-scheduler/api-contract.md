# API contract: backup destination and schedule (#63)

Four commands, granted in `capabilities/settings.json` only, with the usual `Result<T, AppError>` envelope, and one event.
#66 is their first caller. No path ever crosses IPC.

## Types

```ts
type BackupOutcome =
  | { kind: "ok" }
  | { kind: "skipped_no_change" }
  | { kind: "failed"; key: BackupFailure };

type BackupFailure =
  | "backup.folder_unreachable"   // missing, unmounted, moved to the Trash
  | "backup.folder_not_writable"
  | "backup.disk_full"            // destination
  | "backup.destination_busy"     // file coordination gave up after 60 s
  | "backup.write_failed"
  | "backup.verification_failed"  // read back different; the file was deleted
  | "backup.key_unavailable"      // Keychain: missing or refused
  | "backup.integrity_failed"     // the database copy is corrupt
  | "backup.too_large"
  | "backup.snapshot_failed"      // local disk, database busy or in maintenance
  | "backup.interrupted"          // the app ended during the attempt
  | "backup.failed";              // unexpected

type BackupStatus = {
  folder_configured: boolean;
  folder_state: "ok" | "unreachable" | "not_set";
  folder: { name: string; kind: "icloud_drive" | "local" | "external" } | null; // null when not set
  in_progress: boolean;
  last_success_at: string | null;  // UTC instant
  last_attempt: { at: string; outcome: BackupOutcome } | null; // last finished one
  next_scheduled_at: string | null; // null without a folder; may be slightly past
  encrypted: true;
  live_db_integrity: "ok" | "failed" | "unknown";
  recovery_key_saved_at: string | null;
};

type BackupFile = {
  id: string;          // opaque; for backup_restore_prepare (#65)
  created_at: string;  // UTC instant: from the log, else from the name in the current time zone
  size: number;        // bytes
  verified: boolean;   // written and read back by this Mac, and still the logged size
  download: "local" | "downloading" | "evicted"; // always "local" outside iCloud
};
```

`network` volumes count as `external`. Exact TypeScript names come from `bindings.ts`; the JSON is as above.

## Commands

| Command | Returns | Errors |
| --- | --- | --- |
| `backup_status()` | `BackupStatus` | `Storage` (settings unreadable) |
| `backup_now()` | `BackupOutcome`, at the end of the attempt; never `skipped_no_change` | `Validation { folder, backup.folder_not_set }`, `Conflict { backup.in_progress }` |
| `backup_list()` | `BackupFile[]`, newest first; `[]` when no folder is set | `Validation { folder, backup.folder_unreachable }` |
| `backup_pick_folder()` | `{ kind: "chosen" }` or `{ kind: "cancelled" }` | below |

- An attempt that ran and failed is a **result** of `backup_now`, not an error. Errors mean that nothing was attempted.
- `backup_now` can take a while; it goes on if the window closes, and `backup_finished` tells the end.

`backup_pick_folder` errors; the previous folder is kept in every case:

| Error | When |
| --- | --- |
| `Validation { folder, backup.folder_in_container }` | Harvey's own data folder, or inside it |
| `Validation { folder, backup.folder_in_trash }` | in a Trash |
| `Validation { folder, backup.folder_not_writable }` | the test file could not be written, or access was denied |
| `Conflict { backup.save_panel_open }` | a native panel of Harvey is already open |
| `Storage` | the panel or `local.json` failed |

## Event

`backup_finished`, payload `{ outcome: BackupOutcome }`, to every window, after every attempt (skipped ones too).
Refetch `backup_status` and `backup_list`.

## Setting

`backup.interval_hours`: integer, 1 to 168, default 4, through `settings_get` / `settings_update`. Out of range →
`Validation { backup.interval_hours, settings.invalid_value }`.

## For the next issues

- **#64**: the log entries hold what pruning needs (`created_at`, verified, live integrity). Entries go away with the
  files pruned. #64 says that file names are the source of timestamps, ADR-007 says the log: #64 must settle it.
- **#65**: pass `BackupFile.id` back; Rust parses it strictly as a backup file name. A restore must bump the database
  generation (#35), which makes the next backup run even if the ids match.
- **#66**: call `backup_now` after the first folder choice and once the recovery key is confirmed. No French text exists
  yet for the keys above. If the "local or external" button must open the panel elsewhere than iCloud Drive, add an
  argument to `backup_pick_folder`.
- **#66, the 48 h banner (FR-139)**: `last_success_at` does not move when a backup is skipped because nothing changed. An
  old date with `last_attempt.outcome.kind = "skipped_no_change"` means that the last backup is still complete: no
  warning. Warn when the date is old and the last attempt failed, or when there is no recent attempt.
- **#66, a stuck write**: if a network volume stops answering in the middle of a write, `in_progress` stays true and
  `backup_now` answers `Conflict` until macOS gives up on the volume or Harvey restarts. `folder_state` is then
  `unreachable`: show that first, not an endless progress.
