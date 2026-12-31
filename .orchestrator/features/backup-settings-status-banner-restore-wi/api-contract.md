# API contract: backup screens (#66)

What this feature **adds or changes**. The rest is unchanged and described in the contracts of
[#62](../backup-snapshot-encryption-embedded-mani/api-contract.md) (recovery key),
[#63](../backup-destination-writer-and-scheduler/api-contract.md) (status, list, folder),
[#64](../backup-retention-buckets-pruning-and-loc/api-contract.md) (retention) and
[#65](../restore-engine-prepare-commit-online-bac/api-contract.md) (restore).
`back` may adjust a name, and then updates this page in the same branch. The exact TypeScript is in `bindings.ts`.

## Changed: `BackupStatus`

```ts
type BackupAlert = "integrity_failed" | "folder_not_set" | "folder_unreachable" | "stale";

type BackupStatus = {
  // …the fields of #63, unchanged, plus:
  alert: BackupAlert | null;   // the most serious problem, in the order above
  icloud_available: boolean;   // iCloud Drive exists on this Mac
};
```

`stale`: `now - covered_at > 48 h`, where `covered_at` is `last_success_at`, or `last_attempt.at` when that attempt ended as
`skipped_no_change`. With no success ever: `stale` once the last attempt failed, `null` before any attempt. Never `stale`
while an attempt is running, nor during the 5 minutes that follow the moment a scheduled attempt became possible (app
start, wake).

`alert` says nothing about a last attempt that failed less than 48 h ago, nor about an unconfirmed key: read
`last_attempt` and `recovery_key_saved_at`.

## Changed: `backup_pick_folder(location)`

```ts
type BackupFolderLocation = "icloud" | "other";
```

- `icloud`: the panel opens on the current folder if it is in iCloud Drive and answers, else on the suggested one.
- `other`: on the current folder if it is not in iCloud Drive and answers, else on the home folder.
- The location only says where the panel opens. The user may go anywhere, and the result and errors are those of #63.

## New commands

| Command | Returns | Errors |
| --- | --- | --- |
| `backup_key_replace()` | `null`: a new active key, not confirmed yet | `Conflict { backup.key_present }` when the active key can be read; `PermissionDenied { backup_key }` when the Keychain refused or is locked; `Conflict { backup.in_progress }`; `Maintenance` |
| `window_print()` | `null` once the print panel was asked for | `Storage` if it could not open |

`backup_key_replace` deletes no key from the Keychain. A screen offers it after `permission_denied { backup_key }` or a last
attempt that failed with `backup.key_unavailable`. Those two do not tell « missing » from « refused »: this command does.

## Wrappers for the main window

Granted in `capabilities/main.json` only, same signature and errors as the base:

`main__backup_status`, `main__backup_now`, `main__backup_pick_folder`, `main__backup_recovery_key_export`,
`main__backup_recovery_key_confirm_saved`, `main__window_print`, `main__maintenance_status`.

The base commands stay in `capabilities/settings.json`, where `backup_key_replace` and `window_print` go too. The native
panels open as sheets of the calling window.

## Events (every window, no payload)

| Event | When | What to do |
| --- | --- | --- |
| `backup_changed` | an attempt started; a folder was chosen; a key was confirmed, imported or replaced | read `backup_status` again, and `backup_list` in the settings window |
| `backup_restored` | a commit succeeded, after `maintenance_changed { active: false }` and the wildcard `entity_changed` | main window: start afresh, then the toast |

`backup_finished` (#63) still tells the end of an attempt. A failed commit emits no `backup_restored`.

## Restore and the settings window

When the settings window closes, Rust does what `backup_restore_cancel` does: a running prepare stops and a prepared copy is
deleted. A commit goes on.

## Onboarding

- `OnboardingStep` `backup` is available, with `settings_section: "backup"`.
- Payloads: `complete` and `skip`. No new variant: the folder and the key are saved by their own commands.
- Satisfied when a folder is set **and** the recovery key is confirmed. `complete` without both is recorded as `skipped`.
- These two facts live on the device, not in the database. The app passes them to the service, as it does for FileVault,
  without touching the folder.
- `reminder` lists `backup` only when a folder is set and the key is not confirmed.
- `OnboardingState` gets no backup field: the step reads `main__backup_status`.

## Dashboard

```ts
type BackupSection = {
  alert: Exclude<BackupAlert, "folder_unreachable"> | null; // the folder is not looked at: it may take seconds
  last_success_at: string | null;
  last_attempt_failed: boolean;
  recovery_key_saved: boolean;
  encrypted: true;
};
DashboardCards.backup: BackupSection | null; // always present in the app
```

- `harvey-core` builds without its `backup` feature in the MCP server: the type lives in `dashboard`, and the app gives the
  facts to `DashboardService`.
- The chip shows this section, and `folder_unreachable` when the shared `backup_status` query says so.

## UI side

- One query, `["backup", "status"]`, in both windows, with the refresh rules of spec decision 6.
- `["backup", "list"]` in the settings window only.
- The answer of `backup_recovery_key_export("display")` is never in a query or a mutation cache.

## Error keys that need a French message

Every `BackupFailure` of #63, the errors of `backup_pick_folder`, the recovery key errors of #62, the restore errors of
#65, and `backup.key_present`.
