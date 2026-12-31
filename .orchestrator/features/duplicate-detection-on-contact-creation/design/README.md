# Duplicate warning: frames and tokens (#60)

How the panel of [`../ux-brief.md`](../ux-brief.md) looks: each element with its token or class, the French copy, the
contrast, and what the brief left open. Light and dark use the same classes; only the token values change.

The frames are in the shared **`Harvey.figcraft`** (Google Drive, never in the repo), in a section « Duplicate warning » at
the end of the pages **People**, **Companies** and **UI kit**. The masters are on **Components**, section « Controls and
forms ». Sample data is fictitious.

## Panel (`Form / Duplicate warning`)

| Element | Token or class |
| --- | --- |
| Box | `bg-statut-attention-fond rounded-(--rayon-moyen) px-3 pt-3 pb-1`, column, `gap-1` (with the row's own 8 px, 12 px all round); last child of the modal body, 16 px under the last field (the body's `gap-4`), full width (432) |
| Title | `triangle-alert` 16 in `text-statut-attention` (`ICON`, in `ICON_SLOT`) + `corps-fort text-foreground`, `gap-2` |
| List | `ul`, one `li` per candidate; hairline `border-surface-bordure-controle` between two rows; row `py-2`, `gap-2` |
| Kind icon | `user` / `building-2` 16, `text-muted-foreground`, on the first line of the name |
| Name | `corps-fort text-foreground`, `wrap-anywhere`, never cut |
| « Archivée » | `Record / Pill`, `Kind=archived`; in code, the classes of the archived pill in `data-table/TableGrid.tsx` (not `StatusBadge`). After the name, `gap-2`; goes to the next line when there is no room |
| Criteria | `corps text-muted-foreground`, 2 px under the name, joined by « · » |
| Actions | `ON_TINT_SECONDARY_BUTTON` + `WRAPPING_BUTTON`, 32 px, `gap-2` |
| Focus ring | `FOCUS_RING` |

Placing the actions:

- « Ouvrir la fiche » alone: at the right of the row, centred on it.
- With « Utiliser ce contact »: both on their own line under the criteria, in the same column as the name, so there is no
  indent to compute. « Utiliser ce contact » is first.
- At 150 % the modal grows with the text (30 rem), so the layout is the same. The buttons wrap only if the window is too
  narrow for them.

The row is a master of its own, `Form / Duplicate candidate` (person or company; one or two actions), used by the panel.

## Checking

The 200 ms count from the start of the call, not from the keystroke: the 300 ms before it shows nothing, and the panel
stays unmarked.

| Case | Look |
| --- | --- |
| No panel yet, after 200 ms | « Recherche de doublons… », 12 / 16 (`text-[0.75rem]/[1rem]`) `text-muted-foreground`, after a `loader-circle` in `ICON_14`, `gap-2`; under the last field, in the modal's status line (below): nothing moves |
| Panel on screen, after 200 ms | the panel stays; `loader-circle` takes the place of `triangle-alert`, same box |

`loader-circle` turns with `animate-spin motion-reduce:animate-none`, as in `SaveFeedback` (#58).

## Modal (`QuickCreateModal`)

- **Status line**: a new optional slot, drawn over the bottom padding of the body, out of the flow. The modal owns the
  place, so the panel's code does not depend on the form around it (spec decision 14). The padding becomes `1.5rem`
  instead of `pb-6`: the same 24 px at 100 %, but it grows with the text, so the line always fits.
- **Submit button**: « Créer quand même » while candidates are shown, « Créer » otherwise. It needs its own prop, because
  in #58 the hint follows `submitLabel`.
- **Footer hint**: it shows the modal's usual verb, « Créer ». A label that changes for a moment changes only the button.
  With the longer button, 6 px are left between the hints and « Annuler ». This completes the rule of #58
  (`contacts-ux.md` §13), where the hint follows the submit verb.

## Copy

Proposals for the catalog. « Créer » is the existing `quick_create.submit`.

| Key | French |
| --- | --- |
| `contacts.duplicates.title.one` | Un contact semblable existe déjà |
| `contacts.duplicates.title.other` | {count} contacts semblables existent déjà |
| `contacts.duplicates.criterion.email` | Même courriel |
| `contacts.duplicates.criterion.phone` | Même téléphone |
| `contacts.duplicates.criterion.siren` | Même SIREN |
| `contacts.duplicates.open` | Ouvrir la fiche |
| `contacts.duplicates.open.label` | Ouvrir la fiche : {name} |
| `contacts.duplicates.use` | Utiliser ce contact |
| `contacts.duplicates.use.label` | Utiliser ce contact : {name} |
| `contacts.duplicates.checking` | Recherche de doublons… |
| `contacts.duplicates.submit` | Créer quand même |
| `contacts.archived.badge` | Archivée |

`contacts.archived.badge` is planned by #58 (`contacts-ux.md` §12) and not in `fr.json` yet: add it here if #58 has not
landed.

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

1. **The panel can be below the fold.** In a window of 800, the person modal has 88 px left and one candidate needs 108.
   So the body scrolls to show the panel (agreed with `lead`, for the user to look at):
   - only when the panel first appears, not when the candidates change later;
   - the field being typed in stays visible, and focus does not move;
   - if the panel is too tall, its title and first row are enough;
   - no animation with « Réduire les animations ».
2. **First « checking » state**: see « Checking » (agreed with `lead`, for the user to look at).
3. **The modal moves when its content grows** (decided by the user: accepted as drawn). It is centred, so its top goes up
   44 px between `people-80` and `people-81`, and the focused field 64 px with the scroll, as with the server-error banner.

## Files

PNG @2x, one `-light` and one `-dark` for each frame. The 150 % frame is drawn at ÷ 1.5 and exported ×3.

| Files | Page › section | Shows |
| --- | --- | --- |
| `people-80-new-person-checking-1200` | People › Duplicate warning | first check running |
| `people-81-new-person-one-candidate-scrolled-1200` | same | one candidate in a window of 800: the body has scrolled to the panel |
| `people-82-new-person-three-candidates-1200` | same | three candidates, one archived |
| `companies-80-new-company-one-candidate-siren-1200` | Companies › Duplicate warning | same SIREN, other name |
| `companies-81-new-company-several-candidates-1200` | same | three candidates, one archived |
| `kit-80-duplicate-warning-use-contact` | UI kit › Duplicate warning | with « Utiliser ce contact » (#59) |
| `kit-81-duplicate-warning-five-candidates` | same | the maximum |
| `kit-82-duplicate-warning-long-name` | same | a long name, archived |
| `kit-83-duplicate-warning-two-criteria` | same | two criteria |
| `kit-84-duplicate-warning-text-150` | same | text at 150 % |
| `components-form-duplicate-warning`, `components-form-duplicate-candidate` | Components › Controls and forms | the masters (one PNG each, light) |

« Checking » with a panel already on screen is the master's variant `State=checking again`.

In these PNGs the `↩` of the footer keycap is smaller than in the #58 ones: the Inter subset used for the export has no such
glyph. The layer in the design file is the same as in #58.
