# UI notes — BlockNote editor (#50)

Hi-fi frames for task 2 of `ux-brief.md`, on top of ux's decisions in `ux-notes.md`. Source: Harvey.figcraft (Google Drive), page
« Éditeur (#50) · hi-fi ». Every colour there is bound to the `Harvey · Couleurs` variables (modes Clair / Sombre) and
dark frames only switch the mode. The PNGs next to this file are 1× exports:

| Frame | Light | Dark |
| --- | --- | --- |
| Compact field: empty, filled, focus, read-only, disabled, error, error + focus, long (scroll) | `editor-compact-light.png` | `editor-compact-dark.png` |
| Long document: every block, text and background colours, placeholder | `editor-document-light.png` | `editor-document-dark.png` |
| Slash menu: open, filtered `/tit`, no result, keyboard-selected and scrolled | `slash-menu-light.png` | `slash-menu-dark.png` |
| Formatting toolbar: on a selection, pressed, keyboard focus + tooltip, colour picker, block type | `toolbar-light.png` | `toolbar-dark.png` |
| Link popover: create, edit with « Ouvrir », error « Lien non autorisé » | `link-popover-light.png` | `link-popover-dark.png` |
| Side menu: hover, block menu, drag between blocks, drag as child, callout type menu, the 4 callouts | `side-menu-light.png` | `side-menu-dark.png` |
| Paste notice: media only, links only, both, one link (document) | `paste-notice-light.png` | `paste-notice-dark.png` |

`hifi-src/` holds the generator that wrote the page. It targets Harvey.figcraft: set `HARVEY_VARS` to that file's
`variable.export` JSON (colours bind to its `Harvey · Couleurs` variables by name, so no copy is created) and
`HARVEY_STYLES` to `hifi-src/harvey-styles.json` (token text style → the file's `Harvey/…` text style; a layer is linked
only when it uses the token style unchanged). Then `bun hifi-src/build.ts out.json`, delete the old page in
Harvey.figcraft and import `out.json` there. Change the frames there, not by hand, or the two drift apart. It reads the lucide icons of the
`lucide-react` version `ui/package.json` pins, from `ui/node_modules` (run `bun install` in `ui/` first).

## Brand changes made for this feature

Asked for by the ADR-006 theming review (heading scale and bold in notes). In `brand/tokens.json`, regenerated:

- `note-titre-2`: Newsreader 22/28, weight 500 → `--texte-note-titre-2-*` (H2 in the document).
- `note-titre-3`: Newsreader 18/27, weight 600 → `--texte-note-titre-3-*` (H3 in the document).
- Newsreader weight 600 added to the reading font, bundled in `ui/src/styles/fonts.css` (`latin` and `latin-ext`,
  upright and italic), so bold, bold italic and H3 are never synthesised. `globals.css` has the `note-titre-2` and
  `note-titre-3` utilities.

Added to Harvey.figcraft, nothing existing changed: text styles `Harvey/Note/Titre 2` and `Harvey/Note/Titre 3` (next
to `Harvey/Note/Titre`), and the 20 `liste/*` and `liste/*-fond` colours in `Harvey · Couleurs`, which the brand guide
did not carry yet.

## Colours: BlockNote names → tokens

`theme.css` sets `--bn-colors-highlights-<name>-text` and `-background`. Every name gets its own pair, so the colour
menu never shows two identical swatches (the spike reused `prune` for purple and pink).

| BlockNote | Label (menu) | Text | Background |
| --- | --- | --- | --- |
| `gray` | Gris | `--texte-secondaire` | `--surface-separateur` |
| `brown` | Brun | `--liste-taupe` | `--liste-taupe-fond` |
| `red` | Rouge | `--liste-bordeaux` | `--liste-bordeaux-fond` |
| `orange` | Orange | `--liste-rouille` | `--liste-rouille-fond` |
| `yellow` | Jaune | `--liste-ocre` | `--liste-ocre-fond` |
| `green` | Vert | `--liste-sauge` | `--liste-sauge-fond` |
| `blue` | Bleu | `--liste-ardoise` | `--liste-ardoise-fond` |
| `purple` | Violet | `--liste-indigo` | `--liste-indigo-fond` |
| `pink` | Rose | `--liste-prune` | `--liste-prune-fond` |

- `gray` takes the neutral tokens on purpose: no list colour is grey, and `ardoise` is the blue. `olive` and `pin` are
  unused. This differs from the spike (gray → ardoise, blue → indigo, purple and pink → prune).
- Contrast, light / dark: text colour on `--surface-surface` 5.8–9.2 / 5.3–8.0; text colour on its own background
  4.8–7.2 / 4.8–6.4; `--texte-principal` on any background 13.0–14.5 / 10.9–12.7. All AA.
- « Par défaut » is `--texte-principal` on no background. In the picker the current swatch has a 2 px `--ring` border.

## Surfaces, borders, radii

| Element | Fill | Border | Radius |
| --- | --- | --- | --- |
| Compact field | `--card` (`--surface-surface`) | 1 px `--surface-bordure` (`--input`) | `--rayon-moyen` |
| Compact, read-only | none | none, no padding | n/a |
| Document page | `--surface-surface` (the page is the field, no frame) | n/a | n/a |
| Menus (slash, block type, block, callout type), colour picker, link popover, toolbar | `--popover` | 1 px `--surface-bordure` | `--rayon-moyen` |
| Menu row, toolbar button, field in the popover, language pill | hover/active `--marque-accent-teinte` (`--bn-colors-hovered` and `-selected`) | n/a | `--rayon-petit` |
| Slash row icon tile | none | 1 px `--surface-bordure` | `--rayon-petit` |
| Tooltip | `--texte-principal` | none | `--rayon-petit` |
| Code block | `--surface-fond` | 1 px `--surface-bordure` | `--rayon-moyen` |
| Inline code | `--surface-separateur` | none | `--rayon-petit` |
| Table | header row `--surface-fond` | 1 px `--surface-bordure` around and between cells | `--rayon-petit` |
| Quote | none | left 2 px `--surface-bordure` | n/a |
| Divider | 1 px `--surface-bordure` | n/a | n/a |
| Callout | `--statut-<variant>-fond` | 1 px `--statut-<variant>` | `--rayon-moyen` |
| Checkbox | unchecked `--surface-surface`, checked `--marque-accent` (tick `--surface-surface`) | `--texte-secondaire` / `--marque-accent` | `--rayon-petit` |
| Drag ghost | `--surface-surface` at 60 % | 1 px `--surface-bordure` | `--rayon-petit` |

Callout variants: info `--statut-info`, warning `--statut-attention`, success `--statut-succes`, error `--statut-erreur`,
icons `info`, `triangle-alert`, `circle-check`, `circle-x` (lucide, 16, in the variant colour). Never colour alone.

Floating elements (menus, toolbar, popover, picker, ghost) use `--ombre-flottant`: point BlockNote's shadow variables at
it, not at `--surface-bordure`.

The shadcn components BlockNote renders should take only the brand radii: `rounded-sm` and `rounded-md` → `--rayon-petit`,
`rounded-lg` and `rounded-xl` → `--rayon-moyen`. No 8 px or 14 px.

## Spacing and sizes

All from `--espace-*` (4, 8, 12, 16, 24, 32), sizes as sums of them:

- Compact field padding `--espace-2` × `--espace-3`; label to field `--espace-2`; field to error `--espace-2`.
  Min height 2 lines: `calc(2 * var(--texte-corps-interligne) + 2 * var(--espace-2))`; max 8 lines, same formula, then
  scroll inside.
- Document column `--texte-note-corps-largeur-max`, centred; block padding `--espace-1` top and bottom; H1 `--espace-6`
  above, H2 and H3 `--espace-4` above; list indent per level `--espace-6`; marker column `--espace-6`.
- Gutter for the side menu: two 24 px targets (`--espace-6`) + `--espace-1`, left of the column.
- Callout padding `--espace-3` / `--espace-4`, icon button `--espace-6`, gap `--espace-2`. Code block padding
  `--espace-2` / `--espace-4`.
- Menus: padding `--espace-1`; row height 36 (`--espace-8` + `--espace-1`), row padding `--espace-2`, icon tile
  `--espace-6`, icon `--espace-4`; slash menu width 288 and max height 340 (ux); group header padding `--espace-2`.
- Toolbar: padding and gap `--espace-1`, buttons 28 (`--espace-6` + `--espace-1`), icons `--espace-4`.
- Link popover: width 360, padding and gap `--espace-2`, field height 32 (`--espace-8`).
- Paste notice: `--espace-2` under the editor, icon `--espace-4`, gap `--espace-2`.

Line widths and fixed component sizes are not brand tokens (lead's decision, no new tokens). front declares them once,
as editor-local custom properties at the top of `theme.css` with a comment, and uses only those names:

- `--editor-trait-fin`: 1 px, every border and the divider.
- `--editor-trait-anneau`: 2 px, the focus ring, the quote rule and the drop indicator.
- Fixed sizes, as named custom properties or constants in the same place: slash menu width 288 and max height 340
  (ux), link popover width 360, block type and callout type menus 220, block menu 200.

## Text styles

| Where | Style |
| --- | --- |
| Compact body | `corps` (Inter 13/18); bold 600 |
| Compact H1 / H2–H3 | `titre-carte` / `corps-fort` |
| Document body | `note-corps` (Newsreader 18/27); bold 600; italic from the italic face |
| Document H1 / H2 / H3 | `note-titre` / `note-titre-2` / `note-titre-3` |
| Code block, inline code | `mono`; inline code in the document at `0.85em` of the body, line height of the body |
| Code language label, Markdown hints in the slash menu, shortcut in a tooltip | `mono-petit` |
| Menu rows, toolbar labels, popover, tooltip, table cells, notice | `corps` (table header `corps-fort`) |
| Slash group headers, picker and callout menu headers | `legende` |
| Form label | `corps-fort`; error message `corps` in `--statut-erreur` |

Menus, toolbars and popovers are always `--font-ui`, also in the document: set `--bn-font-family` to `--font-ui` and
keep the serif on `.bn-editor` only.

Placeholder « Saisissez « / » pour les commandes… »: body style in `--texte-secondaire` (6.6:1 light, 6.5:1 dark).
Links: `--marque-primaire`, underlined (10.2:1 / 7.4:1). Quote text `--texte-secondaire`. Checked task text
`--texte-secondaire`, not struck.

Code syntax (Shiki `css-variables` theme), set on the code block, by Shiki variable:

| Shiki variable | Token | In JSON |
| --- | --- | --- |
| `--shiki-token-keyword` | `--liste-indigo` | keys, with their quotes |
| `--shiki-token-string`, `--shiki-token-string-expression` | `--liste-sauge` | string values (Shiki scopes them `string.quoted`, so `-expression`) |
| `--shiki-token-constant` | `--liste-rouille` | numbers, `true`, `false`, `null` |
| `--shiki-token-punctuation`, `--shiki-token-comment` | `--texte-secondaire` | `:` and `,` |
| `--shiki-foreground`, `--shiki-token-function`, `--shiki-token-parameter`, `--shiki-token-link` | `--texte-principal` | braces, brackets |

Set every variable in the table: the theme writes `var(--shiki-…)` with no fallback, so an unset one drops to the
inherited colour. The frames draw `{ } [ ]` in `--texte-secondaire`, but Shiki gives them `--shiki-foreground` (no
theme rule matches `punctuation.definition.dictionary`): follow this table, not the frame, for the brackets.

## Focus, selection, states

- **Focus ring**: 2 px `--ring` (`--marque-accent`) outside, on the compact frame, toolbar buttons, the callout icon
  button and the popover field (5.9:1 light, 7.7:1 dark). The document column has no ring. In error the ring is
  `--destructive`. One rule for every interactive element inside the note.
- **Text selection**: `::selection` on the editor = `--marque-primaire-teinte` background, `--marque-primaire-teinte-texte`
  text (12.0:1 in both themes). Do not leave the macOS accent.
- **Selected and hovered menu row**: `--marque-accent-teinte` with `--texte-principal` (13.7:1 / 11.2:1). Not the solid
  `primary` bar of the spike.
- **Pressed toolbar button** (`aria-pressed`): `--marque-accent-teinte` fill, icon `--marque-accent`.
- **Error** (compact): border `--destructive`, message with `circle-alert` under the field.
- **Disabled**: the whole field at 60 % opacity. **Read-only**: no fill, border or padding.
- **Drag**: source block at 40 % opacity, ghost at 60 % with `--ombre-flottant`, drop indicator 2 px `--ring` with a
  ring dot (`--espace-2`) at its start; as a child the indicator starts `--espace-6` further right.

## Motion

Menus, popover, toolbar and the notice fade in and out over `--duree` with `--courbe`; the drop indicator and ghost
follow the pointer with no transition. Under `prefers-reduced-motion` `--duree` is `0ms` (`tokens.css`), so nothing
animates: use `--duree` everywhere instead of a duration of your own. The paste notice stays 6 s, then fades over
`--duree`.

## Departure from spec.md

- Spec item 4 says every BlockNote colour maps to a list palette token (`--liste-*` / `--liste-*-fond`). `gray` maps to
  the neutral pair `--texte-secondaire` / `--surface-separateur` instead: the list palette has no grey, and taking
  `ardoise` for it would leave `blue` without its own colour. The other eight names follow the spec. Confirmed by lead;
  spec item 4 now says so, and front's mapping test checks this table.

## Departures from ux-notes.md (accepted by lead)

- Paste notice in `corps` (13/18) with a 16 px icon, not 12 px with a 14 px icon: those sizes are not tokens.
- Compact field radius `--rayon-moyen` (10), not 8: 8 is not a brand radius.
- Compact min height 2 lines + padding = 52, not 64 (`corps` lines are 18).
