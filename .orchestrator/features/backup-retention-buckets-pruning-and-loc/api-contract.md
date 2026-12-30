# API contract: backup retention (#64)

No new command, event or status field. #66 is the reader of this page.

## Settings

Through `settings_get` / `settings_update`; whole numbers. Out of range →
`Validation { <key>, settings.invalid_value }`.

| Key | Default | Range |
| --- | --- | --- |
| `backup.retention.all_hours` | 48 | 1 to 8760 |
| `backup.retention.daily_days` | 30 | 1 to 3650 |
| `backup.retention.monthly_months` | 12 | 1 to 120 |

A change deletes nothing by itself. It applies after the next verified backup, which may then delete many files at once:
say so when the user lowers a value.

## Behaviour that a screen sees

- **Pruning frozen** ⇔ `backup_status.live_db_integrity === "failed"`.
- `backup_finished` comes after the pruning, so `backup_list` is then up to date. An `ok` outcome does not say whether
  anything was pruned.
- `backup_list` files with `verified: false` are never deleted by Harvey: another Mac's, or older than a lost log.
- With no folder, Harvey still keeps local copies, but `backup_status` does not change: `folder_state: "not_set"`,
  `last_success_at` and `next_scheduled_at` `null`. Keep the "no folder" warning: a local copy does not survive the loss
  of the Mac.
- `backup_now` right after the first folder choice may wait for a local copy to end. It does not answer `Conflict` for it.

## Recovery key

This Mac may have an active key before any setup screen was shown, made by a local copy. `recovery_key_saved_at` is then
`null`. A recovery key imported at that point becomes the active key, already marked as saved.

## Local copies

In `<data dir>/snapshots/`; not in `backup_list`. Restoring one goes through #65's file panel
(`backup_restore_pick_file`, then `backup_restore_prepare`). The code refuses neither the folder nor an older schema: a test
restores a `pre-migration-…` file through the token of a picked path. The Finder hides the folder, so the user types its path
with ⇧⌘G in the panel; that step is in `docs/manual-checklist.md`, to check on a real Mac. `docs/database.md` (Local copies,
Going back by hand) says where the files are.

An update of the database keeps a copy first. When that copy fails, a refused Keychain prompt included, `app_ready` answers
`migration_failed`, as for a failed update.
