# Export all data: UX spec (#67)

Input to `ui` (frames), `front` (behaviour) and `back` (panel strings, §4). Sources: `../ux-brief.md`, `../spec.md`
(decisions 11–22), `../api-contract.md`, the #42 design (`settings-ux.md`) and the #41 kit (`kit-ux.md`). Outcomes,
events and error keys are those of the contract: **nothing here changes it**. Sizes marked *proposal* may be adjusted by
`ui`.

Vocabulary: **block** = the « Exporter toutes les données » group; **result area** = the bottom of its card, where
progress, success and errors show.

## 1. The section

- **Today** the section holds the block alone, as the first and only group of the column. No section intro and **no line
  about automatic backups**: it would announce a feature that is not there.
- **Once #66 lands**, the block is the **last** group of Sauvegarde (status, folder, schedule, restore come above, 24 px
  between groups). The export is the occasional action; the block itself does not change.
- `backup` becomes `interactive: true` in `sections.ts`, so the panel is no longer a tab stop of its own.
- The block reads nothing: **no loading state and no read-error state**.
- The word « sauvegarde » is never used for an export: Harvey cannot import one.

## 2. The block at rest

Column 536 px at the default window (760 × 540), 392 px at the minimum.

```
 Exporter toutes les données                                   h2, group title (#42 §3.1)
 ┌─────────────────────────────────────────────────────────┐
 │ Créez une copie de toutes les données enregistrées dans │   intro, corps
 │ Harvey, historique des modifications compris…           │
 ├─────────────────────────────────────────────────────────┤
 │ Format                                                  │   legend, corps-fort
 │  (•) JSON : un seul fichier                             │
 │      Un fichier complet, pour reprendre vos données…    │   legende, secondary
 │  ( ) CSV : un fichier par table                         │
 │      Un dossier de fichiers à ouvrir dans un tableur.   │
 ├─────────────────────────────────────────────────────────┤
 │ (lock-open) Les exports ne sont pas chiffrés. Toute     │   note, corps
 │             personne qui a accès aux fichiers peut…     │
 ├─────────────────────────────────────────────────────────┤
 │                                          [ Exporter… ]  │   footer, primary button
 └─────────────────────────────────────────────────────────┘
```

- One card, four rows with hairlines, padding 12 × 16 px. Format is a **stacked row** at every width.
- Format: the kit radio group, vertical, **JSON by default**, kept while the window is open (also across section
  changes), not persisted. The whole label and help text are clickable.
- Note: `lock-open` icon 16 px in `--statut-attention`, 8 px gap, text in the foreground colour. No tinted box: it is a
  permanent fact, not an alert.
- « Exporter… » is the only primary button, right-aligned. The `…` says a panel follows.
- The result area (§6–§8) is a further row **under the footer row**; it does not exist at rest.

**Focus and keyboard.** Nothing takes focus on arrival (#42 §7). `Tab` from the section list: the checked radio →
« Exporter… » → « Afficher dans le Finder » when shown. `↑↓←→` move and select the format, `Espace` selects, `↩` or
`Espace` on the button starts. No new shortcut; `Échap` does nothing.

**VoiceOver.** The card is `role="group"` labelled by the `h2`. Radios are a `radiogroup` named « Format »; each option
is named by its label and described by its help text (« JSON : un seul fichier, bouton radio, sélectionné, 1 sur 2 »).
« Exporter… » has `aria-describedby` = the note, so the risk is read with the button. Icons are `aria-hidden`.

## 3. Panel open

Activating « Exporter… » calls `export_all(format, false)`.

- Behind the sheet the block **stays as it is**. No text, no spinner: the sheet is the feedback.
- The radios and the button become inert with `aria-disabled` (not the native `disabled`, which would drop focus). A
  second activation does nothing.
- A previous **error** is cleared at once. A previous **success** stays until the new export really starts (first
  progress event), so a cancelled panel changes nothing.
- Focus: macOS moves it into the sheet and returns it to « Exporter… » when the sheet closes. `front` restores it if
  WebKit does not.
- VoiceOver: the native sheet announces itself; the webview announces nothing.
- The `export_progress` listener is subscribed **before** the command is invoked. Events that arrive after the command
  has answered are ignored (events and the answer are not ordered), so a late one cannot bring the progress back.

## 4. Native panel strings (for `back`)

These live in Rust (like the menu labels) and are **not** added to `fr.json`. The keys only name them in this document.

| Key | Panel | Property | French |
| --- | --- | --- | --- |
| `settings.backup.export.panel.json.message` | save (JSON) | `message` and `title` | Choisissez où enregistrer l’export. Ce fichier ne sera pas chiffré. |
| `settings.backup.export.panel.json.prompt` | save (JSON) | `prompt` (button) | Exporter |
| `settings.backup.export.panel.json.name_label` | save (JSON) | `nameFieldLabel` | Enregistrer sous : |
| `settings.backup.export.panel.csv.message` | folder (CSV) | `message` and `title` | Choisissez un dossier : Harvey y créera un sous-dossier avec les fichiers CSV. Ils ne seront pas chiffrés. |
| `settings.backup.export.panel.csv.prompt` | folder (CSV) | `prompt` (button) | Exporter ici |

- Typography as in the catalog: `’` U+2019, a non-breaking space U+00A0 before `:`.
- Save panel: default name per spec decision 11, `.json` only. Folder panel: directories only, « Nouveau dossier »
  allowed.
- « Annuler » and the rest of the panel chrome come from macOS. To check by hand: they show in French. If they show in
  English, the bundle does not declare the French localisation.

## 5. Warning dialog

Shown on `needs_confirmation`. The kit `ConfirmDialog`, which `front` extends: an optional third button; a secondary
style for the confirm button (today it is `destructive`, or primary with `neutral`); the order and the stacked layout
below (today one right-aligned row that does not wrap); and a text that scrolls under larger text (§11).

```
 ┌──────────────────────────────────────────────────────────────────┐
 │ Exporter dans iCloud Drive ?                                     │
 │                                                                  │
 │ L’export n’est pas chiffré. À cet emplacement, iCloud le copiera │
 │ sur les serveurs d’Apple et sur vos autres appareils…            │
 │                                                                  │
 │ Vos données couvertes par le secret professionnel…               │
 │                                                                  │
 │ [Exporter quand même]      [Annuler] [Choisir un autre emplacement] │
 └──────────────────────────────────────────────────────────────────┘
```

| | `icloud` | `synced_folder` |
| --- | --- | --- |
| Title key | `settings.backup.export.confirm.icloud.title` | `settings.backup.export.confirm.synced.title` |
| First paragraph key | `settings.backup.export.confirm.icloud.body` | `settings.backup.export.confirm.synced.body` |
| Second paragraph key | `settings.backup.export.confirm.secrecy` | same |

- Width **34 rem** *(proposal)*, never more than the window minus 2 rem. No icon, no red: nothing is destroyed.
- **Buttons.** « Choisir un autre emplacement » is added, because it is the safe way out: it is the **primary** button,
  at the trailing edge. « Annuler » is secondary, just before it. « Exporter quand même » is **secondary**, alone at the
  leading edge: possible, deliberate, not encouraged. When they do not fit on one line, they stack full width in this
  order: « Choisir un autre emplacement », « Annuler », « Exporter quand même ».
- « Annuler » (`confirm.cancel`, existing) has the **initial focus**, so `↩` cancels. `Échap` and a click outside cancel.
- `Tab` order follows the screen in both layouts, trapped: side by side, « Exporter quand même » → « Annuler » →
  « Choisir un autre emplacement »; stacked, the reverse. The DOM order changes with the layout, not only the CSS order.
- Every button **closes the dialog at once**. The dialog is never busy: `onConfirm` must not return the export's
  promise; progress and errors show in the block.

| Button | Effect | Focus after |
| --- | --- | --- |
| Annuler | sends nothing; the block is as before | « Exporter… » |
| Choisir un autre emplacement | `export_all(format, false)`, same format (§3) | « Exporter… », then the panel |
| Exporter quand même | `export_all(format, true)` (§6) | « Exporter… » |

**VoiceOver.** `role="alertdialog"`: « Exporter dans iCloud Drive ?, alerte », the two paragraphs as its description,
then « Annuler, bouton ». The block announces nothing.

## 6. In progress

Starts with the first `export_progress` (`done: 0`), so never while a panel or dialog is open.

- **Determinate bar**, not a spinner: done and total are known.
- **No flash:** the result area appears only if the export is still running **400 ms** after the first event. Once
  shown, it stays at least **500 ms** before the success or error replaces it. A short export goes straight from rest to
  success.
- Result area: « Export en cours… » (`corps-fort`), a full-width bar (6 px *(proposal)*, `--primary` on a neutral track),
  and « Lignes exportées : {done} sur {total} » (`legende`, secondary, tabular figures, numbers formatted `fr-FR`).
  `total = 0`: empty bar, no count line. No percentage, no cancel button.
- The bar moves without transition under reduced motion.
- Radios and button stay `aria-disabled`. Focus stays on « Exporter… ».
- **The state lives above the section**: changing section does not lose it, and coming back shows progress or result.
  Closing the window drops it; if the export still runs after reopening, the block is at rest and starting again shows
  `conflict.export.in_progress`.

**VoiceOver.** When the result area appears, the window live region (#42 §3.2) says « Export en cours » **once**. The
bar is `role="progressbar"`, named « Export en cours », with `aria-valuemin/max/now` and `aria-valuetext` = the count
line; it is read on demand only. The count line is **not** a live region.

## 7. Done

Result area, replacing progress:

```
 (check) Export terminé                                    corps-fort, icon --statut-succes
         1 284 lignes dans 14 tables.                      legende, secondary
         [ Afficher dans le Finder ]                       secondary button
```

- **Counts help**: they are a quick sign that the copy is complete, and a figure to compare between two exports.
- **No second « not encrypted » reminder**: the note sits just above, in the same card.
- **Another export:** « Exporter… » is enabled again; there is no « nouvel export » button.
- **Lifetime:** until the next export starts or the window closes. No timer, no close button. It survives section
  changes; changing the format leaves it (it describes the last export).
- **Focus:** if focus is in the block (or on `body`), move it to « Afficher dans le Finder »; otherwise leave it. Scroll
  the result area into view if needed (`block: "nearest"`).
- **Keyboard:** `↩` / `Espace` on the button calls `export_reveal`.
- **VoiceOver:** the window live region says « Export terminé. {summary} », also when another section is shown. The
  result area itself is not a live region. Activating « Exporter… » empties the live region (silently): a short export
  says no « Export en cours », and a second identical summary would otherwise not be read.

## 8. Errors

Result area: `circle-alert` 16 px in `--destructive` and one message in the foreground colour (`corps`), wrapping. No
title (« L’export a échoué » would be wrong for some of them): each message says what happened and what to do.

| Kind / key (contract) | Catalog key shown | French | Layout |
| --- | --- | --- | --- |
| `conflict` `export.in_progress` | `conflict.export.in_progress` | Un export est déjà en cours. Attendez qu’il se termine, puis réessayez. | result area |
| `conflict` `export.nothing_to_confirm` | `conflict.export.nothing_to_confirm` | Harvey n’a plus l’emplacement choisi. Cliquez sur « Exporter… » pour le choisir à nouveau. | result area |
| `validation` `export.no_space` | `validation.export.no_space` | L’espace disque est insuffisant. Libérez de la place ou choisissez un autre emplacement, puis réessayez. | result area |
| `validation` `export.not_writable` | `validation.export.not_writable` | Harvey ne peut pas écrire à cet emplacement. Choisissez un autre dossier, ou autorisez Harvey à y accéder dans les Réglages Système de macOS. | result area |
| `storage` | `error.storage` + `settings.backup.export.error.retry_hint` | L’enregistrement a échoué. Réessayez. / Cliquez sur « Exporter… » pour recommencer. | result area, two lines |
| `internal` and any other | `error.<kind>` + `settings.backup.export.error.retry_hint` | (existing) / Cliquez sur « Exporter… » pour recommencer. | result area, two lines |
| `maintenance` | the #42 banner (`markActive`) | (existing banner) | no result area, §10 |
| `not_found` (`export`, reveal) | `settings.backup.export.reveal.not_found` | L’export est introuvable : il a été déplacé ou supprimé. Relancez un export si nécessaire. | next to the reveal button |

- The `field: destination` of the validation errors highlights nothing: the destination has no field.
- An error replaces the progress and any earlier success. It stays until the next activation of « Exporter… » or the
  window closes, and survives section changes.
- **Focus:** stays on « Exporter… » (so `↩` retries); if focus is on `body`, move it there. Never to the message.
- **VoiceOver:** the message container is `role="alert"`, so it is read when it appears (both lines). An error that
  arrives while another section is shown is not announced then; it is there on return.

**Reveal not found.** The success stays. Under the « Afficher dans le Finder » button, the message in `legende`,
`--destructive`, with `circle-alert` 14 px, `role="alert"`. The button stays enabled (the user may put the file back)
and keeps focus; `aria-describedby` points to the message. Activating the button again, or a new export, clears it, so
a repeated failure is read again. Any other reveal error shows `error.<kind>` in the same place.

## 9. Cancelled

`status: "cancelled"`, or « Annuler » / `Échap` in the dialog: back to the state before the activation (rest, or the
previous success). **Silent**: no message, no announcement. Focus on « Exporter… ».

## 10. Maintenance

- The #42 banner shows above the block. Radios and « Exporter… » are natively `disabled` (as every row control, #42
  §6.3); intro and note keep full contrast. VoiceOver reads the controls as « estompé ».
- An error message is cleared. A success stays and « Afficher dans le Finder » stays **enabled** (it does not touch the
  database).
- A `maintenance` answer from `export_all` before the event: `markActive()`, the block goes back to rest, no inline
  error.
- A running export is not interrupted by the banner: progress and result show as usual.
- A warning dialog already open stays; confirming then answers `maintenance` (rule above).
- When maintenance ends the controls re-enable; nothing restarts by itself. The banner announcements are those of #42.

## 11. Minimum window and larger text

- **640 × 460:** column 392 px. The card text wraps; the footer and result buttons keep their size. The section scrolls
  under the fixed header (success is scrolled into view, §7). The dialog (34 rem) fits.
- **150 % and 200 %:** type and spacing in rem, the sidebar grows (#42 §8), the column gets narrow (about 190 px at
  200 % in the minimum window). Nothing truncates and nothing scrolls sideways: texts wrap, long words may break
  (`overflow-wrap: anywhere`), buttons take the full width, grow in height and wrap their label (`min-height`, not a
  fixed height). Radio circles stay aligned with the first line of their label.
- **Dialog under larger text:** width = window minus 2 rem, max height = window minus 2 rem, the text scrolls and the
  stacked buttons stay visible at the bottom.
- Focus order and announcements do not change.

## 12. Catalog strings

Vouvoiement, no exclamation mark. Non-breaking space before `:` `?` and inside « » (the tables show normal spaces);
`’` U+2019; `…` U+2026. Flat keys, sorted in `fr.json`. Error strings are in §8.

| Key | French |
| --- | --- |
| `settings.backup.export.title` | Exporter toutes les données |
| `settings.backup.export.intro` | Créez une copie de toutes les données enregistrées dans Harvey, historique des modifications compris, à l’emplacement de votre choix. |
| `settings.backup.export.format.label` | Format |
| `settings.backup.export.format.json.label` | JSON : un seul fichier |
| `settings.backup.export.format.json.help` | Un fichier complet, pour reprendre vos données dans un autre outil. |
| `settings.backup.export.format.csv.label` | CSV : un fichier par table |
| `settings.backup.export.format.csv.help` | Un dossier de fichiers à ouvrir dans un tableur. |
| `settings.backup.export.unencrypted` | Les exports ne sont pas chiffrés. Toute personne qui a accès aux fichiers peut les lire, y compris les données couvertes par le secret professionnel. |
| `settings.backup.export.button` | Exporter… |
| `settings.backup.export.confirm.icloud.title` | Exporter dans iCloud Drive ? |
| `settings.backup.export.confirm.icloud.body` | L’export n’est pas chiffré. À cet emplacement, iCloud le copiera sur les serveurs d’Apple et sur vos autres appareils connectés à votre compte. |
| `settings.backup.export.confirm.synced.title` | Exporter dans un dossier synchronisé avec iCloud ? |
| `settings.backup.export.confirm.synced.body` | L’export n’est pas chiffré. Cet emplacement se trouve dans votre Bureau ou vos Documents, qu’iCloud synchronise : il sera copié sur les serveurs d’Apple et sur vos autres appareils connectés à votre compte. |
| `settings.backup.export.confirm.secrecy` | Il contient des données de vos clients couvertes par le secret professionnel. |
| `settings.backup.export.confirm.other_location` | Choisir un autre emplacement |
| `settings.backup.export.confirm.anyway` | Exporter quand même |
| `confirm.cancel` (existing) | Annuler |
| `settings.backup.export.progress.title` | Export en cours… |
| `settings.backup.export.progress.rows` | Lignes exportées : {done} sur {total} |
| `settings.backup.export.progress.announce` | Export en cours |
| `settings.backup.export.done.title` | Export terminé |
| `settings.backup.export.done.summary` | {rows} dans {tables}. |
| `settings.backup.export.done.rows.one` | {count} ligne |
| `settings.backup.export.done.rows.other` | {count} lignes |
| `settings.backup.export.done.tables.one` | {count} table |
| `settings.backup.export.done.tables.other` | {count} tables |
| `settings.backup.export.done.announce` | Export terminé. {summary} |
| `settings.backup.export.reveal.button` | Afficher dans le Finder |
| `settings.backup.export.reveal.not_found` | L’export est introuvable : il a été déplacé ou supprimé. Relancez un export si nécessaire. |
| `settings.backup.export.error.retry_hint` | Cliquez sur « Exporter… » pour recommencer. |

The progress bar is named by `settings.backup.export.progress.announce`. `{count}`, `{done}` and `{total}` are
formatted `fr-FR`.

## 13. Frames for `ui`

Light and dark. Default window unless noted. Native panels are not drawn.

1. At rest (JSON). 2. At rest, CSV selected, focus ring on the radio. 3. Dialog `icloud` (focus on « Annuler »).
4. Dialog `synced_folder`. 5. In progress. 6. Done. 7. Done with « introuvable » under the reveal button. 8. Errors:
one full frame (`not_writable`) and a strip of the result areas for `in_progress`, `nothing_to_confirm`, `no_space`,
`storage`, `internal`. 9. Maintenance. 10. Minimum window (success shown). 11. 150 % and 200 %, block and dialog.

Panel open and cancelled look like frame 1 and need no frame of their own.
