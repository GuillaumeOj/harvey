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
  covered_at: string | null;   // the last attempt that ended ok or skipped_no_change: what `alert` counts from
  alert: BackupAlert | null;   // the most serious problem, in the order above
  icloud_available: boolean;   // iCloud Drive exists on this Mac
};
```

`stale`: `now - covered_at > 48 h` (exactly 48 h is not stale). `covered_at` is the end of the last attempt that ended
`ok` or `skipped_no_change`, even if later ones failed. An end in the future (the clock went back) does not count.
Count the days of a message from it, not from `last_success_at`. When it is `null`: `stale` once the last attempt failed,
`null` before any attempt. Never `stale` during the 5 minutes that follow the moment a scheduled attempt became possible
(app start, wake). A running attempt changes nothing: read `in_progress`.

A failed last attempt alone raises no `alert` while `covered_at` is at most 48 h old, and an unconfirmed key never
does: read `last_attempt` and `recovery_key_saved_at`.

## Changed: `backup_pick_folder(location)`

```ts
type BackupFolderLocation = "icloud" | "other";
```

- `icloud`: the panel opens on the current folder if it is in iCloud Drive and answers, else on the suggested one.
- `other`: on the current folder if it is not in iCloud Drive and answers, else on the home folder.
- The location only says where the panel opens. The user may go anywhere, and the errors are those of #63.

```ts
type BackupFolderChoice = { kind: "chosen"; moved: boolean } | { kind: "cancelled" };
```

- `moved`: another backup folder was set before and the new one is a different folder, so the earlier backups stay in
  the old one. `false` for the first choice and for the same folder again: also the root of iCloud Drive (`Harvey Backups`)
  chosen twice, and a folder renamed or moved since, when its bookmark finds it. A previous folder that does not answer
  within 5 s is compared by its stored path.

## New commands

| Command | Returns | Errors |
| --- | --- | --- |
| `backup_key_replace()` | `null`: a new active key, not confirmed yet | `Conflict { backup.key_present }` when the active key can be read, or when none is active and the only stored one can be read; `PermissionDenied { backup_key }` when the Keychain refused or is locked; `Conflict { backup.in_progress }`; `Maintenance` |
| `window_print()` | `null` once the print panel was asked for; whether the user prints is not known | `Storage` if it could not be asked for |

`backup_key_replace` also works when no key is active: with several stored it makes a new one, with none it makes the first.
It deletes no key from the Keychain. A screen offers it after `permission_denied { backup_key }` or a last
attempt that failed with `backup.key_unavailable`. Those two do not tell « missing » from « refused »: this command does.

## Wrappers for the main window

Granted in `capabilities/main.json` only, same signature and errors as the base:

`main__backup_status`, `main__backup_now`, `main__backup_pick_folder`, `main__backup_recovery_key_export`,
`main__backup_recovery_key_confirm_saved`, `main__window_print`, `main__maintenance_status`.

The base commands stay in `capabilities/settings.json`, where `backup_key_replace` and `window_print` go too. The native
panels open as sheets of the calling window.

## Changed: `MaintenanceState`

```ts
type MaintenanceState = {
  active: boolean;
  restart_required: boolean; // only a restart of Harvey can end the maintenance; `active` is then true
};
```

The answer of `maintenance_status` and the payload of `maintenance_changed`. `restart_required` is `true` after a commit,
successful or not, whose maintenance could not be ended, until Harvey quits. Say « Rouvrez Harvey pour terminer ».
Every other command answers `Maintenance` until then.

## Events (every window, no payload)

| Event | When | What to do |
| --- | --- | --- |
| `backup_changed` | an attempt started; a folder was chosen; a key was confirmed, imported or replaced | read `backup_status`, `onboarding_state` and the dashboard again, and `backup_list` in the settings window |
| `backup_restored` | a commit succeeded and its maintenance ended, just before `maintenance_changed { active: false }` | main window: start afresh, then the toast |

`backup_finished` (#63) still tells the end of an attempt: read the dashboard again too. A cancelled panel or a refused command emits no
`backup_changed`.

What every window hears of a commit, always in this order (`true` is `maintenance_changed { active: true }`):

| The commit | Events |
| --- | --- |
| succeeded | `true`, `backup_restored`, `false`, wildcard `entity_changed` |
| failed under the lock | `true`, `false`, wildcard `entity_changed` |
| succeeded or failed, but the maintenance could not be ended | `true`, then `maintenance_changed { active: true, restart_required: true }`; never `backup_restored` or `false` |
| refused before the lock | none |

At `backup_restored` the database already answers: a query sent on it reads the restored content. In the third case, a commit
that replaced the content still returns `null`.

## Restore and the settings window

When the settings window closes, Rust does what `backup_restore_cancel` does: a running prepare stops and a prepared copy is
deleted. A commit goes on. A prepare that ends with the window already closed is `Conflict { backup.restore_cancelled }`.

## Onboarding

- `OnboardingStep` `backup` is available, with `settings_section: "backup"`.
- Payloads: `complete` and `skip`. No new variant: the folder and the key are saved by their own commands.
- Satisfied when a folder is set **and** the recovery key is confirmed. `complete` without both is recorded as `skipped`.
- These two facts live on the device, not in the database. The app passes them to the service, as it does for FileVault,
  without touching the folder.
- `reminder` lists `backup` only when a folder is set and the key is not confirmed. « Masquer » used while no folder is
  set does not hide it.
- `OnboardingState` gets no backup field: the step reads `main__backup_status`.

## Dashboard

```ts
type BackupSection = {
  alert: DashboardBackupAlert | null; // BackupAlert without "folder_unreachable": the folder is not looked at
  last_success_at: string | null;
  last_attempt_failed: boolean;
  recovery_key_saved: boolean;
  encrypted: boolean; // always true
};
DashboardCards.backup: BackupSection | null; // null in the app only when the section failed
```

- `harvey-core` builds without its `backup` feature in the MCP server: the type lives in `dashboard`, and the app gives the
  facts to `DashboardService`. A failure to gather them lists `backup` in `Dashboard.failed`; `storage`, `maintenance`
  and `schema_mismatch` fail the whole call, as for any section.
- The chip shows this section, and `folder_unreachable` when the shared `backup_status` query says so.

## UI side

- One query, `["backup", "status"]`, in both windows, with the refresh rules of spec decision 6.
- `["backup", "list"]` in the settings window only.
- The answer of `backup_recovery_key_export("display")` is never in a query or a mutation cache.

## Error keys that need a French message

Every `BackupFailure` of #63, the errors of `backup_pick_folder`, the recovery key errors of #62, the restore errors of
#65, and `backup.key_present`.
