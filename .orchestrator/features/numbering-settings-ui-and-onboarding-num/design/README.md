# Numbering screens: hi-fi frames (#72)

Source: the shared `Harvey.figcraft` (Google Drive), pages **Settings · Numbering** (01 to 15) and **Onboarding** (16 to
19). Light on the left, dark on the right. Frame names start with the number of §11 of [`numbering-ux.md`](numbering-ux.md).
The PNGs here are exports of those frames. Behaviour, copy, focus and VoiceOver are in `numbering-ux.md`; this file gives
the look, and says where the frames depart from that spec.

## Files

Each file exists as `-light.png` and `-dark.png`, at ×2. « Whole » means drawn taller than the window, so that all the
content shows. In a strip, the English captions name the state: they are not UI.

| File | Shows | UX spec |
| --- | --- | --- |
| `numbering-01a-preset-year-window`, `numbering-01b-preset-year-whole` | « Année et numéro » at rest, 760 × 540, then whole with « Factures » | §1, §2.1, §3, §5 |
| `numbering-02a-minimum-window`, `numbering-02b-minimum-whole` | The same at 640 × 460, then whole | §1 |
| `numbering-03-preset-area-year` | « Domaine et année » with the area picker, whole | §3, §5 |
| `numbering-04-custom-unsaved` | « Personnalisé », valid, not saved; « Prochain numéro » disabled | §2.2, §2.3, §4.2 |
| `numbering-05-custom-errors` | Several errors, a checked option that became impossible, disabled options | §2.3, §4.1 |
| `numbering-06-custom-100-characters` | Counter, clipped field, wrapped reference | §2.2, §3 |
| `numbering-07-strip-preview` | First load, errors, failed call, area without a code, no active area | §3 |
| `numbering-08-strip-footer` | The seven states of the footer | §4.2 |
| `numbering-09-strip-cards-chips` | Cards, chips and width stepper: every state | §2.1, §2.2 |
| `numbering-10-strip-next-number` | The eight states of « Prochain numéro » | §5 |
| `numbering-11-dialog-next-number` | Confirmation, per area, focus on « Annuler » | §5 |
| `numbering-12a-dialog-leave-can-save`, `numbering-12b-dialog-leave-cannot-save` | Leaving with changes, with and without « Enregistrer » | §6 |
| `numbering-13-maintenance` | Custom form disabled under the banner | §8 |
| `numbering-14a-loading`, `numbering-14b-read-error` | Skeleton; `SectionBoundary` error | §3 |
| `numbering-15a-text-150-preset`, `numbering-15b-text-150-custom` | Text at 150 %, 640 wide, whole | §8 |
| `numbering-15c-text-200-preset`, `numbering-15d-text-200-custom` | Text at 200 %, 760 wide, whole | §8 |
| `numbering-16a-onboarding-default` | Step 4 of 5, a preset in force | §7 |
| `numbering-16b-onboarding-custom-in-force`, `numbering-16c-onboarding-custom-preset-picked` | A custom format in force; then a preset picked | §7 |
| `numbering-16d-onboarding-failed-save` | Failed save, focus on « Continuer » | §7 |
| `numbering-17a-onboarding-text-150`, `numbering-17b-onboarding-text-200` | 640 px of content, larger text | §7, §8 |
| `numbering-18a-onboarding-done-skipped`, `numbering-18b-onboarding-done-complete` | End step: numbering skipped; nothing skipped | §7 |
| `numbering-19a-new-steps-prompt`, `numbering-19b-onboarding-single-step` | « Nouvelles étapes » over the dashboard; « Étape 1 sur 1 » with « Terminer » | §7 |

`16b` to `16d` and `17a`, `17b` are drawn taller than their window so that everything shows: the real window keeps its height and its
body scrolls. Names, areas and numbers are sample data.

## Departures from the UX spec

1. **Larger text at 200 % is drawn at 760, not 640.** The sidebar is `14rem`: at 200 % it takes 448 px, and a 640 px
   window would leave a 144 px column. That is a limit of the settings window, not of this section. 150 % is drawn at 640
   (256 px column). Decided by the user: accepted here, the sidebar at large text
   gets its own issue.
2. **Small text is not `legende`**, as the first spec said. `legende` is the uppercase 11 px group title. Card lines, help, hints, « Prochaine
   référence » and status texts use `text-[0.75rem]/[1rem]`, as in Sauvegarde.
3. **Hover of a card is `surface-separateur`**, where the first spec had `surface-survol`. On `survol` the empty circle has a contrast of
   2.77:1 in light, under the 3:1 of AA. On `separateur` it has 3.13:1, and the kit buttons already use that hover.
4. **Reset and scope sit side by side** when the card is at least 25.5rem wide, one under the other below. The custom form is shorter.
5. **The status text of the footer wraps on two 1rem lines** beside the buttons: two lines are as high as a button, so the
   footer does not jump. Under 25.5rem of card, it goes above the buttons.
6. **The area picker is `15.5rem` wide**, so that « Droit de la famille (sans code) » is not cut. Longer names truncate at
   the end: the reason stays readable in the warning under it.
7. **« Référence obtenue »**: the reference is an `inline-block`, so it moves to the next line whole before it breaks.

No copy was changed.

## Masters

On the **Components** page.

| Master | Status | Variants |
| --- | --- | --- |
| `Radio / Card` | new | `State` rest · hover · focus · disabled · selected · selected+focus · selected+disabled |
| `Onboarding / Preset row` | new | `Layout` wide · stacked, `State` rest · hover · selected · selected+focus. In code, the same component as `Radio / Card` |
| `Button / Token chip` | new | `State` rest · hover · focus · disabled |
| `Control / Stepper` | new | `State` rest · focus · disabled |
| `Record / Confirm dialog with alternative` | new | none. `ConfirmDialog` with `alternative`: three stacked buttons |
| `Icon / circle` | new | none |
| `Radio / Option`, `Radio`, `Control / Input`, `Control / Select 36`, `Button / Secondary`, `Record / Confirm dialog`, `Settings / Inline error`, `Settings / Placeholder`, `Onboarding / Progress step`, `Onboarding / Message slot` | existing | |

Icons are Lucide (`lucide-react`), `strokeWidth={1.5}` and `aria-hidden`.

## Element to token or class

`globals.css` resets Tailwind's type scale: `text-sm`, `text-xs` and `font-medium` produce nothing. Use the names below.
Sizes in rem follow the text size; `gap-*`, `px-*` and `p-*` steps are fixed px. Icons of 1rem and 0.875rem are `ICON` and
`ICON_14` (`lib/controlClasses.ts`).

### Format card

| Element | Classes / tokens |
| --- | --- |
| Groups | `SettingGroup`; 24 between groups, 12 between the two cards of « Dossiers » |
| Block of a card | `p-4`, `gap-3`, hairline `border-border` between blocks |
| Block title (« Format », « Prochain numéro ») | `corps-fort text-foreground` |
| Cards | grid of two equal columns, `gap-3`; one column under 22rem |
| Card | `rounded-(--rayon-moyen) border border-border bg-card p-3`; at least `6.5rem` high; same height in a row |
| Its texts | name `corps-fort`; line `text-[0.75rem]/[1rem] text-muted-foreground`, 4 under it; example `font-mono text-[0.8125rem]/[1.125rem]` at the bottom |
| Its mark | `size-[1rem]`, top right: `circle` in `text-input`; selected, `circle-check` in `text-primary` |
| Selected | 2 px `border-primary` drawn inside, so that nothing moves (border plus 1 px inset ring, for example) |
| Hover | `bg-surface-separateur` |
| Focus | `FOCUS_RING` (`lib/controlClasses.ts`): 2 px, offset 2, outside the border. Also for the chips and the stepper |
| Summary line | `corps text-muted-foreground` |
| Field « Modèle » | the kit `Input`, `h-[2.25rem] font-mono`; `border-destructive` when invalid |
| Counter, hint | `text-[0.75rem]/[1rem] text-muted-foreground`, counter `tabular-nums`; `info` `size-[0.875rem]` |
| Errors | `InlineError` with `alert={false}`: `circle-alert` `size-[0.875rem]`, `text-destructive`, 6 apart |
| Chips | wrapping row, `gap-2`. Chip: `h-[1.75rem] rounded-(--rayon-petit) border border-input bg-card px-2 gap-1.5`, hover `bg-surface-separateur`; `max-w-full`, the label wraps at 200 % |
| Chip texts | label `corps`; token `font-mono text-[0.75rem]/[1rem] text-muted-foreground` |
| Width stepper | `h-[1.75rem] rounded-(--rayon-petit) border border-input bg-card`; buttons `w-[1.75rem]` with `minus` and `plus` at `0.875rem`; value `w-[2.25rem] text-center tabular-nums`; at the right of its label, under it in one column |
| Reset, scope | `RadioOptions`, options 8 apart, title `corps-fort`. Unavailable: the radio only at `opacity-50`, label and reason at full contrast |

### Preview, footer, next number

| Element | Classes / tokens |
| --- | --- |
| « Prochaine référence » | `text-[0.75rem]/[1rem] text-muted-foreground` |
| Reference | `font-mono text-[1.25rem]/[1.625rem] text-foreground select-text`, breaks anywhere |
| Picker | the kit select, `h-[2.25rem] w-[15.5rem]`; under the reference and full width below 25.5rem |
| Skeleton | the bars of `SkeletonRow` (`settings/SettingRow.tsx`) |
| Warning | `Notice`, tone attention: `bg-statut-attention-fond`, `triangle-alert` in `text-statut-attention`, `ON_TINT_SECONDARY_BUTTON` under the text |
| Failed call | `circle-alert` in `text-destructive`, `corps`, `SECONDARY_BUTTON` at the right |
| Notice of the footer | `info` `text-muted-foreground`, `corps text-muted-foreground` |
| Status text | `text-[0.75rem]/[1rem] text-muted-foreground`; saved: `SavedFeedback`; failed: `InlineError` with its `role="alert"` |
| Footer buttons | `SECONDARY_BUTTON`, `PRIMARY_BUTTON`, `gap-2`; stacked at full width in larger text |
| Number field | the kit `Input`, `h-[2rem] w-[8.75rem] max-w-full font-mono`, beside « Appliquer », `gap-2` |
| Reason when disabled | `info`, `text-[0.75rem]/[1rem] text-foreground`; field and button at `opacity-50` |
| « Factures » | `receipt` `size-[1.25rem]` and `corps`, both `text-muted-foreground`, centred, about 72 high |

### Dialogs and onboarding

| Element | Classes / tokens |
| --- | --- |
| Dialogs | `ConfirmDialog`; paragraphs 8 apart; initial focus on « Annuler » |
| Leave, can be saved | `alternative`: « Enregistrer » primary, then « Annuler » and « Abandonner », stacked at full width, `gap-2` |
| Row of the step | same border, hover, focus and selection as a card; `px-4 py-3 gap-3`, rows 8 apart; kit radio at the left; example beside the name, under the texts when the column is under 24rem |
| « Votre format actuel » | `rounded-(--rayon-moyen) bg-surface-separateur px-4 py-3`; title `corps-fort`, pattern in mono, sentence `corps text-muted-foreground`, `TEXT_BUTTON` |
| Sentence under the rows | `corps text-muted-foreground` |
| Container, progress, footer, error slot | those of #46, unchanged |

## Contrast (WCAG AA)

Computed from the tokens. Text needs 4.5:1; icons, control borders and the focus ring need 3:1.

| Pair | Light | Dark | Needs |
| --- | --- | --- | --- |
| Text on a card | 16.68 | 13.56 | 4.5 |
| Secondary text on a card | 6.64 | 6.50 | 4.5 |
| Text on a hovered card, a chip or « Votre format actuel » (`separateur`) | 13.42 | 12.10 | 4.5 |
| Secondary text on the same | 5.34 | 5.80 | 4.5 |
| « Conserver mon format actuel » on the same | 8.21 | 6.60 | 4.5 |
| Text on the window background | 14.93 | 14.77 | 4.5 |
| Secondary text on the window background | 5.94 | 7.08 | 4.5 |
| Label of a primary button | 10.20 | 8.12 | 4.5 |
| Selected section in the sidebar | 9.38 | 9.36 | 4.5 |
| Error text on a card | 6.25 | 7.35 | 4.5 |
| Text on the attention tint | 13.96 | 12.18 | 4.5 |
| Text on the error tint | 13.53 | 12.38 | 4.5 |
| Secondary text on the error tint | 5.38 | 5.93 | 4.5 |
| Selected border and `circle-check` on a card | 10.20 | 7.40 | 3 |
| Empty circle, field and chip border on a card | 3.89 | 4.26 | 3 |
| Empty circle on a hovered card | 3.13 | 3.80 | 3 |
| Focus ring on a card | 5.89 | 7.71 | 3 |
| Focus ring on the window background | 5.27 | 8.39 | 3 |
| Attention icon on its tint | 4.66 | 7.38 | 3 |
| Error icon on its tint | 5.07 | 6.71 | 3 |
| `check` of « Enregistré » on a card | 5.56 | 7.90 | 3 |

The 1 px border of a card that is not selected is 1.52 in light and 1.26 in dark. It is decorative: the circle identifies
the control. Disabled controls are at 50 % and exempt; their reason is always at full contrast.
