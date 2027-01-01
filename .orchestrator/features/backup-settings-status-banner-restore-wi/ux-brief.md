# UX brief: backups (#66)

A lawyer's data is only as safe as their last backup, and the subject bores or worries them. The screens must make the
setup short, stay quiet when all is well, and be plain and precise when something is wrong. Nobody should need to know
what a key, a snapshot or a bucket is. French with *vouvoiement*, sober and warm (§8.1), keyboard first (§9.3),
accessible (NFR-07).

Read first: [`spec.md`](spec.md), [`api-contract.md`](api-contract.md) and the four contracts it links to. Then these
designs, under `.orchestrator/features/*/design/`:

- `export-ux.md` (#67): the block already in Réglages › Sauvegarde;
- `settings-ux.md` (#42): window 760 × 540, minimum 640 × 460, groups, rows, maintenance banner;
- `onboarding-ux.md` (#46): container, 480 px column, reminder, « Nouvelles étapes »;
- `dashboard-ux.md` (#45) §7: the status chip;
- the #41 kit: buttons, dialogs, toasts, form fields.

## 1. Réglages › Sauvegarde

Settle the order of the groups (proposal in spec decision 16).

- **Status**: no folder (warning), healthy (« chiffré », last backup, next one), first backup still to come, in progress,
  last attempt failed (one message per failure key, with what to do), older than 48 h, folder unreachable, integrity check
  failed (old backups are no longer deleted; what the user should do), key not confirmed. Several can be true at once:
  say which leads and how the others show. A stuck write shows as « unreachable », not as an endless progress.
- **Folder**: name and location type, « Changer… », the two equal options, iCloud Drive not available, the errors of the
  panel. A folder on the Mac's own disk does not survive the loss of the Mac: say it without blocking.
- **Schedule**: every N hours (1 to 168, default 4), and also when Harvey quits. Choose the control.
- **Retention**: the three values in plain words, their ranges, invalid value, confirmation when a value is lowered.
- **Encryption and recovery key**: confirmed (with the date), not confirmed, key missing (enter the recovery key, or create
  a new one with its confirmation), access refused by the Keychain.
- **Backups**: date, size, verified or not, only in iCloud or downloading; empty, loading, unreachable, long list (about
  70 files with the default retention: settle how many show). « Restaurer… » on a row and for the section.

## 2. Recovery key flow

One flow for onboarding and Réglages: explain in two sentences what the key is for and what happens without it, show it
(prefix line, then groups of 4 characters, 5 per line), « Imprimer », « Enregistrer dans un fichier… », « J'ai conservé ma
clé de secours », confirm. Settle:

- what tells the user that this is the only time the key is shown;
- whether the checkbox is active before they printed or saved (they may copy it by hand);
- leaving without confirming, and coming back;
- the errors: Keychain refused, file not written, panel already open.

**Printed sheet**, A4, black on white: title, what it is, the key, the date, how to use it on another Mac, where to keep
it. No client or firm data.

## 3. Onboarding step « Sauvegarde »

Inside the #46 container: the folder, then the key, as two screens of one step. Settle how « Continuer », « Retour » and
« Passer cette étape » behave on each, and what shows while the first backup runs or if it fails. Two folder options with
the same weight: neither is preselected nor « recommandé ». Warn that macOS may ask for access to iCloud Drive. Add the
discreet link for someone who already has Harvey backups. Draw the done step with this step skipped.

## 4. Main-window banner

At the top of the content area, on every page, never dismissible. Four variants, one at a time: integrity check failed, no
folder, folder unreachable, no backup for 48 h. For each: tone, text, and which of « Sauvegarder maintenant » and « Ouvrir
les réglages » makes sense (backing up now does not help without a folder). Also: backup in progress after the button,
narrow window, how it sits with the dashboard's welcome banner and reminder.

## 5. Dashboard chip and toasts

The #45 chip: healthy, older than 48 h, failed, no folder, unreachable, key not confirmed. « Chiffré » must be there: find
where, since the chip is short. Toasts: backup failed, with « Voir les détails »; restore complete.

## 6. Restore wizard

A modal flow over Réglages that fits the minimum window. States:

1. **Choose**: the list and « Choisir un fichier… »; no folder; folder unreachable; empty.
2. **Prepare**: download from iCloud (the percentage is often unknown), decrypt, check, update of an older backup. Short
   phases must not flash. « Annuler » works throughout.
3. **Recovery key**: why it is asked (backup from another Mac, or key missing), one field that takes a pasted key with or
   without spaces, invalid key, right format but wrong key.
4. **Preview**: date, version, what it holds in words (« 128 personnes »), « sera mise à jour » for an older one. Warnings
   for invoices issued and calendar items created after the backup, and the list of invoices that will disappear: M1
   never shows them, but #99 and #108 will, so draw them, with a long list too.
5. **Confirm**: « Restaurer remplacera les données actuelles. Une copie de sécurité sera conservée. » Settle whether it is
   its own screen or part of the preview.
6. **Restoring**: it cannot be cancelled; the settings window can be closed.
7. **Done**: what changed, and a place for the calendar proposal of #108.
8. **Errors**: one message and one way out for each error of the #65 contract, with « Cette sauvegarde provient d'une
   version plus récente de Harvey. » for `schema_mismatch`.

Also the main window during the restore: a blocking « Restauration en cours… » screen.

## For every state

Focus (after a panel, a step change, an error, the end), keyboard, what VoiceOver says (progress must not chatter), light and
dark, minimum window, text at 150 % and 200 %. No state may rely on colour alone.

## Words

« Clé de secours » in the UI. The exported file is already named « cle-de-recuperation », and « clé de récupération » must not
appear elsewhere. « Sauvegarde » is never used for an export. Never show a path or a table name.

## Deliverables

- `ux`: `design/backup-ux.md` in English, UI strings in French, with the i18n key of every string and the reason of each
  choice in one line. Then hand off to `ui`.
- `ui`: hi-fi frames of every state above, light and dark; PNG exports in `design/`; `design/README.md` with the file list,
  element → token or class, and a WCAG AA contrast table for both themes.

## Rules for `ui` (from the user's past reviews)

- Work in the shared `Harvey.figcraft` on Google Drive, never in a repo `.figcraft`. Follow
  [`docs/design-file.md`](../../../docs/design-file.md): a frame goes on the page of the surface it shows. Settings, the key
  flow, the printed sheet and the wizard go on `Settings · Backup`; the step on `Onboarding`; the chip and the banner on
  `Dashboard`; the restore screen on `App shell`.
- Frames in sections, light on the left and dark on the right, named `NN · State · size · light` / `dark`. Then run
  `bun scripts/check-design-file.ts <file>`: your pages must add no error.
- Other teams edit the file (#58 is active): read it again right before saving, save at once, and touch nothing else than
  your sections and missing masters on `Components`.
- Page and layer names in English, UI copy in French. Masters as instances, Lucide icons, `Harvey · Couleurs` /
  `Harvey · Dimensions` variables, never raw values.
- Load Inter before the first export and check that it is used. A paragraph is one wrapping text node. Icons keep a gap
  from their label. Rows have the same padding whatever the control.
- In the README, name the brand type utilities (`corps`, `corps-fort`, `legende`, `titre-*`), never `text-sm` and the like.
