# Manual checklist

What no automated test reaches (SPEC §11, « Manual »): run it on a real Mac before a release, and the sections a change
touches before its pull request is merged. Use a bundled production build in `/Applications` (the login item is
unavailable elsewhere), on macOS 14 and on the latest macOS.

## Login item

- [ ] First launch: Harvey appears in System Settings › General › Login Items, and Réglages › Démarrage shows the switch
  on.
- [ ] Restart the Mac: Harvey opens at login.
- [ ] Turn the switch off: Harvey leaves System Settings › General › Login Items. Relaunch Harvey: it stays off.
- [ ] Turn it on, then turn Harvey off in System Settings: Réglages › Démarrage shows that macOS waits for approval, its
  button opens the right System Settings pane, and the section updates when you come back after allowing it.
- [ ] A copy run from outside `/Applications`: the switch is disabled and says why.

## Menu bar

- [ ] The icon is sharp and legible on a light and on a dark menu bar, and while its menu is open.
- [ ] The menu reads « Ouvrir Harvey », « Réglages… », separator, « Quitter Harvey », and each item works with the main
  window visible, hidden, minimised, and with Réglages open.
- [ ] Close the main window (red button, then ⌘W): it disappears at once, the icon and the Dock icon stay.
- [ ] A Dock click and « Ouvrir Harvey » each bring it back as it was (page, text being typed).
- [ ] With the main window hidden, ⌘N, ⌘K and ⌘T show it and act.
- [ ] Close it in full screen: Harvey leaves full screen, then hides. No black Space is left. The same with ⌘W
  pressed twice in a row.
- [ ] In focus mode in full screen, leave focus mode and press ⌘W at once: same result.
- [ ] Hide Harvey with ⌘H, then « Ouvrir Harvey » in the menu bar menu: the window comes back in front.
- [ ] The same with « Réglages… », with Réglages open and with it closed: the settings window comes in front.
- [ ] Close Réglages with the main window hidden: Harvey keeps running.
- [ ] Startup failure (for example a database from a newer version) with Réglages open: closing the main window quits, and
  Harvey can be launched again.

## Settings: closing with unsaved changes

Needs « Réglages › Numérotation » with its guard (#72).

- [ ] Change the numbering format without saving, then close Réglages with the red button, then with ⌘W: the window
  stays, and the app asks to save, discard or cancel.
- [ ] « Annuler » keeps the window and what was typed. « Abandonner » closes it. « Enregistrer » saves, then closes it;
  open Réglages again: the new format is there.
- [ ] With nothing unsaved, the red button and ⌘W close Réglages at once.
- [ ] Move or resize Réglages, close it through the question, open it again: it comes back where it was.
- [ ] Prepare a restore in Réglages › Sauvegarde, then close the window: the restore is cancelled, as before.
- [ ] Quit Harvey (⌘Q) with unsaved changes: it quits without asking.

## Matters

- [ ] Copy a long text (about 50 pages, with headings) from Word or Pages, and paste it with ⌘V in the Résumé of a
  matter: all of it appears, in order, with its headings. Once « Enregistré » has shown, quit Harvey, open it again: the
  text is whole. (The e2e tests send the editor a paste event: they cannot press ⌘V or fill the clipboard.)

## Backup

Run them in Réglages › Sauvegarde (⌘,), in a dev build (`bun run dev`). Dev data only: never the production database.

- [ ] iCloud Drive: « iCloud Drive » opens a sheet on the settings window, in iCloud Drive, with a New Folder button
  and French text. Choose iCloud Drive itself: a `Harvey Backups` folder appears in it. Back up now: a
  `Harvey-YYYYMMDD-HHMMSS.harvey-backup` file is in the folder in Finder, and then on iCloud (icloud.com or another
  device). The screen shows the folder, the date of the backup, and the file in the list.
- [ ] Choosing another folder opens the sheet in the home folder, or in the current folder when it is not in iCloud Drive.
- [ ] Cancel the panel: the screen shows the same folder. While it is open, a second one, from the main window too, is
  refused with a message.
- [ ] External disk: choose a folder on it, back up, then eject and unplug the disk. The screen says that the folder cannot
  be reached, a backup fails with that reason, and no folder appears in its place in `/Volumes`. Plug it in again: a backup
  succeeds.
- [ ] Rename the chosen folder in Finder, then move it to another place: after each, the screen shows its new name and a
  backup goes into it. Move it to the Trash: it cannot be reached, and nothing is written there.
- [ ] With the main window and Réglages open, back up from one: both show that it runs, then its result.
- [ ] Leave the Mac asleep for more than 48 h after a backup, then wake it: no « stale » alert appears in the first 5
  minutes, and none after the scheduled backup.

Recovery key:

- [ ] Print it: the macOS print panel opens as a sheet, in French, on the window that asked, from Réglages and from the main
  window. The preview has the key, whole and readable, and nothing else of the screen. Cancelling changes nothing.
- [ ] Print it to a real printer or a PDF, then type the printed key in the restore on another Mac: it is accepted.
- [ ] Delete the backup key of the dev build in Keychain Access, then back up: it fails because of the key. Replace the key:
  the next backup succeeds and the screen asks to save the new key. A backup from before still opens with the old one.
- [ ] Refuse the access when macOS asks for the key, then try to replace it: refused, and Keychain Access shows no new key.

The backups themselves:

- [ ] Quit with ⌘Q after an edit (a contact, for example): a new backup file is in the folder. Relaunch, wait a minute and
  quit without an edit: no new file.
- [ ] The same edit, then log out from the Apple menu: a new file is there and the logout was not interrupted.

- [ ] iCloud Drive, an old backup is deleted without being downloaded: set `backup.retention.all_hours`, `daily_days` and
  `monthly_months` to 1, and make two backups on one day, with an edit before each. In Finder, choose « Supprimer le
  téléchargement » on the older one. At least an hour later, with the network off, edit and back up: it
  succeeds and the evicted file leaves the folder. Set the three values back.
- [ ] No folder set (a new `HARVEY_DATA_DIR` and `HARVEY_LOCAL_DIR`): edit, quit with ⌘Q, and a new `Harvey-…` file is in
  `<data dir>/snapshots/`. `<data dir>` is in [database.md](database.md#going-back-by-hand).
- [ ] First launch after an update that changes the schema, with data from the version before: a `pre-migration-v…` file is
  in `<data dir>/snapshots/`. If macOS asks for access to the key, refuse it: « Mise à jour impossible ». Launch again and
  allow it: Harvey opens with the same data.

## Prospects

- [ ] Prospects › Kanban: drag a card with a mouse, then with the trackpad, to a column out of view: the board scrolls at
  its edge, the card follows the pointer and stays in the column where it is released.

## Quitting

Do each step for all four: ⌘Q, « Quitter Harvey » in the menu bar menu, Dock › Quitter, and logging out from the Apple
menu.

- [ ] Type in an editor and quit within a second. Relaunch: the text is there.
- [ ] The same with the main window closed first. For the logout, also after it stayed hidden for 10 minutes.
- [ ] No Harvey process is left (Activity Monitor), and no crash report.

And:

- [ ] Logging out ends the session without a message that Harvey interrupted it.
- [ ] ⌘Q, then log out at once: the logout completes.
- [ ] Restart the Mac with Harvey open: it restarts without a message.
- [ ] When a change touches the quit sequence or an on-quit hook: on a throwaway local build, register a hook that sleeps
  9 seconds and then writes a file. After Dock › Quitter and after a logout the file exists and the logout completed. A
  second ⌘Q while the hook runs quits at once. Never commit that hook.

## Restore

Run it from Réglages › Sauvegarde. Do it on a test database: a restore replaces its content. `<data dir>` is in [database.md](database.md#going-back-by-hand).

Choosing the file and restoring:

- [ ] « Choisir un fichier… » opens a sheet on Réglages with « Choisissez la sauvegarde à restaurer. » and « Choisir ».
  A backup renamed to another extension can be chosen. Cancelling changes nothing.
- [ ] Restore it: the app shows the backup's content without a restart, `<data dir>/snapshots/` has a new
  `pre-restore-…` file, and `<data dir>/tmp/` is empty.
- [ ] Restore that `pre-restore-…` file: the content from before the first restore is back.
- [ ] In the panel, ⇧⌘G and the path of `<data dir>/snapshots/` reach the folder, which the Finder hides. The files can be
  chosen. Restore a `pre-migration-v…` file: the preview says that it will be updated, and the content from before the
  update is back.
- [ ] Restore a backup of the list: the content is the backup's. Within the next minutes the screen still shows the
  next backup at the interval of the settings.
- [ ] Type in a field of a person's page, then restore within a second from Réglages: both windows end on the restored
  data, and the typed text is not in it.
- [ ] Back up, delete a person for good, restore that backup: the person opens and can be edited, without a restart.
- [ ] Eject the disk of the backup folder with the list on screen, then choose a backup: an error about the folder, within a
  few seconds.

iCloud:

- [ ] A backup of the list whose local copy was removed: the same as below, without the panel.
- [ ] Evicted file: put a backup in iCloud Drive, remove its local copy (Finder › « Supprimer le téléchargement »), then
  choose it. The panel accepts it without downloading it; Harvey shows the download, without a percentage, then the
  preview.
- [ ] The same, then cancel during the download: the wizard comes back at once, and the next try works.
- [ ] The same with the network off: an error, not an endless wait.

Keychain and a second Mac:

- [ ] When macOS asks for access to the key at a restore, leave the prompt open: nothing is in maintenance yet (the
  lists still load). Refuse it: nothing changed.
- [ ] Second Mac with the recovery key: copy a backup to a Mac that never had this Harvey's key. The restore asks for
  the recovery key; a wrong one is refused; the right one restores. A backup made afterwards on that Mac opens with the
  same recovery key.

In the real windows (the design review rendered them in Chromium, not in WebKit):

- [ ] VoiceOver: Réglages › Sauvegarde, the recovery key, the onboarding step and a whole restore can be done without
  looking. Each step of the restore says its title, a long phase is said once, and the main window says that a restore runs.
- [ ] In both themes, and with « Réduire les animations » on: the alert strip, its toast, the restore wizard and
  « Restauration en cours… » look like the frames.

Closing Réglages:

- [ ] Close it while a backup is being prepared, then with its preview shown: `<data dir>/tmp/` is empty within a few
  seconds. Opened again, the wizard starts over.
- [ ] Close it during the restore itself (use a large database): the restore ends, and the main window shows the restored
  content.

Quitting:

- [ ] Quit while a backup is being prepared, then with its preview shown: `<data dir>/tmp/` is empty.
- [ ] Quit during the restore itself (use a large database): Harvey finishes it, or the next start opens normally with
  either the old content or the restored one, never a mix. When it finished in time, the folder has a new backup, of the
  restored content.
