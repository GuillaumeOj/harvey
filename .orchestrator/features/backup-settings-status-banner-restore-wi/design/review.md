# Final comparison of the built screens with the frames

Task 821, on `2de0de13` (integration with the contacts screens of #58).

**Result: two things to fix before the pull request: a missing no-break space (fixed by `front` in `8649a9e3`) and a lost
retention value. Six points can wait.** Everything else matches the
frames, or departs from them as `README.md` says.

## Differences

Most visible first. Paths are under `ui/src/`.

| # | Frame | Where | What is wrong | Expected | When |
| --- | --- | --- | --- | --- | --- |
| 1 | `20`, `21`, `22`, `29a`, `29c` | `i18n/fr.json:464` (`onboarding.backup.folder.title`) | « Où enregistrer vos sauvegardes ? » has an ordinary space before « ? ». At 200 % in a 960 px window the « ? » is alone on the second line | U+00A0 before « ? », as in every other backup string | **Before the pull request** |
| 2 | none (`18`, `19b` are the nearest) | `settings/SettingsApp.tsx:252` | Settings window at 640 × 460 **and** 200 %: the sidebar grows with the text and leaves 192 px to the section. Words break in the middle, buttons too (« Resta/urer… »). Nothing is cut off or unreachable. All sections share this grid | A sidebar that folds or narrows in that case. Not a change for this feature alone. 760 px at 200 % and 640 px at 150 % are fine | Can wait |
| 3 | none (`33b`, `33c` are the nearest) | `components/ui-kit/data-table/TableGrid.tsx:525` | Main window at 960 × 640 **and** 200 %, strip on two lines with its buttons below: the table of Personnes has 105 px left, 71 of them for its header. Not one whole row shows. It still scrolls; without the strip it has 278 px | A minimum height of about three rows, the page scrolling when it does not fit. Belongs to the contacts list | Can wait |
| 4 | none: state added since | `settings/backup/restore/ChooseStep.tsx:116`, `:146` | The selected backup is deleted while the list shows: the state is visible (see below), but nothing says why the selection went | One line above the buttons, for example « Cette sauvegarde n’existe plus. Choisissez-en une autre. », also announced. New copy: for `ux` to word | Can wait |
| 5 | `11`, `13` | `settings/backup/status.ts:33` | « Afficher la clé… » finds the key unreadable after a successful backup: the key group says « Clé introuvable ou inaccessible » and the status card still says « Vos données sont sauvegardées ». Both are true, until the next attempt fails | Say the key problem in the status card too. A rule to settle with `ux` first | Can wait |
| 6 | `25` | `features/onboarding/steps/Backup.tsx:84`, with `ATTENTION_BOX` of `components/ui-kit/fileVault.tsx:7` | The border of « La première sauvegarde a échoué » is darker than in the frame | The shared box is right to be reused. Update the frame, not the code | Can wait |
| 7 | `02b`, `09` | `settings/backup/NumberRow.tsx:152` | The label sits about 5 px lower, centred on the field, and the row is about 4 px taller | Nothing to do: it reads better than the frame | Can wait |

Found in the code afterwards, not a difference with a frame:

| # | Where | What is wrong | Expected | When |
| --- | --- | --- | --- | --- |
| 8 | `settings/SettingsApp.tsx:186` | A lower retention value is typed and the main window asks for another settings section, for example from a contact page's « Activer dans Réglages › Général ». The section changes at once, and « Garder moins de sauvegardes ? » goes with it, unanswered. The value is lost without a word | The section waits until the question is answered (`backup-ux.md`, « Lowering a value ») | **Before the pull request** |

Not counted: group titles in capitals (main's choice), icon strokes that look thinner (`strokeWidth={1.5}`, as documented), sample data.

## Questions from `lead`

- **Titles in capitals.** They fit on one line at 760 and 640 px, and at 150 %. At 200 %, « Exporter toutes les données » takes two
  lines at 760 px, as in `19b`. At 640 px and 200 %, « Clé de secours » takes two lines, and « Sauvegardes » breaks inside the
  word: that is point 2.
- **`card={false}`.** « Dossier » without a folder looks right: title, then the two option cards, side by side at 760 px and stacked
  in larger text.
- **« Général ».** Looks right at 760 × 540.
- **Strip above the contacts.** Checked on Personnes and Sociétés, list and page. There is one scrolling area: the table on a
  list, the page on a record. No double scroll bar, no sideways scroll, nothing under the strip. The one weak case is point 3.
- **Toast.** Measured 16 px under the strip at 1200 × 800, at 960 × 640, and at 960 × 640 with 200 % text.
- **Deleted backup in the wizard.** It reads clearly in both themes: no radio is filled, « Continuer » is at 50 % opacity and
  `aria-disabled`. Tab still reaches the first backup of the list, and « Choisir un fichier… » and « Annuler » work. If the
  focus was on the deleted row, it goes to the title. Point 4 is an improvement, not a fault.

## What was compared

| Screens | Rendered |
| --- | --- |
| Réglages › Sauvegarde (`02`–`13`, `17`–`19b`) | Default and minimum windows, 150 % and 200 %. Whole section and no folder in both themes |
| Recovery key flow and sheet (`14`–`16`, `19c`–`19e`) | Loading, saved, file error, not ticked, unreadable; 150 % and 200 %; the sheet as page content |
| Onboarding (`20`–`29d`) | Every state; screens 1 and 2 in both themes. 150 % and 200 % at 960 px wide, not at the 640 px of content of `29a`–`29d` |
| Dashboard, strip, chip, toasts (`30`–`35`) | Both themes for `30` and `31`; strip variants except the set-back clock; all chip states; 960 px and 200 % |
| Restore wizard (`37`–`53f`) | Every step; choose and preview in both themes; 640 × 460, 150 %, 200 %, and 640 × 460 with 200 % |
| Error screens (`50`, `51`) | 11 of 14. Trousseau refused after a key import or a restore, maintenance, and restore already in progress were not rendered: only their copy was checked. Same for the restart screen after a failed restore (`49b`) |
| « Restauration en cours… », restart (`54`, `55`) | Both themes, and the restart banner in Réglages |

`33a` and `33b` show the clients list. On this branch « Clients » is still a placeholder: the strip was checked there, and above
a real table on Personnes and Sociétés.

**Copy.** A script compared every backup, restore and key string of `fr.json` with `backup-ux.md` and `README.md`: the words are the
same. It also looked for ordinary spaces before `: ? ; ! » %` and after `«`, straight apostrophes and three dots: only point 1.

**Focus.** As specified:

- Key flow: title, then print, file, checkbox, « Plus tard », « Confirmer ». Not ticked: the checkbox. Confirmed:
  « Enregistrer dans un fichier… ».
- Onboarding: the title of each screen. « Continuer » without a folder: the first active card button.
- Strip: « Ouvrir les réglages » while the backup runs, then the page's title.
- Wizard: the title of each step, except the key step (its field) and the confirmation (« Annuler »). On closing, « Restaurer… ».
  After a restart is asked for, that button is disabled and the focus goes to the « Sauvegarde » tab.

**Contrasts.** Computed from the rendered colours in both themes, on the section with a warning and with an error, the strip, the
dashboard and the preview. The lowest ratio of our text is 5.94:1 in light and 6.50:1 in dark, for 4.5:1 required. Disabled
controls are left out. Icons and borders were not measured again: see the table of `README.md`.

## Limits

- Rendered in headless Chromium with the real components and simulated commands, not in the app's WebKit view. The larger text is
  the browser's default font size at 24 and 32 px.
- Not checked: the translucent sidebar, the macOS file and print panels, the printed page itself, VoiceOver, reduced motion.
- A look at the real app on a Mac is still needed for these.
