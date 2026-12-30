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

## Backup

Until the backup settings screen exists (#66), call the commands from the web inspector, in a dev build:

1. `bun run dev`, then open Réglages with ⌘,. Dev data only: never the production database.
2. Right-click in the settings window (not the main one: only the settings window may call these commands) and choose
   Inspect Element, then the Console tab.
3. Paste the calls below. A refused call prints an error such as `{ kind: "validation", field: "folder", key: "…" }`.

```js
const call = (command) => window.__TAURI_INTERNALS__.invoke(command).then(console.log, console.error);
call("backup_pick_folder"); // the folder panel; { kind: "chosen" } or { kind: "cancelled" }
call("backup_now"); // { kind: "ok" }, or { kind: "failed", key: "…" }
call("backup_status");
call("backup_list");
```

To see the event of each attempt, once per opened window:

```js
window.__TAURI_INTERNALS__.invoke("plugin:event|listen", {
  event: "backup-finished",
  target: { kind: "Any" },
  handler: window.__TAURI_INTERNALS__.transformCallback((event) => console.log("backup-finished", event.payload)),
});
```

- [ ] iCloud Drive: `backup_pick_folder` opens a sheet on the settings window, in iCloud Drive, with a New Folder button
  and French text. Choose iCloud Drive itself: a `Harvey Backups` folder appears in it. `backup_now` answers `ok`, a
  `Harvey-YYYYMMDD-HHMMSS.harvey-backup` file is in the folder in Finder, and then on iCloud (icloud.com or another
  device). `backup_status` says `folder_state: "ok"` and `kind: "icloud_drive"`.
- [ ] Cancel the panel: `cancelled`, and `backup_status` shows the same folder. While it is open, a second
  `backup_pick_folder` is refused with `backup.save_panel_open`.
- [ ] External disk: choose a folder on it, `backup_now`, then eject and unplug the disk. `backup_status` says
  `folder_state: "unreachable"`, `backup_now` answers `failed` with `backup.folder_unreachable`, and no folder appears in
  its place in `/Volumes`. Plug it in again: `backup_now` answers `ok`.
- [ ] Rename the chosen folder in Finder, then move it to another place: after each, `backup_status` shows its new name and
  `backup_now` writes into it. Move it to the Trash: `unreachable`, and nothing is written there.
- [ ] Quit with ⌘Q after an edit (a contact, for example): a new backup file is in the folder. Relaunch, wait a minute and
  quit without an edit: no new file.
- [ ] The same edit, then log out from the Apple menu: a new file is there and the logout was not interrupted.

- [ ] iCloud Drive, an old backup is deleted without being downloaded: set `backup.retention.all_hours`, `daily_days` and
  `monthly_months` to 1, and make two backups on one day, with an edit before each. In Finder, choose « Supprimer le
  téléchargement » on the older one. At least an hour later, with the network off, edit and call `backup_now`: it answers
  `ok` and the evicted file leaves the folder. Set the three values back.
- [ ] No folder set (a new `HARVEY_DATA_DIR` and `HARVEY_LOCAL_DIR`): edit, quit with ⌘Q, and a new `Harvey-…` file is in
  `<data dir>/snapshots/`. `<data dir>` is in [database.md](database.md#going-back-by-hand).
- [ ] First launch after an update that changes the schema, with data from the version before: a `pre-migration-v…` file is
  in `<data dir>/snapshots/`. If macOS asks for access to the key, refuse it: « Mise à jour impossible ». Launch again and
  allow it: Harvey opens with the same data.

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

Needs the screens of #66: until then only the commands exist, so none of this can be run. Do it on a test database: a
restore replaces its content. `<data dir>` is in [database.md](database.md#going-back-by-hand).

Choosing the file and restoring:

- [ ] « Choisir un fichier… » opens a sheet on Réglages with « Choisissez la sauvegarde à restaurer. » and « Choisir ».
  A backup renamed to another extension can be chosen. Cancelling changes nothing.
- [ ] Restore it: the app shows the backup's content without a restart, `<data dir>/snapshots/` has a new
  `pre-restore-…` file, and `<data dir>/tmp/` is empty.
- [ ] Restore that `pre-restore-…` file: the content from before the first restore is back.
- [ ] In the panel, ⇧⌘G and the path of `<data dir>/snapshots/` reach the folder, which the Finder hides. The files can be
  chosen. Restore a `pre-migration-v…` file: the preview says that it will be updated, and the content from before the
  update is back.
- [ ] Restore a backup of the list: the content is the backup's. Within the next minutes `backup_status` still shows the
  next backup at the interval of the settings.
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

Quitting:

- [ ] Quit while a backup is being prepared, then with its preview shown: `<data dir>/tmp/` is empty.
- [ ] Quit during the restore itself (use a large database): Harvey finishes it, or the next start opens normally with
  either the old content or the restored one, never a mix. When it finished in time, the folder has a new backup, of the
  restored content.
