# API contract: restore commands (#65)

All commands are granted in `capabilities/settings.json` only and return the usual `Result<T, AppError>` envelope. #66 is
their first caller. No path ever goes in or out.

## Flow

1. `backup_list()` or `backup_restore_pick_file()`.
2. `backup_restore_prepare(source)`, with `backup_restore_progress` events meanwhile.
   - `permission_denied { backup_key }` or `validation { backup, backup.wrong_key_or_damaged }`: ask for the recovery
     key, call `backup_recovery_key_import(text)`, then prepare again **with the same source**.
3. Show the preview. The user confirms → `backup_restore_commit(prepared_id)`; gives up → `backup_restore_cancel()`.

## Commands

```ts
type RestoreSource =
  | { kind: "listed"; id: string }     // from backup_list
  | { kind: "picked"; token: string }; // from backup_restore_pick_file

// null: panel closed. The token is valid until the next pick or the end of the app.
backup_restore_pick_file(): { token: string; file_name: string } | null;

backup_restore_prepare(source: RestoreSource): RestorePreview;

type RestorePreview = {
  prepared_id: string;
  expires_at: string;          // UTC instant, 30 minutes later
  created_at: string;          // UTC, when the backup was made
  app_version: string;         // that wrote it
  schema_version: number;      // of the backup
  will_migrate: boolean;       // older schema, already migrated in the prepared copy
  record_counts: { table: string; count: number }[]; // the backup's, sorted by table name
  warnings: RestoreWarning[];  // always empty in M1
};

type RestoreWarning = {
  kind: "invoices_after_backup" | "calendar_items_after_backup";
  count: number;
  items: { reference: string; date: string | null; label: string | null }[]; // may be empty
};

backup_restore_commit(prepared_id: string): null;

// Stops a running prepare (it then returns conflict backup.restore_cancelled) and deletes the prepared copy.
// Does nothing when there is none, and never stops a commit.
backup_restore_cancel(): null;

// `active`: the key is now the one of this Mac's new backups (it had none). false: stored for older files only.
backup_recovery_key_import(text: string): { active: boolean };
```

`#99` and `#108` may add fields to `RestoreWarning`.

## Errors

| Error | Command | When |
| --- | --- | --- |
| `not_found` | prepare | unknown `id` or `token`, or the file is gone |
| `validation { folder, backup.folder_unreachable }` | prepare | `listed`: the backup folder does not answer, as for `backup_list` |
| `permission_denied { backup_key }` | prepare, commit, import | key missing, or the Keychain refused |
| `validation { backup, backup.wrong_key_or_damaged }` | prepare | wrong key, or damaged header |
| `validation { backup, backup.damaged }` | prepare | tampered, truncated or not a backup; bad checksum, integrity or foreign keys |
| `schema_mismatch` | prepare | the backup comes from a newer Harvey |
| `conflict { backup.restore_in_progress }` | prepare, commit, pick | a prepare or a commit is running, or a panel is open (for pick: the backup key's and folder's too) |
| `conflict { backup.restore_cancelled }` | prepare | `backup_restore_cancel` was called |
| `conflict { backup.restore_expired }` | commit | unknown, replaced or expired `prepared_id`: prepare again |
| `conflict { export.in_progress }` | commit | an export is running |
| `conflict { backup.in_progress }` | commit | a backup was still copying the database after 10 s; nothing changed, try again |
| `validation { backup, backup.safety_copy_failed }` | commit | the safety copy could not be made; nothing changed |
| `validation { recovery_key, backup.recovery_key_invalid }` | import | wrong prefix, length, alphabet or checksum |
| `maintenance` | all | maintenance is already running |
| `storage` | all | disk or iCloud error; after a failed commit the live database is unchanged |

A failed commit keeps the prepared copy until it expires, so the user can try again.

## Events

```ts
// Settings window only. phase order: download (iCloud only) → decrypt → check → migrate (older schema only).
backup_restore_progress: { phase: "download" | "decrypt" | "check" | "migrate"; pct: number | null };

// Existing, every window: { active: true } when a commit takes the lock, { active: false } when it lets go.
maintenance_changed: { active: boolean };

// Existing, every window: after a commit, one wildcard { entity: "*", ids: [], source: "app" }: refetch everything.
entity_changed
```

Between the two `maintenance_changed` events every command that reads or writes the database answers `maintenance`.
