# Manual checks on a Mac (#67)

The native panels, the iCloud probe and the Finder cannot run in CI. Use a build **without** `fake-platform`
(`bun run dev`), Réglages › Sauvegarde. To copy into the pull request.

1. **JSON panel**: a sheet attached to the settings window, French message, « Exporter », « Enregistrer sous : », default
   name `Harvey-export-<local date-time>.json`, « Annuler » in French. Cancel: nothing written. A name typed without an
   extension gives `.json`.
2. **CSV panel**: folders only, « Exporter ici », « Nouveau dossier » works, `Harvey-export-…/` created with
   `manifest.json`.
3. **Files**: `ls -l` shows the file as 0600 and the folder as 0700, no `.partial` left. Replace an existing JSON: macOS
   asks, the content is replaced.
4. **iCloud Drive folder**, both formats: the iCloud warning, nothing written before confirming, no second panel after.
5. **Desktop & Documents sync on**: `~/Desktop`, `~/Documents`, a subfolder, and Desktop reached through iCloud Drive give
   the synced-folder warning. Sync off: no warning.
6. **USB disk**: no warning, the export completes. Nearly full disk: the « espace disque » error, no `.partial` left.
   Read-only volume: the « ne peut pas écrire » error.
7. **« Afficher dans le Finder »** selects the file or folder. After moving it: « introuvable ».
8. **First export to Desktop, Documents or a USB disk**: the macOS folder-access prompt. Refuse it: the « ne peut pas
   écrire » error.
9. **With the panel open**, try to close the settings window and to quit, then export again: no stuck « déjà en cours ».
10. **Quit during a large export** (a USB disk is best) with ⌘Q: the app quits and no `.partial` is left.
