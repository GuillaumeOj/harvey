# Backup destination writer and scheduler (#63)

Spec refs: FR-129, FR-130 (folder suggestion), FR-132, FR-133, FR-139 (status data), FR-142, §6.4, §6.5, §6.8, §10,
NFR-02, ADR-007. Builds on #62 (`BackupService::snapshot_encrypted`), #37 (settings) and #47 (`OnQuitHooks`), all merged.

## Goal

Harvey.app writes encrypted backups to a folder the user chose, so that a half-written file never looks like a backup,
and does it by itself: every few hours, on quit, and at launch when the last one is old. #64 (retention), #65 (restore)
and #66 (screens) build on this.

**No screen in this issue**: the settings section, banner, onboarding step and French messages are #66, which is
`needs-design`. So there is no task for `ux`, `ui` or `front`. The only change under `ui/` is the generated
`bindings.ts`. The folder picker is the system's own panel.

## Where the issue, the ADR and the code disagree

| Text | Decision |
| --- | --- |
| Temp name: `.Harvey-<uuid>.partial` (issue) or `.harvey-backup-<random>.tmp` (ADR-007) | The issue's. ADR-007 is corrected. |
| "`max(change_log.id)` unchanged" | Not enough. After a restore the id goes back and can reach the same number again with other data. Compare the pair **(database generation, last id)**; the generation grows at each restore. |
| Skipped when nothing changed since the last successful backup | Also requires that this backup is **still in the current folder**. Otherwise choosing a new folder, or deleting the files, would leave the folder empty until the next edit. |
| Settings key `backup.folder_bookmark` (#37's table) | `backup.folder`: path and bookmark together, `Device`, `Internal`. |
| `backup_status` fields | The issue's, plus what #66 needs and only Rust knows: `in_progress`, `folder` (name and kind, never the path), `recovery_key_saved_at` (promised by #62's contract). |

## Decisions

### Folder

1. **Picker**: `NSOpenPanel` as a sheet, from Rust, one folder, « New Folder » allowed. It opens in the current folder if
   reachable, else in `iCloud Drive/Harvey Backups` if it exists, else in iCloud Drive, else where macOS decides.
2. **"Create on choice if missing"**: choosing the **root of iCloud Drive** means its `Harvey Backups` subfolder, created
   then. Nothing is created before the user confirms. Any other folder is used as chosen.
3. **Refused**: a folder that is, or is inside, the data container or the local settings directory (symlinks resolved)
   → `backup.folder_in_container`; in a Trash → `backup.folder_in_trash`; where a test file cannot be created and
   deleted → `backup.folder_not_writable`. A refusal keeps the previous folder. The test write also brings up the iCloud
   Drive prompt while the user is there to answer it.
4. **Bookmark**: a regular one (ADR-001: no sandbox), so the folder is found again after a rename or a move. Resolved
   without UI and without mounting; if that fails, the stored path is used. The checks of decision 3 run again on the
   result: a folder moved to the Trash is `unreachable`, not followed.
5. **The folder is never created again by a backup.** Missing means `unreachable`. Otherwise an unplugged disk would get
   a look-alike folder on the internal disk.
6. **Health**: `ok` when it exists, is a directory and is writable; `unreachable` for anything else, read-only included
   (the last attempt's key says more). The status only reads, it never writes a test file. The check has 5 s, since a
   dead network volume can block forever; while one is stuck, no second one starts and the answer is `unreachable`.
7. **Free space** is checked before writing, against the size of the encrypted file. An unknown answer does not stop the
   backup: a full disk is then caught by the write.

### Writing one file (`harvey-backup::destination`)

8. In this order, inside one coordinated write (`NSFileCoordinator`; a direct call in the fake):
   1. delete the leftovers: regular files named exactly `.Harvey-<uuid>.partial`, nothing else;
   2. copy the encrypted file to `.Harvey-<uuid>.partial`, mode 0600, then `fsync` it;
   3. rename to `Harvey-YYYYMMDD-HHMMSS.harvey-backup`, the snapshot's `created_at` in local time. The rename is
      exclusive: if the name exists, try `-2`, `-3`, … On a volume without exclusive rename, check, then rename;
   4. `fsync` the folder;
   5. read the file again: size and SHA-256 must equal those of #62's `EncryptedBackup`. Then it is **verified**.
9. A failure at any step deletes the partial. A failed verification deletes the new file too: it is damaged, and it has
   the name of a good one.
10. `fsync` is `F_FULLFSYNC` on macOS, which network shares refuse: "not supported" is let through, as
    `save_panel.rs` does today. That helper moves to `harvey-backup` and both use it.
11. Coordination waits for other programs, iCloud included. After 60 s it is cancelled → `backup.destination_busy`.

### Backup log

12. `DataDir::backup_log()` = `<data dir>/backup-log.json`, 0600, written to a temp file then renamed, `version: 1`. It is
    outside the database, so a restore does not touch it. An unreadable file is moved aside, as `local.json` is, and a new
    one starts. **A log that cannot be written never fails a backup**: warning only.
13. One entry per attempt: trigger, `started_at`, `finished_at` (UTC), outcome (`ok`, `skipped_no_change`,
    `failed:<key>`), and for a file its name, `created_at`, key id, size, SHA-256 and `verified`; `last_change_log_id`,
    database generation, and the live database's integrity when it was checked. No path and no folder name.
14. The entry is written **when the attempt starts** and completed at its end. One left open by a crash or a cut-off quit
    reads as `failed:backup.interrupted` at the next launch.
15. Size: entries with a file are kept (#64 removes them with the files it prunes); of the others, the last 200.

### When a backup runs (`harvey-core::backup::BackupScheduler`)

16. A pure state machine over the wall clock. The app asks it « is one due? » **every 60 s**: one long timer would not
    count the time the Mac sleeps.

    | Trigger | Rule | Skipped if unchanged |
    | --- | --- | --- |
    | `launch` | 30 s after startup, if there is no successful backup or the last one is more than 24 h old | yes |
    | `interval` | N hours after the later of: this launch, the end of the last attempt of any kind | yes |
    | `quit` | the on-quit hook, 8 s at most | yes |
    | `manual` | `backup_now` | **no** |

    - After a sleep across several intervals: one backup, not several.
    - Clock set back: if the last attempt is in the future, the interval counts again from now, and a "future" success
      counts as old at launch. Never blocked, never in a loop.
    - A failed attempt waits for the next interval like the others: no quick retry.
    - No folder: nothing runs, nothing is logged, `next_scheduled_at` is `null`.
17. Setting **`backup.interval_hours`**: `Shared`, `Ui`, default 4, from 1 to 168. A change applies within a minute.
18. **One at a time.** `backup_now` during a backup → `Conflict { backup.in_progress }`. A scheduled trigger is dropped.
    Quit waits for the running one within its 8 s, then backs up what changed since, if there is time left.
19. An attempt runs to its end even if the caller goes away (settings window closed). On quit, the process may end at any
    moment: decision 8 leaves at worst a partial, removed next time.
20. **The key**: the first backup creates it if there is none (#62's `ensure_key`). It works before the recovery key is
    saved: a backup this Mac can open is better than none, and `recovery_key_saved_at` lets #66 insist. A missing or
    refused key → `failed:backup.key_unavailable`.
21. `live_db_integrity` comes from the last attempt that checked: `failed` also when the copy itself was corrupt.
    `unknown` when none did, or after a restore. The backup is still made when only the live file is bad (#62).

### Commands and event (details in `api-contract.md`)

22. `backup_status`, `backup_now`, `backup_list`, `backup_pick_folder`, in `capabilities/settings.json` only. #66 adds the
    `main__…` wrappers its banner and onboarding need.
23. `backup_list` reads the folder, not the log: it also shows files from a lost log or another Mac. Only exact
    `Harvey-YYYYMMDD-HHMMSS[-n].harvey-backup` names. The `id` is the file name, checked again by that parser when it
    comes back (#65), so it can never lead to another path. It never downloads an evicted file.
24. Event `backup_finished { outcome }` after **every** attempt, skipped ones included, so an open screen can refresh.
25. Logs contain trigger, outcome, duration. Never a path, folder name or file name.
26. Only `Source::App` may call this; anyone else gets `PermissionDenied`.

### Where the code goes

`harvey-backup`: destination, file coordination, bookmark, volume and iCloud facts (macOS and fake), log file.
`harvey-core::backup` (feature `backup`): settings, scheduler, the attempt, status and list; no direct file access.
`harvey-app`: panel, commands, event, the 60 s loop, the on-quit hook. No new crate; only more features of the pinned
`objc2-*` ones.

## Tests

- **Destination**, temp folder: stop between write and rename (no valid-looking file, partial removed next time); foreign
  and near-miss names untouched; collisions `-2`, `-3`, never an overwrite; missing, read-only and full folder; a file
  altered before verification; coordination timeout; container, symlink and Trash refusals.
- **Scheduler**, `FakeClock`: every row and bullet of decision 16, DST change, interval changed while running.
- **Attempt**, fake key store and temp database: skip, restore with the same id but another generation, file deleted,
  folder changed, `backup_now` always writes, two at once, quit during a backup, interrupted entry, caller dropped. A
  written backup opens again with `open_backup`.
- **macOS**: real coordinator, bookmark after a rename, volume facts.
- **No leak**: folder path and file names in no log, `Debug`, error or event.
- Capability, bindings and dependency guards. Coverage: `harvey-backup`, `harvey-core` ≥ 90 %, `harvey-app` ≥ 70 %.

## Tasks (all `back`, in this order)

| # | Task | Depends on | Model |
| --- | --- | --- | --- |
| 1 | `harvey-backup`: destination writer, names, listing, health, backup log, traits and fakes | — | opus |
| 2 | `harvey-backup` on macOS: file coordination with timeout, bookmark, free space, volume kind, iCloud state | 1 | opus |
| 3 | `harvey-core`: settings, scheduler, attempt, status and list | 1 | opus |
| 4 | `harvey-app`: folder panel, commands, event, loop, on-quit hook, wiring; SPEC, ADR-007, architecture, database docs and manual checklist | 2, 3 | opus |

One backend node and each task uses the previous one's API, so they run in sequence.

## What you will have to do

Before merging, on a real Mac (the sandbox cannot do it; the steps go in `docs/manual-checklist.md`). #66 brings the
buttons, so the commands are called from the settings window's web inspector in a dev build:

1. Choose iCloud Drive, back up, see the file in Finder and on iCloud.
2. Choose a folder on an external disk, back up, unplug it: the status says `unreachable` and no folder appears in its
   place.
3. Edit something and quit with ⌘Q, then through a logout: a new backup is there.

## Out of scope

Retention, pruning, local safety copies (#64); restore and iCloud download (#65); every screen, French message and
`main__` wrapper, a first backup right after choosing a folder (#66 calls `backup_now`); E2E (#68).
