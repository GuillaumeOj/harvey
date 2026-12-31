# Backup retention, pruning and local safety copies (#64)

Spec refs: FR-134, FR-135, FR-139 (pruning frozen), §6.5, §6.9.3, NFR-02, NFR-03, ADR-007. Builds on #63 (backup log,
`BackupRunner`, `Destination`), #62 (`snapshot_encrypted`), #32 and #35 (migration and maintenance hooks) and #65 (safety
copy writer, startup under the maintenance lock), all merged.

## Goal

The backup folder keeps a useful history and stops growing. Harvey also keeps a few encrypted copies on the Mac itself,
whatever happens to the folder, and always one from before each database update.

**No screen in this issue**: the settings UI and the banner are #66. So there is no task for `ux`, `ui` or `front`; the
only change under `ui/` is the generated `bindings.ts`.

## Where this departs from the issue

| Issue | Decision | Why |
| --- | --- | --- |
| "File names are the source of timestamps" | The date comes from the **backup log** (`created_at`). The name only says that a file is Harvey's. | ADR-007 says so. Names are in local time: ambiguous when the clock goes back in October, and wrong after a trip. |
| Unverified files are never a bucket's representative (their deletion is not settled) | They are also **never deleted**. | "Verified" is known from this Mac's log only. If that log were lost, or the folder shared with another Mac, the next backup would delete the whole history. |
| Regular local copy "after each successful backup" | Whenever the data changed since the last local copy, **even if the folder is missing, unreachable or refuses the file**. | That is when a local copy matters. And three copies of the same state would be worth one. |

## Decisions

### What to keep (`harvey-backup::retention`)

1. `plan_prune(backups, now, time_zone, policy) -> PrunePlan { keep, delete }`: pure, no clock, no file access.
   `BackupMeta { name, created_at, verified }`. `verified`: this Mac's log knows the file as written and read back, and
   its size is still the logged one.
2. A file is kept if any of these is true; everything else is deleted:
   - it is not verified;
   - its date is in the future;
   - it is at most `all_hours` old, in elapsed time (a DST change does not shift it);
   - it is the newest verified backup of its **local day**, and that day is today or one of the `daily_days` before;
   - it is the newest verified backup of its **local month**, and that month is this one or one of the `monthly_months`
     before.
   A backup made while the live database was damaged (`live_db: failed` in the log) may lack data. It never takes the
   place of a sound one: each day and each month keeps its newest sound backup **and** its newest doubtful one.
3. Equal dates: the greater name is the newer. Days and months use the Mac's current time zone.
4. Settings, `Shared` and `Ui`, whole numbers. Out of range → `Validation { <key>, settings.invalid_value }`.

   | Key | Default | Range |
   | --- | --- | --- |
   | `backup.retention.all_hours` | 48 | 1 to 8 760 |
   | `backup.retention.daily_days` | 30 | 1 to 3 650 |
   | `backup.retention.monthly_months` | 12 | 1 to 120 |

   A restore keeps the three values of the live database: with the older ones of the restored database, the next backup
   could delete history that the user chose to keep. A value never set in the live database (no row, as on a new Mac)
   leaves the restored one, which is then the user's only choice. So does one that cannot be read: the restore goes on.

   The registry allows `domain.name` keys only. The implementer extends its key rule to a third part rather than
   renaming the keys of the issue.

### Deleting

5. Pruning is the last step of an attempt that ended `ok`, before `backup_finished` and still under the one-at-a-time
   slot. There is no other caller, so it can never follow a failed or a skipped attempt.
6. It is skipped, and nothing is deleted, when: this attempt found the **live database damaged**; the three settings
   cannot be read (no guess before a deletion); the folder does not answer; a new listing does not show the backup just
   written, verified; or a restore is preparing a backup, which may be one of the old ones.
7. `Destination::delete` runs in one coordinated write of the folder. For each file it checks again: exact Harvey name,
   regular file (no link), same size. Then it deletes. It never downloads an evicted iCloud file. One failure does not
   stop the others; the next backup tries again.
8. A failed or skipped pruning **never changes the backup's outcome**.
9. In the backup log, the entry of a deleted file stays, with `pruned_at`. It then counts among the entries without a
   file, of which the last 200 are kept. App logs hold counts only.
10. "Frozen" needs no new flag: it is exactly `backup_status.live_db_integrity = "failed"`.

### Local safety copies (`<data dir>/snapshots/`, 0700, files 0600)

| File | Written | Deleted |
| --- | --- | --- |
| `Harvey-YYYYMMDD-HHMMSS[-n].harvey-backup` | when the data changed since the last one | all but the 3 newest sound ones and the newest doubtful one |
| `pre-migration-v<from>-to-v<to>-YYYYMMDD-HHMMSS[-n].harvey-backup` | before each migration | never |
| `pre-restore-YYYYMMDD-HHMMSS[-n].harvey-backup` | before each restore (#65) | never |

11. Same format and key as the backups, written with #65's writer. A file gets its name only when it is complete, and
    none is ever replaced.
12. **One snapshot serves both.** An attempt makes the encrypted snapshot, stores the local copy, then writes to the
    folder. If the folder fails, the outcome is still that failure, but the local copy is there.
13. "Changed" is the rule of #63: database generation, last `change_log` id, key, and the file still being there. The last
    local copy is recorded in `backup-log.json`. When the folder's backup is current but the local copy is not, only the
    local copy is made and the outcome stays `skipped_no_change`.
14. **No folder set**: a local copy only, at the same times (launch if the last one is over 24 h old, every N hours, on
    quit). It is not a backup: no log entry, no event, `in_progress` stays false, `next_scheduled_at` stays `null`.
    `backup_now` waits for it instead of answering `Conflict`.
15. Rotation runs after a new copy is in place. It touches exact `Harvey-…` names only, never deletes the copy just
    written, and is **frozen with the pruning** when the live database is damaged. "Newest" goes by the date of the file:
    names are in local time. As in decision 2, a copy made while the live database was damaged is **doubtful** and never
    takes a sound one's place: once the database is repaired, the 3 newest sound copies and the newest doubtful one stay.
    A copy that the log says nothing about counts as sound.
16. A local copy that fails (full disk) is a warning in the logs, never a failed backup.

### Before a migration

17. The hook runs under the maintenance lock. If the snapshot fails, the schema is not touched and Harvey does not start
    (existing « Mise à jour impossible » screen). From version 0 there is nothing to save.
18. **Missing key** (item gone from the Keychain, or several and none active): the app cannot ask for the recovery key
    before it starts, so refusing would lock the user out. The snapshot then uses another stored key, or a new one that is
    stored but not made active. This Mac can open it. Every other backup keeps today's rule.
19. **Refused or locked Keychain**: the start fails, and the next launch asks again. The key may be there: no way around.

### Recovery key import (changes a rule of #65)

20. #65 makes an imported key active only when the Mac has none. With decision 14, a new Mac has one 30 s after its first
    launch, so a user who restores with their recovery key would end up with a second key to save. New rule: the imported
    key also becomes active when the current one was **never confirmed as saved**. The old one stays in the Keychain and
    still opens its copies. This holds even if folder backups were already made with the old key: on a new Mac the user
    chooses the folder before they can restore from it, and a first backup may run in between.

## Known limits

- After a lost log, or in a folder shared with another Mac, the files this Mac does not know stay until deleted by hand.
- A Mac clock wrongly set years ahead during a backup makes the older backups look expired. The newest is kept, and so are
  the local copies.
- Each start whose migration fails adds one pre-migration copy.
- After a clock wrongly set ahead, up to two local copies dated in the future keep their places. Only the newest real one
  stays beside them.
- Folder backups made with a key that was never saved, then replaced by an import, can only be opened on this Mac. The
  next backup uses the imported key.
- A stored retention value that is not valid (edited by hand) keeps the pruning off, and saving the default does not
  replace it: only another value does. It comes from the general settings write, outside this issue.
- While the live database is damaged, the rotation is frozen: `snapshots/` grows with each changed state until the database
  is repaired.
- A pruning on a slow folder holds the slot. A quit at that moment may run out of its 8 s before its own backup: the last
  edits are then missing from the folder until the next backup, not from this Mac.
- A quit that runs out of its 8 s during the final read-back leaves a complete backup that the log does not know (write
  order of #63). It is shown as not verified and never deleted.
- A restore that starts once the deletion has begun may find its file gone (`not_found`). Nothing has changed yet, and the
  user picks another backup.
- If a volume stops answering during the pruning, `in_progress` stays true, as during a write (#63).

## Tests

- **`plan_prune`, proptest**: the newest verified backup of every day and month in range is kept; nothing within
  `all_hours`, in the future or unverified is deleted; an unverified file never takes a verified one's place; `keep` and
  `delete` split the input; a doubtful backup never takes a sound one's place; pruning twice deletes nothing more, also as
  time goes on.
- **`plan_prune`, tables** with `FakeClock`: both DST changes, 23:59 and 00:00, end of month, February, year change, the
  exact limits, another time zone, policy at 1 / 1 / 1.
- **Deleting**, temp folder: foreign files, near-miss names, links, folders, partials and resized files untouched; failed
  and skipped attempts, damaged live database, unreadable settings, folder gone → nothing deleted; one refused deletion;
  outcome stays `ok`; lost log → nothing deleted.
- **Local copies**: no folder, folder unreachable, write refused, unchanged, file deleted, rotation, frozen, clock set
  back, sound copies kept after a repair, full disk; the other names survive rotation; `backup_now` during a local copy; modes; each copy opens again.
- **Migration**, through `boot`: from each older schema, the copy exists, opens and has the old version; a failed copy
  leaves the schema untouched; missing key → starts; refused key → does not; the copy survives later backups.
- **Import**: active key saved, never saved, none.
- **No leak**: no path or file name in logs, `Debug`, errors or events. Coverage: `harvey-backup`, `harvey-core` ≥ 90 %,
  `harvey-app` ≥ 70 %.

## Tasks (all `back`, in this order)

| # | Task | Depends on | Model |
| --- | --- | --- | --- |
| 1 | `harvey-backup`: `plan_prune`, `Destination::delete`, `pruned_at` in the log | — | opus |
| 2 | `harvey-core`: the three settings, pruning after a verified backup; bindings; ADR-007 and database docs | 1 | opus |
| 3 | Local copies: rotation, runner with no or a failing folder, import rule | 2 | opus |
| 4 | Pre-migration copy: hook, key fallback, startup wiring; architecture docs, SPEC, manual checklist | 3 | opus |

#65 was merged on `main` before the tasks started. Tasks 3 and 4 were checked against its code: `save_in_snapshots` is the
writer to reuse, and `migrate_and_recover` in `startup.rs` is where the hook goes.

## To check on a real Mac (steps go in `docs/manual-checklist.md`)

1. In an iCloud Drive folder, an old backup that is **evicted** is pruned without being downloaded first.
2. No folder set: edit, quit with ⌘Q, and a copy is in `snapshots/`.

## Out of scope

Retention UI and banner (#66); restore (#65); showing the local copies in `backup_list`; exporting or deleting them from
the app.
