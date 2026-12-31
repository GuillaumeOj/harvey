# Backup settings, key flow and onboarding step: hi-fi frames, part A (#66)

Source: the shared `Harvey.figcraft` (Google Drive), pages **Settings · Backup** and **Onboarding**. Light on the left,
dark on the right. Frame names start with `B` and the number of §12 of [`backup-ux.md`](backup-ux.md) (`B01`, `B02a`…).
The PNGs here are exports of those frames. Behaviour, copy, focus and VoiceOver are in `backup-ux.md`; this file gives the
look, and says where the frames depart from that spec. Part B (banner, chip, toasts, wizard, restore screen) comes later.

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

## Departures from the UX spec

1. **Small text is not `legende`.** `legende` is the uppercase, letter-spaced 11 px group title. Progress, help, hints,
   folder type and list details use the 12/16 of `SettingRow`: `text-[0.75rem]/[1rem]`. It has no brand utility.
2. **Column width.** 488 px in the default window and 368 px at the minimum, as for the export.
3. **Key group buttons go under the text**, not at the right: two buttons do not fit beside the « unavailable » text.
4. **The unit has a fixed 44 px slot**, so that the four number fields line up.
5. **Option card texts share one height** side by side, so that both buttons sit on the same line. Not when stacked.
6. **The two dialogs « Saisir ma clé… »** have no title or main button in §4.1. The frames use those of §8.4:
   « Saisissez votre clé de secours » and « Continuer ». `lead` to confirm.
7. **Key flow in larger text**: a hairline shows on the side where the body is cut. At 200 %, « Plus tard » and
   « Confirmer » share the row at equal widths.
8. **Status footer in larger text**: once stacked, « Sauvegarder maintenant » comes before « Restaurer… », where §10 puts the
   primary button last. `Tab` follows that order too (§2.5): stack them in the DOM, not with `flex-col-reverse` or `order`.

No other copy was changed.

## Masters

On the **Components** page. Eight are new, the rest existed. Layout frames are local to the pages.
In the larger-text sections (`19a`, `19b`) the backup rows are plain frames, not instances: they stack, and an instance
cannot change its direction.

| Master | Status | Variants |
| --- | --- | --- |
| `Control / Number with unit` | new | `State` rest · focus · error · disabled |
| `Settings / Option card` | new | `Kind` iCloud Drive · iCloud unavailable · Other folder |
| `Settings / Backup row` | new | `State` verified · unverified · evicted · downloading |
| `Icon / key-round`, `Icon / shield-alert`, `Icon / cloud`, `Icon / cloud-download`, `Icon / folder` | new | none |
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
| Unit | `corps`, 8 after the field, `w-[2.75rem]` |
| Invalid | `border-destructive`; message under the help, `text-[0.75rem]/[1rem] text-destructive` with `circle-alert` |
| Above 48 h | under the help: `info` `text-muted-foreground`, `text-[0.75rem]/[1rem] text-foreground` |
| « Enregistré » | `SavedFeedback`, left of the field |

### Recovery key

| Element | Classes / tokens |
| --- | --- |
| Dialog | `w-(--kit-modale-largeur) rounded-(--rayon-grand) border border-border bg-card shadow-flottant` |
| Size limits | `max-w-[calc(100vw-3rem)] max-h-[calc(100vh-3rem)]`; the body scrolls, title and buttons do not |
| Title | `titre-section text-foreground` |
| Key block | `rounded-(--rayon-moyen) border border-input bg-background p-4`; key `font-mono text-[0.8125rem]/[1.125rem] whitespace-pre`, selectable |
| Key block in onboarding | the same with `bg-card` |
| Buttons | two `SECONDARY_BUTTON`, `gap-2`; stacked at 200 % |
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

### Larger text

- Buttons take `WRAPPING_BUTTON`. In the narrow column they fill the row and go under the text; the primary one comes first
  in the status footer.
- Facts put the value under its label.
- At the minimum window, progress goes on its own line above the footer buttons.
- The folder name truncates at the end; its full form is in the accessible name and in a tooltip.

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

Disabled controls (50 %) are exempt. Card and row borders are decorative. No state relies on colour alone: each has its icon
and its words.
