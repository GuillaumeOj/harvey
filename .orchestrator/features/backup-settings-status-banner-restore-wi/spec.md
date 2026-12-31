# Backup settings, status banner, restore wizard and onboarding step (#66)

Spec refs: FR-120, FR-130, FR-131, FR-133, FR-134, FR-136, FR-137, FR-139, FR-141, FR-150, §6.8, §6.10, §10, NFR-02.
Companion files: [`api-contract.md`](api-contract.md) (commands, types, events) and [`ux-brief.md`](ux-brief.md).
The integration branch starts at `d2638b3f`, which has everything this depends on: #42, #45, #46, #62, #63, #64, #65, #67.

## Goal

The lawyer sets up, watches and uses the backups without knowing how they work: choose a folder and save the recovery
key (onboarding or Réglages), be warned in the main window when something is wrong, and restore through a guided wizard.

## What is there, and what is missing

The engine is complete: status, list, backup now, folder panel, recovery key, retention, prepare / commit. No screen
uses it, and `Backup.tsx` shows only the export. Missing on the Rust side: the same commands for the main window, a way
to open the folder panel outside iCloud Drive, a printing command, a way out when the key is lost, events that keep the
two windows in step, the onboarding step and the dashboard section.

## Design first

`ux` writes `design/backup-ux.md` from `ux-brief.md`, then `ui` builds the frames in the shared **Harvey.figcraft** and
exports PNGs under `design/`. I check them, **you validate them**, and only then does the first front task start. The
back tasks do not wait for the design.

## Where this spec differs from the issue

| Issue | Decision | Why |
| --- | --- | --- |
| Dashboard **card** « Sauvegarde » | A **status chip** at the top of the dashboard, which opens Réglages › Sauvegarde | You asked for it when you reviewed the #45 dashboard: « Sauvegarde » must not be a big card. The #45 design already has the chip. |
| Banner when the last success is older than 48 h | Same, except when nothing changed since | A backup is skipped when no data changed, so its date gets old while it is still complete. |
| Not in the issue | A **« Créer une nouvelle clé »** action when the key is gone from the Keychain | #62 left it to this issue. Without it, a user who lost both the key and the recovery key could never back up again. |

## Decisions

### Status and warnings

1. **Rust decides what is wrong.** `BackupStatus` gains `alert`, computed in `harvey-core` with the `Clock`, so that both
   windows and the dashboard agree. One value, the most serious first: `integrity_failed`, `folder_not_set`,
   `folder_unreachable`, `stale`, or `null`.
2. **`stale`**: more than 48 h since the data was last known to be backed up. That is the last
   attempt that ended as `ok` or `skipped_no_change`. With no success ever, it is `stale` as soon as an attempt failed.
3. **No flash on Monday morning.** When the app starts or the Mac wakes with a backup due, that backup gets 5 minutes to
   end before `stale` shows.
4. **Main-window banner**, at the top of the content area on every page, driven by `alert`. It cannot be dismissed: it
   leaves when the cause is gone. Its actions are « Sauvegarder maintenant » and « Ouvrir les réglages », as they fit the
   variant (`ux-brief.md`). It is hidden during onboarding and in the editor's focus mode.
5. **Onboarding reminder**: while no folder is set, the banner already says so, and the dashboard's « Terminer la
   configuration » does not repeat it. Once a folder is set and the key is not confirmed, the reminder lists the step.
6. **Status refresh**: on `backup_finished`, `backup_changed`, `maintenance_changed` and window focus, and every 5
   minutes while the window is visible, since nothing announces an unplugged disk.
7. **Toasts**, main window only: a failed backup, with « Voir les détails » (opens Réglages › Sauvegarde), and a completed
   restore. No failure toast for what the banner already shows, such as an unreachable folder: it would come back
   every 4 h.
8. Every place that shows the status says « chiffré ». Only the folder's own name and its location type are shown
   (iCloud Drive / Disque local / Disque externe), never a path.

### Folder

9. **Two equal options**, in onboarding and in Réglages: iCloud Drive, and another folder on this Mac or an external
   disk. Both open the native panel; `backup_pick_folder(location)` says where. Without iCloud Drive on this Mac
   (`icloud_available: false`), that option is disabled and says why.
10. A folder that was just chosen gets a backup at once, in the background. This is the real write test, and it is what
    triggers the macOS iCloud access prompt (§6.8). The key screen does not wait for it.
11. Changing the folder moves nothing: the old backups stay where they are, and the UI says so.

### Recovery key

12. One flow component, used in onboarding and in a dialog of Réglages: show the key, print it, save it to a file, tick
    « J'ai conservé ma clé de secours », confirm. Until then the status is « Clé de secours non confirmée ». After it, Rust
    refuses to show the key again; saving it to a file stays possible.
13. The key text lives in the state of that component only: never in the query cache, a store, a log or a toast. It is
    dropped when the flow closes.
14. **Printing**: `window_print`, a small Rust command that opens the macOS print panel for the calling window. The page
    prints the recovery sheet alone, through print CSS. No `core:webview` permission is added to a capability.
15. **Lost key** (`backup_key_replace`): Rust creates a new key only when the active one is missing, never when the
    Keychain refused access. The screen cannot tell the two apart beforehand, so it offers the action in both cases and
    then shows why it was refused. The first choice is to enter the recovery key. Creating a new key needs a confirmation
    which says that the older backups will still need the old recovery key. The new key then goes through the flow of
    decision 12.

### Settings › Sauvegarde

16. Groups, in an order that `ux` settles: status and « Sauvegarder maintenant », folder, schedule, retention, encryption
    and recovery key, backups with « Restaurer… », then the #67 export block, unchanged and last.
17. Interval and retention use the settings registry (`backup.interval_hours`, `backup.retention.*`), validated against
    the ranges of the contract. Lowering a retention value needs a confirmation, because the next backup may delete many
    old files at once.
18. The list has its own error state: when the folder is unreachable, the rest of the section still works.

### Restore wizard

19. A modal flow in the settings window, written as a reducer without React so that every transition is tested: choose →
    prepare (download, decrypt, check, migrate) → recovery key if needed → preview → confirm → restoring → done, plus
    errors. Cancelling calls `backup_restore_cancel`. It works with no folder set, through « Choisir un fichier… ».
20. The preview shows the date, the versions, French names for the counted tables (technical ones are left out), and the
    `warnings`. #99 and #108 fill those later: M1 always gets an empty list, but their display is built and tested now.
21. The prepared copy is not encrypted. Closing the settings window therefore cancels a running or prepared restore. A
    commit always goes on to its end.
22. The done screen has a slot where #108 will register its calendar proposal. It is empty in M1.
23. **Main window during a restore**: a blocking « Restauration en cours… » screen from `maintenance_changed`, or from
    `main__maintenance_status` when the window opens in the middle.
24. **After a restore** (`backup_restored`), the main window starts afresh on the restored data: empty query cache, back
    to the dashboard, then the toast. Open editors drop their pending text **without saving it**: otherwise text typed
    after the backup could be written into the restored database. So `backup_restored` comes **before** the end of the
    maintenance, and autosaves wait from its start to its end: they resume, text intact, only if the restore failed.

### Onboarding step

25. `backup` becomes available in the #46 registry, between the profile and the end. Two screens: the folder, then the
    key. It is complete when a folder is set **and** the key is confirmed. Anything less is recorded as skipped.
26. Users who already finished onboarding get the step once, through the « Nouvelles étapes » prompt of #46.
27. The step has a discreet link for a user who already has Harvey backups (new Mac): it opens Réglages › Sauvegarde, where
    the wizard is.

### Commands and capabilities

28. A command stays in exactly one capability file. The main window gets `main__…` wrappers (the WS3 convention) for what
    the onboarding step and the banner need. The restore, the list and the key import stay in the settings window only.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | ux | UX spec `design/backup-ux.md`: flows, states, French copy, i18n keys | — |
| 2 | ui | Frames: Réglages › Sauvegarde, recovery key flow and printed sheet, onboarding step | 1 |
| 3 | ui | Frames: banner, dashboard chip, toasts, restore wizard, « Restauration en cours… » | 2 |
| 4 | back | Status `alert`, folder location, key replacement, printing, events, `main__…` wrappers, bindings, SPEC §10 (opus) | — |
| 5 | back | Onboarding step `backup` and dashboard `backup` section, docs | 4 |
| 6 | front | Shared status query; main window: banner, chip, toasts, maintenance screen, fresh start after a restore (opus) | 3, 5 |
| 7 | front | Réglages › Sauvegarde and the recovery key flow with its printed sheet | 6 |
| 8 | front | Onboarding step, with the e2e onboarding helper | 7 |
| 9 | front | Restore wizard (opus) | 7 |
| 10 | ui | Review of the built screens against the frames | 8, 9 |

Front tasks run one after the other, on one node, once you have validated the design.

Ownership: `back` owns `crates/**`, `docs/**`, `Cargo.*` and the generated `ui/src/bindings.ts`; `front` owns the rest of
`ui/**` and `e2e/**`; `ux` and `ui` write only under this folder's `design/`. One exception: `ui` may update
`docs/design-file.md` and `scripts/check-design-file{,.test}.ts`.

## Acceptance criteria

- The design is produced in Harvey.figcraft and validated before task 6 starts.
- Réglages › Sauvegarde shows status, folder, schedule, retention, recovery key, list, « Sauvegarder maintenant » and
  « Restaurer… », next to the export.
- The onboarding step covers folder, key and confirmation. Skipping it leaves the banner until a folder is set.
- The banner covers no folder, unreachable folder, older than 48 h and failed integrity check.
- The wizard covers choose, download, key, preview with warnings, confirm, progress, done and every error of the #65
  contract.
- The dashboard shows the « Sauvegarde » chip.
- Every command is in exactly one capability. No path, key or client data in a log, an error or an event.

## Tests

- **Rust**: `alert` with `FakeClock` (each value, their order, exactly 48 h, skipped attempts, launch and wake, no success
  ever); folder location; key replacement refused unless the key is missing; restore cancelled when the settings window
  closes; events; the onboarding step (order, payload, folder without key, reminder rule, new steps); the dashboard
  section; the capability test on the real files.
- **Vitest**, IPC and events mocked: every status and banner state; onboarding (set, skip, key confirmed); key flow (key
  gone from the DOM and never in the query cache); interval and retention validation; every transition of the wizard,
  with wrong key, newer version, expiry and cancel; the fresh start after a restore, with an editor that has unsaved text.
- Coverage: core and UI ≥ 90 %, `harvey-app` ≥ 70 %. CI green.
- **By hand on a Mac** (`docs/manual-checklist.md`, rewritten to use the screens): panels, iCloud prompt, printing, a disk
  unplugged, a restore from an evicted file, a second Mac with the recovery key.

## Out of scope

- Export (#67, done), engine changes beyond the contract, invoice warnings (#99), calendar after a restore (#108), E2E
  paths 1 and 8 (#68).
- Local safety copies in the list: they stay reachable through « Choisir un fichier… ».

## Risks

- **#58 (persons and companies screens) runs in parallel** and touches the shell, the kit and the French catalog. I bring
  `main` in before the pull request and have the result tested again.
- **Printing a WKWebView** cannot be tested in CI or in the sandbox. If the print CSS does not hold on a real Mac, the
  fallback is a print view built in Rust.
