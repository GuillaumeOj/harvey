# Duplicate warning: frames and tokens (#60)

> **Draft, 30 December 2026.** Nothing is drawn yet: sizes are to be checked against the frames, then this note goes.

How the panel of [`../ux-brief.md`](../ux-brief.md) looks: each element with its token or class, the French copy, the
contrast, and what the brief left open. Light and dark use the same classes; only the token values change.

## Panel (`Form / Duplicate warning`)

| Element | Token or class |
| --- | --- |
| Box | `bg-statut-attention-fond rounded-(--rayon-moyen) p-3`, column, `gap-2`; last child of the modal body, 16 px under the last field (the body's `gap-4`), full width (432) |
| Title | `triangle-alert` 16 in `text-statut-attention` (`ICON`, in `ICON_SLOT`) + `corps-fort text-foreground`, `gap-2` |
| List | `ul`, one `li` per candidate; hairline `border-surface-bordure-controle` between two rows, `py-2` |
| Kind icon | `user` / `building-2` 16, `text-muted-foreground`, on the first line of the name |
| Name | `corps-fort text-foreground`, wraps (`overflow-wrap: anywhere`), never cut |
| « Archivée » | `Record / Pill`, `Kind=archived`, after the name, `gap-2`; goes to the next line when there is no room |
| Criteria | `corps text-muted-foreground`, under the name, joined by « · » |
| Actions | `ON_TINT_SECONDARY_BUTTON` + `WRAPPING_BUTTON`, 32 px, `gap-2` |
| Focus ring | `FOCUS_RING` |

Placing the actions:

- « Ouvrir la fiche » alone: at the right of the row, centred on it.
- With « Utiliser ce contact »: both on their own line under the criteria, aligned with the name, « Utiliser ce contact »
  first.
- At 150 %: always on their own line; they wrap onto two lines if needed.

## Checking

| Case | Look |
| --- | --- |
| No panel yet, after 200 ms | « Recherche de doublons… », 12 / 16 (`text-[0.75rem]/[1rem]`) `text-muted-foreground` with a 14 px `loader-circle`, placed in the body's 24 px bottom padding, out of the flow: nothing moves |
| Panel on screen | the panel stays; `loader-circle` takes the place of `triangle-alert`, same box |

`loader-circle` turns with `animate-spin`, as in the submit button, and stays still with reduced motion.

## Modal

- Submit button: `PRIMARY_BUTTON`, « Créer quand même » while candidates are shown, « Créer » otherwise.
- The `↩ Créer` hint of the footer keeps its short label: with the longer button there is no room for « Créer quand même »
  twice in 432 px.

## Copy

Existing keys are reused where there is one. The others are proposals for the catalog.

| Key | French |
| --- | --- |
| `contacts.duplicates.title.one` | Un contact semblable existe déjà |
| `contacts.duplicates.title.other` | {n} contacts semblables existent déjà |
| `contacts.duplicates.criterion.email` | Même courriel |
| `contacts.duplicates.criterion.phone` | Même téléphone |
| `contacts.duplicates.criterion.siren` | Même SIREN |
| `contacts.duplicates.open` | Ouvrir la fiche |
| `contacts.duplicates.open.label` | Ouvrir la fiche : {name} |
| `contacts.duplicates.use` | Utiliser ce contact |
| `contacts.duplicates.use.label` | Utiliser ce contact : {name} |
| `contacts.duplicates.checking` | Recherche de doublons… |
| `contacts.duplicates.submit` | Créer quand même |
| `contacts.archived.badge` (#58) | Archivée |

The `.label` keys are the accessible names. They start with the visible text (WCAG 2.5.3) and are not drawn.

## Contrast (WCAG 2.2 AA)

Text needs 4.5, non-text needs 3. Computed from the variables of the design file.

| Use | Pair | Needs | Light | Dark |
| --- | --- | --- | --- | --- |
| Title, name | `texte/principal` on `statut/attention-fond` | 4.5 | 13.96 | 12.18 |
| Criteria, kind icon, « Archivée » | `texte/secondaire` on `statut/attention-fond` | 4.5 | 5.56 | 5.84 |
| Title icon | `statut/attention` on `statut/attention-fond` | 3 | 4.66 | 7.38 |
| Button border, pill border, row hairline | `surface/bordure-controle` on `statut/attention-fond` | 3 | 3.25 | 3.82 |
| Focus ring | `marque/accent` on `statut/attention-fond` | 3 | 4.93 | 6.92 |
| Button label | `texte/principal` on `surface/surface` | 4.5 | 16.68 | 13.56 |
| Button label, hover | `texte/principal` on `marque/accent-teinte` | 4.5 | 13.72 | 11.25 |
| « Recherche de doublons… » and its icon | `texte/secondaire` on `surface/surface` | 4.5 | 6.64 | 6.50 |
| « Créer quand même » | `marque/sur-primaire` on `marque/primaire` | 4.5 | 10.20 | 8.12 |

The tint itself is faint on the card (1.20 light, 1.11 dark). It carries no meaning alone: the icon and the title do.
`surface/separateur` and `surface/bordure` barely show on the tint (1.01 to 1.27), so the row hairline does not use them.

## Choices the brief left open

1. **The panel can be below the fold.** The modal is at most 85 % of the window height: 680 px in a window of 800. The
   person modal is already 592, which leaves 88 px, less than one candidate needs. So the body scrolls to show the panel
   (agreed with `lead`, for the user to look at):
   - only when the panel first appears, not when the candidates change later;
   - the field being typed in stays visible, and focus does not move;
   - if the panel is too tall, its title and first row are enough;
   - no animation with « Réduire les animations ».
2. **Colour of the hairline**: `surface/bordure-controle`, see above.
3. **First « checking » state**: « Recherche de doublons… », in the bottom padding of the body, only after about 200 ms
   (agreed with `lead`, for the user to look at).
4. **Footer hint**: stays « Créer ».

## Frames (to draw)

| Page › section | Frames, each in light and dark |
| --- | --- |
| Components › Controls and forms | master `Form / Duplicate warning` and its variants |
| People › Create | checking; one candidate (window of 800, body scrolled to the panel); three candidates, one archived |
| Companies › Create | one candidate by SIREN with another name; several candidates |
| UI kit › Duplicate warning (new section) | with « Utiliser ce contact »; five candidates; long name; two criteria; text at 150 % |
