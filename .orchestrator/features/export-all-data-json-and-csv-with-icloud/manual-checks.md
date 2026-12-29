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
10. **Quit during a large export** (a USB disk is best), once with ⌘Q and once with Dock › Quitter: the app quits and no
    `.partial` is left.

The screen itself, in the real app (WebKit, focus after the native panel and VoiceOver cannot be tested in CI either):

11. **Look**: light then dark, text at 100, 150 and 200 %, window at its minimum size. The block, both warnings and the
    result match the images in `design/`; nothing scrolls sideways.
12. **Focus**: « Exporter… », then « Annuler » in the native panel: nothing is shown and the focus is on « Exporter… ».
    Same after a completed export.
13. **Section change**: while the panel is open, open the settings on another section from the main window, then pick an
    iCloud Drive folder. The warning shows over that section; nothing is exported until « Exporter quand même ».
14. **Warning with the keyboard**: the focus is on « Annuler », Tab stays in the dialog, Échap cancels. At 200 % in the
    minimum window the text has a line under it and scrolls with the arrow keys.
15. **Format**: the arrow keys change it.
16. **VoiceOver**: each format is read with its help, « Exporter… » with the "not encrypted" note, the warning as an alert
    with both paragraphs. A long export says « Export en cours… » once. « Export terminé… » is read, and read again after
    an identical second export. Errors and « introuvable » are read.
