# API contract: recovery key commands (#62)

Both commands are granted in `capabilities/settings.json` only and return the usual `Result<T, AppError>` envelope.
#66 is their first caller; it adds `main__…` wrappers for the onboarding.

## `backup_recovery_key_export(mode)`

```ts
type RecoveryKeyExportMode = "display" | "file";

type RecoveryKeyExport =
  | { kind: "displayed"; text: string } // display mode
  | { kind: "saved" }                   // file mode: written
  | { kind: "cancelled" };              // file mode: panel closed; not an error
```

- Creates this Mac's key if there is none yet.
- `text` is ready to show in a monospace block or to print: the prefix `AGE-SECRET-KEY-1` on its own line, then groups
  of 4 characters, 5 groups per line, lines separated by `\n`. Never cache it, log it or put it in a query cache.
- `file` opens the native save panel. No path goes in or out.

| Error | When |
| --- | --- |
| `Conflict { key: "backup.recovery_key_already_saved" }` | `display` after the user confirmed; `file` still works |
| `Conflict { key: "backup.save_panel_open" }` | `file` while a panel is already open |
| `PermissionDenied { resource: "backup_key" }` | the key is missing from the Keychain, or access was denied |
| `Storage` | the file could not be written |

## `backup_recovery_key_confirm_saved()`

Returns `null`. Records `backup.recovery_key_saved_at` for this Mac's active key. Calling it again keeps the first
date.

| Error | When |
| --- | --- |
| `PermissionDenied { resource: "backup_key" }` | there is no active key to confirm |

## For #66

- `backup.recovery_key_saved_at` and `backup.key_ref` are internal: `settings_get` does not return them. The status
  the UI needs comes with `backup_status` (#63), from `BackupService::recovery_key_saved_at()`.
- Error keys with no French text yet: `backup.integrity_failed`, `backup.too_large`, `backup.wrong_key_or_damaged`,
  `backup.damaged`, `backup.recovery_key_invalid`, `backup.recovery_key_already_saved`, `backup.save_panel_open`.
