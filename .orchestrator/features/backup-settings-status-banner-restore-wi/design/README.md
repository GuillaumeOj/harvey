# Backup screens: hi-fi frames (#66)

Source: the shared `Harvey.figcraft` (Google Drive), pages **Settings · Backup**, **Onboarding**, **Dashboard** and
**App shell**. Light on the left, dark on the right. Frame names start with `B` and the number of §12 of [`backup-ux.md`](backup-ux.md) (`B01`, `B02a`…).
The PNGs here are exports of those frames. Behaviour, copy, focus and VoiceOver are in `backup-ux.md`; this file gives the
look, and says where the frames depart from that spec. Part A (01 to 29) is
the settings section, the key flow and the onboarding; part B (30 to 55) is the banner, chip, toasts, wizard and restore screen.

## Files

Each file exists as `-light.png` and `-dark.png`, except the printed sheet. The window is 760 × 540 unless noted. In a
strip, the English captions name the state: they are not UI.

| File | Shows | UX spec |
| --- | --- | --- |
| `backup-01-section-healthy-top` | Healthy: État, Dossier, Clé de secours | §2, §3.1, §4.1 |
| `backup-02a-section-healthy-list` | The same, scrolled to the list and the schedule | §2.4, §3.2 |
| `backup-02b-section-healthy-whole` | The whole section in one image, taller than the window | §2 to §4 |
| `backup-03-section-no-folder` | No folder: headline and the two option cards | §2.2, §3.1 |
| `backup-04-strip-headlines` | The nine headlines, `stale` with and without a failure, healthy « unchanged » | §2.2 |
| `backup-05-section-two-problems` | Folder unreachable, with the unconfirmed key under it | §2.1, §2.2 |
| `backup-06-strip-footer` | Footer: rest, in progress, finished, no folder, stuck write | §2.3 |
| `backup-07-strip-folder` | Option cards, folder row, notes, menu, errors | §3.1 |
| `backup-08-strip-list` | Row states, link, loading, empty, unreachable, read error | §2.4 |
| `backup-09-strip-number-field` | Rest, focus, « Enregistré », invalid, disabled, above 48 h | §3.2 |
| `backup-10-dialog-lower-retention` | « Garder moins de sauvegardes ? », focus on « Annuler » | §3.3 |
| `backup-11-strip-key-group` | The four states of the key group | §4.1 |
| `backup-12a-dialog-enter-key-rest`, `backup-12b-dialog-enter-key-invalid` | « Saisir ma clé… » | §4.1, §8.4 |
| `backup-13-dialog-new-key` | « Créer une nouvelle clé ? », focus on « Annuler » | §4.1 |
| `backup-14-key-flow-rest` | Key flow in its dialog | §4.2 |
| `backup-15-strip-key-flow` | Loading, saved, ticked, tick missing, file error, print error, key not readable | §4.2, §9.3 |
| `backup-16-printed-sheet` | A4, black on white. One file, no theme | §4.3 |
| `backup-17-section-maintenance` | Banner on, controls disabled | §2.5 |
| `backup-18a-minimum-no-folder`, `backup-18b-minimum-healthy` | 640 × 460 | §10 |
| `backup-18c-minimum-no-folder-whole` | 640 wide, both stacked cards | §3.1 |
| `backup-19a-text-150-section`, `backup-19b-text-200-section` | Larger text, whole section | §10 |
| `backup-19c-text-150-key-flow`, `backup-19d-text-200-key-flow`, `backup-19e-text-200-key-flow-end` | Larger text: the body scrolls, title and buttons stay. `19e` is scrolled to its end | §4.2 |
| `backup-20-onboarding-folder` | Screen 1, nothing chosen | §5.1 |
| `backup-21-onboarding-folder-missing` | iCloud not available, « Continuer » without a folder | §5.1 |
| `backup-22-onboarding-first-backup-running` | Folder chosen, first backup running | §5.3 |
| `backup-23-onboarding-key` | Screen 2, first backup saved | §5.2 |
| `backup-25-onboarding-first-backup-failed` | Screen 2, first backup failed | §5.3 |
| `backup-26-onboarding-key-not-readable` | Screen 2, the error in place of the key | §5.2 |
| `backup-27-onboarding-done-skipped` | « Presque terminé » with « Sauvegarde » | §5.4 |
| `backup-28-new-steps-prompt` | Prompt over the dashboard, 1200 × 800 | §5.4 |
| `backup-29a-onboarding-text-150-folder`, `backup-29b-onboarding-text-150-key` | 640 px of content, 150 % | §10 |
| `backup-29c-onboarding-text-200-folder`, `backup-29d-onboarding-text-200-key` | 640 px of content, 200 % | §10 |

There is no 24 (the missing tick is in 15). Frame 25 is drawn taller than its window so that the whole message shows; the
real window keeps its height and its body scrolls.

### Part B

The main window is 1200 × 800 and the settings window 760 × 540 unless noted.

| File | Shows | UX spec |
| --- | --- | --- |
| `backup-30-dashboard-no-folder` | Strip and chip without a folder, over the welcome banner | §6, §7.1 |
| `backup-31-dashboard-stale` | Strip and chip when stale, over the reminder of the key | §6, §7.1 |
| `backup-32-strip-alert-strip` | Every variant of the strip, with the read-only folder, in progress and success | §6 |
| `backup-33a-strip-on-clients`, `backup-33b-strip-on-clients-narrow` | Another page, then 960 × 640 with the text on two lines | §6 |
| `backup-33c-strip-text-200` | 200 %: the buttons go under the text | §6, §10 |
| `backup-34-strip-chip` | Every state of the chip, and its focus | §7.1 |
| `backup-35-strip-toasts` | Backup failed, restore complete, restore failed | §7.2, §8.9 |
| `backup-37-wizard-choose`, `backup-38-strip-choose-states` | List; loading, panel error, no folder, unreachable, empty | §8.2 |
| `backup-39-wizard-prepare`, `backup-40-strip-prepare-phases` | Download at 42 %; the other phases, reduced motion | §8.3 |
| `backup-41-wizard-key`, `backup-42-strip-key-states` | Key of another Mac; key missing, errors, busy | §8.4 |
| `backup-43-wizard-preview`, `backup-44-wizard-preview-older` | Nothing lost; backup from an older version | §8.5 |
| `backup-45-wizard-preview-warnings` | 3 invoices and 2 calendar items | §8.5 |
| `backup-46a-wizard-preview-24-folded`, `backup-46b-wizard-preview-24-unfolded` | 24 invoices; unfolded, with the focus on the sixth | §8.5 |
| `backup-47a-wizard-confirm`, `backup-47b-wizard-confirm-warnings` | Focus on « Annuler » | §8.6 |
| `backup-48-wizard-restoring` | The maintenance banner is on behind it | §8.7 |
| `backup-49a-wizard-done`, `backup-49b-strip-done-restart` | Done; with invoices and the slot of #108; restart needed | §8.7 |
| `backup-50-wizard-error-newer`, `backup-51-strip-wizard-errors` | The error screens | §8.8 |
| `backup-52a-wizard-minimum-choose`, `backup-52b-wizard-minimum-preview`, `backup-52c-wizard-minimum-confirm` | 640 × 460 | §10 |
| `backup-53a-wizard-text-150-choose`, `backup-53b-wizard-text-150-key`, `backup-53c-wizard-text-150-preview` | 150 % | §10 |
| `backup-53d-wizard-text-200-choose`, `backup-53e-wizard-text-200-key`, `backup-53f-wizard-text-200-preview` | 200 %. `53e` is scrolled to its end | §10 |
| `backup-54-restore-screen-running`, `backup-55-restore-screen-restart` | Main window, everything covered | §8.9 |

There is no 36. `33c` uses « Dossiers », a placeholder page, because the file has no 200 % frame of Clients. Invoices, names and
counts are sample data. The restart banner in Réglages has no frame: it is `Settings / Banner` with the texts of §8.9.

## Departures from the UX spec

1. **Small text is not `legende`.** `legende` is the uppercase, letter-spaced 11 px group title. Progress, help, hints,
   folder type and list details use the 12/16 of `SettingRow`: `text-[0.75rem]/[1rem]`. It has no brand utility.
2. **Column width.** 488 px in the default window and 368 px at the minimum, as for the export.
3. **Key group buttons go under the text**, not at the right: two buttons do not fit beside the « unavailable » text.
4. **The unit has a fixed 44 px slot**, so that the four number fields line up.
5. **Option card texts share one height** side by side, so that both buttons sit on the same line. Not when stacked.
6. **The two dialogs « Saisir ma clé… »** have no title or main button in §4.1. The frames use those of §8.4:
   « Saisissez votre clé de secours » and « Continuer ». Accepted by `lead`.
7. **Key flow in larger text**: a hairline shows on the side where the body is cut. At 200 %, « Plus tard » and
   « Confirmer » share the row at equal widths.
8. **Wizard at 200 %**: the title scrolls with the body, and the way back takes its own line above « Annuler » and the main
   button. With a fixed title, one line of the list would be left.
9. **Height of the choose step**: 28rem while it loads or shows the list, so that nothing jumps. Without a list, the dialog
   takes the height of its message.

The « Backup failed » toast follows §7.2: « Voir les détails » is under the message, so the longest cause takes three lines
(`35`). « Annuler » stays beside its message.

`05` shows the key alone under the unreachable folder. With its last backup on 28/12, « Aucune sauvegarde depuis 3 jours »
is true too and comes before the key: the rule of §2.2 is right, not the frame.

`42`, « Accepted, but it does not open this backup », keeps the text of the key. The rule of §8.4 is right, not the frame: an
accepted key is dropped, so the field is empty. A key refused as invalid keeps its text.

No other copy was changed.

## Masters

On the **Components** page. Those marked new come from this work. Layout frames are local to the pages.
In the larger-text sections (`19a`, `19b`) the backup rows are plain frames, not instances: they stack, and an instance
cannot change its direction.

| Master | Status | Variants |
| --- | --- | --- |
| `Control / Number with unit` | new | `State` rest · focus · error · disabled |
| `Settings / Option card` | new | `Kind` iCloud Drive · iCloud unavailable · Other folder |
| `Settings / Backup row` | new | `State` verified · unverified · evicted · downloading |
| `Icon / key-round`, `Icon / shield-alert`, `Icon / cloud`, `Icon / cloud-download`, `Icon / folder` | new | none |
| `Window / Alert strip` | new, part B | `Tone` attention · error · success, `State` rest · in progress |
| `Control / Progress` | new, part B | `State` indeterminate · reduced motion. `Control / Progress bar` stays the determinate one |
| `Toast / Action` | new, part B | none |
| `Window / Wizard` | new, part B | none. A reference for the shell: the frames hold local copies, as an instance cannot hold another body |
| `Radio`, `Toast / Success`, `Toast / Error`, `Control / Progress bar` | existing, part B | |
| `Button / Secondary`, `Record / Confirm dialog`, `Menu / Item`, `Checkbox`, `Settings / Inline error`, `Settings / Saved feedback`, `Settings / Banner`, `Onboarding / Progress step` | existing | |

Icons are Lucide 1.82.0 (`lucide-react`), `strokeWidth={1.5}` and `aria-hidden`. In that version `shield-alert` is an alias
of `shield-exclamation-point`: the frames draw the same shape.

## Element to token or class

`globals.css` resets Tailwind's type scale: `text-sm`, `text-xs` and `font-medium` produce nothing. Use the names below.
Sizes in rem follow the text size; `gap-*`, `px-*` and `p-*` steps are fixed px. Buttons are those of `ui-kit/buttons.ts`.

### Status card

| Element | Classes / tokens |
| --- | --- |
| Group and card | `SettingGroup`, unchanged |
| Every row | `px-4 py-(--reglages-ligne-padding-y)`, the same 12 × 16 whatever it holds |
| Headline | `flex items-start gap-2`; icon `size-[1rem] shrink-0` in a one-line slot; title `corps-fort text-foreground`; body `corps text-foreground`, 2 below |
| Tint, attention | the row's background, edge to edge: `bg-statut-attention-fond`, icon `text-statut-attention` |
| Tint, integrity | `bg-statut-erreur-fond`, icon `text-statut-erreur` |
| No tint | `check` `text-statut-succes`; `clock` `text-muted-foreground` |
| Button on a tint | `ON_TINT_SECONDARY_BUTTON`, right, aligned with the title |
| Other problem | a plain row: icon `text-statut-attention`, title `corps text-foreground`, `SECONDARY_BUTTON` |
| Facts | one row; lines 8 apart; label `corps text-muted-foreground`, value `corps tabular-nums text-foreground` at the right |
| Footer | `SECONDARY_BUTTON` left, `PRIMARY_BUTTON` right, 8 between the status text and the button |
| Status text | `text-[0.75rem]/[1rem] text-muted-foreground`, icon `size-[0.875rem]`: `loader-circle`, or `check` `text-statut-succes` |

### Folder, list and schedule

| Element | Classes / tokens |
| --- | --- |
| Option cards | grid of two equal columns, `gap-3`; one column under 25.5rem |
| Option card | `rounded-(--rayon-moyen) border border-border bg-card p-4`, `gap-3`; icon `text-muted-foreground`; title `corps-fort`; text `corps` |
| Its button and hint | `SECONDARY_BUTTON w-full`; hint `text-[0.75rem]/[1rem] text-muted-foreground` |
| Unavailable | the button only at `opacity-50`; texts keep full contrast |
| Folder row | `folder` `text-muted-foreground`; name `corps-fort truncate`; type `text-[0.75rem]/[1rem] text-muted-foreground` |
| Notes | one more row: `info` `text-muted-foreground`, `corps text-foreground`, no tint |
| Menu | the kit `dropdown-menu`, right edge on the button's; the hint is under the disabled entry, inside the menu |
| Error under the cards | 8 below: `circle-alert` `size-[0.875rem]`, `corps text-destructive` |
| Backup row | date `corps-fort tabular-nums`; details `text-[0.75rem]/[1rem] text-muted-foreground`, wrap, « · » ends the item before it |
| Details icons | `size-[0.875rem]`: `check` `text-statut-succes`, `cloud` and `cloud-download` `text-muted-foreground` |
| « Voir les 70 sauvegardes… » | `TEXT_BUTTON`, its text aligned with the rows |
| Skeleton | bars `rounded bg-surface-separateur` |
| Number field | `h-[1.75rem] w-[4.5rem] rounded-(--rayon-petit) border border-input bg-card text-right tabular-nums corps` |
| Unit | `corps`, 8 after the field, `w-[2.75rem]` at every size |
| Invalid | `border-destructive`; message under the help, `text-[0.75rem]/[1rem] text-destructive` with `circle-alert` |
| Above 48 h | under the help: `info` `text-muted-foreground`, `text-[0.75rem]/[1rem] text-foreground` |
| Setting that cannot be read | no frame: the row takes the layout of the list's read error, with the setting name in `corps-fort` above the message |
| « Enregistré » | `SavedFeedback`, left of the field |

### Recovery key

| Element | Classes / tokens |
| --- | --- |
| Dialog | `w-(--kit-modale-largeur) rounded-(--rayon-grand) border border-border bg-card shadow-flottant` |
| Size limits | `max-w-[calc(100vw-2rem)] max-h-[calc(100vh-2rem)]`, as the frames and the kit dialogs; the body scrolls, title and buttons do not |
| Title | `titre-section text-foreground` |
| Key block | `rounded-(--rayon-moyen) border border-input bg-background p-4`; key `font-mono text-[0.8125rem]/[1.125rem] whitespace-pre`, selectable |
| Key block in onboarding | the same with `bg-card` |
| Buttons | two `SECONDARY_BUTTON`, `gap-2`; stacked only where they do not fit side by side (`19e` stacks them too early) |
| « Clé enregistrée… » | `check` `text-statut-succes`, `corps text-foreground` |
| Errors | `circle-alert`, `corps text-destructive`, under the buttons or the checkbox |
| Advice | `corps text-muted-foreground` |
| « Après confirmation… » | `corps-fort`, 24 above it, then the kit `Checkbox` |
| Key field | the kit `Textarea` with `font-mono`, 3 lines; focus is the kit outline, without offset |
| Confirm dialogs | `ConfirmDialog`, `DESTRUCTIVE_BUTTON` |

### Onboarding

The container, progress and footer of #46 are unchanged. The body uses the same cards, folder row and key block, 32 under the
intro. « J’ai déjà des sauvegardes Harvey » is a `TEXT_BUTTON`, with its help under it in `text-[0.75rem]/[1rem]
text-muted-foreground`. The failure is a `Notice` in the attention tone with an `ON_TINT_SECONDARY_BUTTON` inside.

### Alert strip

| Element | Classes / tokens |
| --- | --- |
| Strip | `flex flex-wrap items-start gap-2 border-b border-border px-6 py-2`, between the toolbar and the scroll area |
| Tone | `bg-statut-attention-fond`, `bg-statut-erreur-fond` or `bg-statut-succes-fond` |
| Icon | `size-[1rem] shrink-0`, `text-statut-attention`, `-erreur` or `-succes`, centred on the first line |
| Text | one paragraph, `min-w-[20rem] flex-1 text-foreground`: title `corps-fort`, then body `corps` |
| Buttons | 28 px high, `px-2`, `gap-2`: `ON_TINT_SECONDARY_BUTTON`, then `GHOST_BUTTON` with `hover:bg-marque-accent-teinte`, as its own hover does not show on a tint. When wrapped, they align with the text |
| In progress | `loader-circle` `size-[1rem]` and `corps text-foreground`, in the place of the button |

### Chip and toasts

| Element | Classes / tokens |
| --- | --- |
| Chip | the #45 chip, unchanged: label `corps-fort`, value `corps`. Neutral takes `clock` `text-muted-foreground` |
| Toast action | `TEXT_BUTTON` with `-ml-1`, 8 under the message, so that its label lines up with the text. No countdown bar |
| Toast position | 16 under the strip while it shows, else 16 under the toolbar (unchanged). The strip's height varies: measure it. Not drawn |

### Wizard

| Element | Classes / tokens |
| --- | --- |
| Dialog | `w-[34rem] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-2rem)]`, `rounded-(--rayon-grand) border border-border bg-card shadow-flottant` |
| Title | `titre-section`, `px-6 pt-4 pb-2`; on result and error screens an icon `size-[1.25rem]` before it, `gap-2` |
| Body | `px-6 py-2`, blocks 16 apart, `overflow-y-auto`; a `border-border` hairline on each side where it is cut |
| Footer | `px-6 py-4 gap-2`: way back at the left (`GHOST_BUTTON`), « Annuler », then the main button |
| « Choisir un fichier… » | `SECONDARY_BUTTON` at the left; the main button when there is no list |
| Backup list | radio group in a `SettingGroup` card; row `px-4 py-(--reglages-ligne-padding-y) gap-3`; texts and icons of the backup row |
| Panel error | in the footer, 12 above the buttons: `circle-alert`, `corps text-destructive` |
| Date or file name, percentage | `corps text-muted-foreground`, `tabular-nums` |
| Progress bar | 6 px high, track `bg-border`, fill `bg-primary`. Unknown: a 35 % segment that travels; reduced motion: still, half filled |
| Key field | as in « Recovery key » above |
| Warnings | `Notice`, attention; title `corps-fort`, body `corps` |
| Lost items | columns 5.75rem, 5rem, rest, `gap-3`: number `font-mono`, or kind `corps-fort`; date `corps tabular-nums`; name `corps truncate` |
| « Afficher les 24 factures » | `TEXT_BUTTON` in the notice |
| Confirm | main button `DESTRUCTIVE_BUTTON`; each warning is `triangle-alert` `text-statut-attention` and `corps` |
| Result icons | `circle-check` `text-statut-succes`, `triangle-alert` `text-statut-attention`, `circle-alert` `text-statut-erreur` |
| Slot of #108 | the dashed box is not UI: nothing shows when it is empty |

### Restore screen

The opening screen of #40: `bg-background`, a column of 30rem centred in the window, spinner or `triangle-alert` 20 px, `h1`
`titre-page`, text `corps text-muted-foreground`, then `PRIMARY_BUTTON` « Quitter » when a restart is needed.

### Larger text

- Buttons take `WRAPPING_BUTTON`. In the narrow column they fill the row and go under the text.
- Facts put the value under its label.
- At the minimum window, progress goes on its own line above the footer buttons.
- Number field: at 200 % in the default window it narrows a little and the unit stays beside it (`19b`). At 640 px and
  200 % the unit goes under it.
- Key step: when a key is refused, the message scrolls into view. At 200 % it would stay hidden under the footer.
- The folder name truncates at the end (`19b` cuts it in the middle: the text here is right); its full form is in the accessible name and in a tooltip.

### Printed sheet

Fixed black on white, never a theme token: margins 20 mm, title 22/28 pt, headings 13/18 pt, text 11/16 pt in Inter, key
14/21 pt in the mono font, in a 1 px black frame.

## To extend in the code

`Notice` needs an `error` tone (its `TONES` has attention and success only). `SettingRow` needs the options of §11 note 4.

## Contrast (WCAG 2.2 AA)

Computed from `brand/tokens.json`, rounded down. Text needs 4.5:1, a control border or a meaningful icon 3:1.

| What | Foreground | Background | Light | Dark | Needs |
| --- | --- | --- | --- | --- | --- |
| Titles, texts, dates, values, key field | `--texte-principal` | `--surface-surface` | 16.68:1 ✓ | 13.56:1 ✓ | 4.5:1 |
| Section title, onboarding title, key in the dialog | `--texte-principal` | `--surface-fond` | 14.93:1 ✓ | 14.77:1 ✓ | 4.5:1 |
| Labels, help, hints, list details, advice | `--texte-secondaire` | `--surface-surface` | 6.63:1 ✓ | 6.50:1 ✓ | 4.5:1 |
| Group titles, onboarding intro and help | `--texte-secondaire` | `--surface-fond` | 5.94:1 ✓ | 7.08:1 ✓ | 4.5:1 |
| Headline on the attention tint, first-backup notice | `--texte-principal` | `--statut-attention-fond` | 13.96:1 ✓ | 12.17:1 ✓ | 4.5:1 |
| Headline on the error tint | `--texte-principal` | `--statut-erreur-fond` | 13.52:1 ✓ | 12.37:1 ✓ | 4.5:1 |
| Error messages in a card or a dialog | `--statut-erreur` | `--surface-surface` | 6.24:1 ✓ | 7.35:1 ✓ | 4.5:1 |
| Error messages under the cards, in onboarding | `--statut-erreur` | `--surface-fond` | 5.59:1 ✓ | 8.00:1 ✓ | 4.5:1 |
| Text buttons in a card | `--marque-primaire` | `--surface-surface` | 10.20:1 ✓ | 7.39:1 ✓ | 4.5:1 |
| Text button in onboarding | `--marque-primaire` | `--surface-fond` | 9.13:1 ✓ | 8.05:1 ✓ | 4.5:1 |
| Primary button label | `--marque-sur-primaire` | `--marque-primaire` | 10.20:1 ✓ | 8.12:1 ✓ | 4.5:1 |
| Destructive button label | `--marque-sur-primaire` | `--statut-erreur` | 6.24:1 ✓ | 8.07:1 ✓ | 4.5:1 |
| Selected menu entry | `--marque-primaire-teinte-texte` | `--marque-primaire-teinte` | 9.37:1 ✓ | 9.35:1 ✓ | 4.5:1 |
| Attention icon on its tint | `--statut-attention` | `--statut-attention-fond` | 4.66:1 ✓ | 7.37:1 ✓ | 3:1 |
| Attention icon in a plain row | `--statut-attention` | `--surface-surface` | 5.57:1 ✓ | 8.21:1 ✓ | 3:1 |
| Integrity icon on its tint | `--statut-erreur` | `--statut-erreur-fond` | 5.06:1 ✓ | 6.71:1 ✓ | 3:1 |
| Success icon in a card | `--statut-succes` | `--surface-surface` | 5.56:1 ✓ | 7.90:1 ✓ | 3:1 |
| Success icon in onboarding | `--statut-succes` | `--surface-fond` | 4.97:1 ✓ | 8.60:1 ✓ | 3:1 |
| Field, checkbox and button borders in a card | `--surface-bordure-controle` | `--surface-surface` | 3.88:1 ✓ | 4.25:1 ✓ | 3:1 |
| Key block border | `--surface-bordure-controle` | `--surface-fond` | 3.48:1 ✓ | 4.63:1 ✓ | 3:1 |
| Button border on the attention tint | `--surface-bordure-controle` | `--statut-attention-fond` | 3.25:1 ✓ | 3.82:1 ✓ | 3:1 |
| Focus ring in a card | `--marque-accent` | `--surface-surface` | 5.88:1 ✓ | 7.70:1 ✓ | 3:1 |
| Focus ring in onboarding | `--marque-accent` | `--surface-fond` | 5.26:1 ✓ | 8.39:1 ✓ | 3:1 |
| Strip, success text | `--texte-principal` | `--statut-succes-fond` | 14.15:1 ✓ | 12.01:1 ✓ | 4.5:1 |
| « Afficher les 24 factures » on the attention tint | `--marque-primaire` | `--statut-attention-fond` | 8.53:1 ✓ | 6.64:1 ✓ | 4.5:1 |
| Strip, success icon | `--statut-succes` | `--statut-succes-fond` | 4.71:1 ✓ | 7.00:1 ✓ | 3:1 |
| Button border on the error tint | `--surface-bordure-controle` | `--statut-erreur-fond` | 3.15:1 ✓ | 3.88:1 ✓ | 3:1 |
| Focus ring on the attention tint | `--marque-accent` | `--statut-attention-fond` | 4.92:1 ✓ | 6.92:1 ✓ | 3:1 |
| Attention icon on the restore screen | `--statut-attention` | `--surface-fond` | 4.98:1 ✓ | 8.94:1 ✓ | 3:1 |
| Progress fill on its track | `--marque-primaire` | `--surface-bordure` | 6.72:1 ✓ | 5.89:1 ✓ | 3:1 |

Disabled controls (50 %) are exempt. Card and row borders are decorative. No state relies on colour alone: each has its icon
and its words.
