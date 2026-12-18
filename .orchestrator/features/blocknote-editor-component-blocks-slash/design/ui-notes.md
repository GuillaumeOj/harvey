# UI notes — BlockNote editor (#50)

Hi-fi frames for task 2 of `ux-brief.md`, on top of ux's decisions in `ux-notes.md`. Source: Harvey.figcraft (Google Drive), page
« Editor (#50) · hi-fi » (ux's frames are on « Editor (#50) · low-fi »). Annotations are in English; the UI strings
in the frames stay French. Every colour there is bound to the `Harvey · Couleurs` variables (modes Clair / Sombre) and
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
only when it uses the token style unchanged). Then `bun hifi-src/build.ts out.json` (it also writes `out.bind.json`), delete the old page in
Harvey.figcraft and import `out.json` there. Two steps after the import: an imported colour range inside a text loses its
variable, so run `selection.bindColorVariable` for each entry of `out.bind.json` (variable → text id = first frame id + its
index, character range); then `text.refit` the 14 frames. The headless engine has no Inter: load the Inter TTFs
(`text.loadFont`, family « Inter », styles Light, Regular, Medium, Semi Bold) before importing or exporting, or every UI
text renders in a fallback font.

Each paragraph is one text node that wraps at a fixed width with auto height; bold, italic, code, links and colours are
style ranges inside it. Inline backgrounds (code, selection, highlight colours) are drawn by a copy of the node behind
it, transparent except for those ranges. Change the frames there, not by hand, or the two drift apart. It reads the lucide icons of the
`lucide-react` version `ui/package.json` pins, from `ui/node_modules` (run `bun install` in `ui/` first).

## Brand changes made for this feature

Asked for by the ADR-006 theming review (heading scale and bold in notes). In `brand/tokens.json`, regenerated:

- `note-titre-2`: Newsreader 22/28, weight 500 → `--texte-note-titre-2-*` (H2 in the document).
- `note-titre-3`: Newsreader 18/27, weight 600 → `--texte-note-titre-3-*` (H3 in the document).
- Newsreader weight 600 added to the reading font, bundled in `ui/src/styles/fonts.css` (`latin` and `latin-ext`,
  upright and italic), so bold, bold italic and H3 are never synthesised. `globals.css` has the `note-titre-2` and
  `note-titre-3` utilities.
- `surface/bordure-controle` and `marque/selection` (task 649, approved by the user); since the
  rebase onto main, shadcn `--input` is the control border, as #42 set it: see « Brand tokens » under Contrast. Both are also variables in `Harvey · Couleurs`, and the brand guide's
  « 02 · Couleur » and « 06 · Jetons de design » frames show them.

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
| Compact field | `--card` (`--surface-surface`) | 1 px `--surface-bordure-controle` (see Contrast) | `--rayon-moyen` |
| Compact, read-only | none | none, no padding | n/a |
| Document page | `--surface-surface` (the page is the field, no frame) | n/a | n/a |
| Menus (slash, block type, block, callout type), colour picker, link popover, toolbar | `--popover` | 1 px `--surface-bordure` | `--rayon-moyen` |
| Menu row, toolbar button, language pill | hover `--marque-accent-teinte`; keyboard-active option adds a 2 px inside `--marque-accent` ring | n/a | `--rayon-petit` |
| Pressed toolbar button (`aria-pressed`) | `--marque-accent`, icon and label `--surface-surface` | n/a | `--rayon-petit` |
| Field in the link popover | `--surface-surface` | 1 px `--surface-bordure-controle`; focus 2 px `--ring` | `--rayon-petit` |
| Slash row icon tile | none | 1 px `--surface-bordure` | `--rayon-petit` |
| Tooltip | `--texte-principal` | none | `--rayon-petit` |
| Code block | `--surface-fond` | 1 px `--surface-bordure` | `--rayon-moyen` |
| Inline code | `--surface-separateur` | none | `--rayon-petit` |
| Table | header row `--surface-fond` | 1 px `--surface-bordure` around and between cells | `--rayon-petit` |
| Quote | none | left 2 px `--surface-bordure-controle` | n/a |
| Divider | 1 px `--surface-bordure-controle` | n/a | n/a |
| Colour swatch | the colour | 1 px `--surface-bordure-controle`; current one 2 px `--ring` | `--rayon-petit` |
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
- **Text selection**: `::selection` on the editor = `--editor-selection` background (`var(--marque-selection)`, see
  Contrast), `--marque-primaire-teinte-texte` text (8.3:1 / 6.6:1); links in it stay `--marque-primaire` (6.5:1 / 4.6:1).
  Do not leave the macOS accent.
- **Hovered menu row**: `--marque-accent-teinte` with `--texte-principal` (13.7:1 / 11.2:1). **Keyboard-active option**
  (slash menu, block type menu, callout type menu): the same fill plus a 2 px `--marque-accent` ring inside (5.9:1 /
  7.7:1), because the tint alone is 1.2:1 against the menu. Not the solid `primary` bar of the spike.
- **Pressed toolbar button** (`aria-pressed`): solid `--marque-accent` fill, icon and label `--surface-surface` (5.9:1 /
  7.7:1). The tint fill was 1.2:1, too faint to show the state.
- **Icon + label**: `--espace-2` between an icon and its text in every button, menu row and notice (« Ouvrir »,
  « Supprimer le lien », toolbar labels, slash rows, paste notice, error message).
- **Error** (compact): border `--destructive`, message with `circle-alert` under the field.
- **Disabled**: the whole field at 60 % opacity. **Read-only**: no fill, border or padding.
- **Drag**: source block at 40 % opacity, ghost at 60 % with `--ombre-flottant`, drop indicator 2 px `--ring` with a
  ring dot (`--espace-2`) at its start; as a child the indicator starts `--espace-6` further right.
- **Table controls** (BlockNote's own, shown on table hover; no frame, added after the browser check):
  - The add-row and add-column bars are `--espace-4` thick, placed `--espace-1` outside the table and as long as its
    edge. They have a `--surface-separateur` fill, radius `--rayon-petit`, and a `plus` icon 16 in `--texte-secondaire`
    (5.3:1 / 5.8:1).
  - Hovered or focused, a bar takes the menu-row hover: `--marque-accent-teinte` fill with a `--texte-principal` icon
    (13.7:1 / 11.2:1), plus the focus ring when focused.
  - The row and column handles look like the block handle: `grip-vertical` / `grip-horizontal` 16 in
    `--texte-secondaire`, a 24 target, `--surface-separateur` on hover, and their menu styled like the block menu.
  - None of them uses a brand pink. `--marque-primaire-teinte` is for rows and `--marque-selection` for the text
    selection.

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
- Compact field border `--surface-bordure-controle`, not `--surface-bordure`: the contrast review (below) found 1.5:1.
  The low-fi frame A note now says the same.

## Contrast (WCAG 2.2 AA)

Every text / background pair and every non-text element of the frames, measured from `brand/tokens.json` in both themes.
Targets: 4.5:1 for text (3:1 for large text, not needed: all text passes 4.5), 3:1 for non-text UI and focus
indicators (1.4.11), AAA 7:1 for the document body. `a@0.7@b` means `a` at 70 % blended over `b`.

| Pair | Tokens | Target | Light | Dark | Result |
| --- | --- | --- | --- | --- | --- |
| Body text, document and compact | `texte/principal` on `surface/surface` | 4.5:1 | 16.68 | 13.56 | pass |
| Headings | `texte/principal` on `surface/surface` | 4.5:1 | 16.68 | 13.56 | pass |
| Secondary text: placeholder, quote, list markers, done task, notice, hints | `texte/secondaire` on `surface/surface` | 4.5:1 | 6.64 | 6.50 | pass |
| Secondary text on the board / code block | `texte/secondaire` on `surface/fond` | 4.5:1 | 5.94 | 7.08 | pass |
| Group header (legende 11 px) | `texte/secondaire` on `surface/surface` | 4.5:1 | 6.64 | 6.50 | pass |
| Markdown hint in the active menu row | `texte/secondaire` on `marque/accent-teinte` | 4.5:1 | 5.46 | 5.39 | pass |
| Menu row label, active | `texte/principal` on `marque/accent-teinte` | 4.5:1 | 13.72 | 11.25 | pass |
| Link | `marque/primaire` on `surface/surface` | 4.5:1 | 10.20 | 7.40 | pass |
| Link inside selection | `marque/primaire` on `marque/selection` | 4.5:1 | 6.49 | 4.57 | pass |
| Text in selection | `texte/principal` on `marque/selection` | 4.5:1 | 10.62 | 8.38 | pass |
| Text in selection, `primaire-teinte-texte` | `marque/primaire-teinte-texte` on `marque/selection` | 4.5:1 | 8.33 | 6.56 | pass |
| Inline code | `texte/principal` on `surface/separateur` | 4.5:1 | 13.42 | 12.10 | pass |
| Code block text | `texte/principal` on `surface/fond` | 4.5:1 | 14.93 | 14.77 | pass |
| Code: keys (indigo) | `liste/indigo` on `surface/fond` | 4.5:1 | 8.25 | 5.73 | pass |
| Code: strings (sauge) | `liste/sauge` on `surface/fond` | 4.5:1 | 5.20 | 8.68 | pass |
| Code: numbers (rouille) | `liste/rouille` on `surface/fond` | 4.5:1 | 5.37 | 6.46 | pass |
| Code: punctuation | `texte/secondaire` on `surface/fond` | 4.5:1 | 5.94 | 7.08 | pass |
| Table header text | `texte/principal` on `surface/fond` | 4.5:1 | 14.93 | 14.77 | pass |
| Callout text, info | `texte/principal` on `statut/info-fond` | 4.5:1 | 13.83 | 12.44 | pass |
| Callout text, warning | `texte/principal` on `statut/attention-fond` | 4.5:1 | 13.96 | 12.18 | pass |
| Callout text, success | `texte/principal` on `statut/succes-fond` | 4.5:1 | 14.15 | 12.02 | pass |
| Callout text, error | `texte/principal` on `statut/erreur-fond` | 4.5:1 | 13.53 | 12.38 | pass |
| Text colour gray | `texte/secondaire` on `surface/surface` | 4.5:1 | 6.64 | 6.50 | pass |
| Text colour brown | `liste/taupe` on `surface/surface` | 4.5:1 | 5.86 | 6.40 | pass |
| Text colour red | `liste/bordeaux` on `surface/surface` | 4.5:1 | 7.21 | 5.31 | pass |
| Text colour orange | `liste/rouille` on `surface/surface` | 4.5:1 | 6.00 | 5.93 | pass |
| Text colour yellow | `liste/ocre` on `surface/surface` | 4.5:1 | 5.75 | 7.76 | pass |
| Text colour green | `liste/sauge` on `surface/surface` | 4.5:1 | 5.81 | 7.97 | pass |
| Text colour blue | `liste/ardoise` on `surface/surface` | 4.5:1 | 5.79 | 6.26 | pass |
| Text colour purple | `liste/indigo` on `surface/surface` | 4.5:1 | 9.22 | 5.26 | pass |
| Text colour pink | `liste/prune` on `surface/surface` | 4.5:1 | 6.29 | 5.48 | pass |
| Background gray | `texte/principal` on `surface/separateur` | 4.5:1 | 13.42 | 12.10 | pass |
| Background brown | `texte/principal` on `liste/taupe-fond` | 4.5:1 | 13.98 | 11.51 | pass |
| Background red | `texte/principal` on `liste/bordeaux-fond` | 4.5:1 | 13.17 | 12.39 | pass |
| Background orange | `texte/principal` on `liste/rouille-fond` | 4.5:1 | 13.75 | 11.72 | pass |
| Background yellow | `texte/principal` on `liste/ocre-fond` | 4.5:1 | 14.47 | 10.97 | pass |
| Background green | `texte/principal` on `liste/sauge-fond` | 4.5:1 | 14.47 | 10.94 | pass |
| Background blue | `texte/principal` on `liste/ardoise-fond` | 4.5:1 | 13.92 | 11.52 | pass |
| Background purple | `texte/principal` on `liste/indigo-fond` | 4.5:1 | 12.99 | 12.72 | pass |
| Background pink | `texte/principal` on `liste/prune-fond` | 4.5:1 | 13.35 | 12.12 | pass |
| Error message, danger menu item | `statut/erreur` on `surface/surface` | 4.5:1 | 6.25 | 7.35 | pass |
| Tooltip label | `surface/surface` on `texte/principal` | 4.5:1 | 16.68 | 13.56 | pass |
| Tooltip shortcut at 70 % | `surface/surface@0.7@texte/principal` on `texte/principal` | 4.5:1 | 8.72 | 5.52 | pass |
| Focus ring | `marque/accent` on `surface/surface` | 3:1 | 5.89 | 7.71 | pass |
| Focus ring on the board | `marque/accent` on `surface/fond` | 3:1 | 5.27 | 8.39 | pass |
| Error border | `statut/erreur` on `surface/surface` | 3:1 | 6.25 | 7.35 | pass |
| Popover / menu border | `surface/bordure` on `surface/surface` | 3:1 | 1.52 ✗ | 1.26 ✗ | fail, exempt (below) |
| Table and code block borders | `surface/bordure` on `surface/surface` | 3:1 | 1.52 ✗ | 1.26 ✗ | fail, exempt (below) |
| Checkbox, unchecked border | `texte/secondaire` on `surface/surface` | 3:1 | 6.64 | 6.50 | pass |
| Checkbox, checked fill | `marque/accent` on `surface/surface` | 3:1 | 5.89 | 7.71 | pass |
| Checkbox tick | `surface/surface` on `marque/accent` | 3:1 | 5.89 | 7.71 | pass |
| Side menu + and handle icons | `texte/secondaire` on `surface/surface` | 3:1 | 6.64 | 6.50 | pass |
| Handle on hover | `texte/principal` on `surface/separateur` | 3:1 | 13.42 | 12.10 | pass |
| Drop indicator | `marque/accent` on `surface/surface` | 3:1 | 5.89 | 7.71 | pass |
| Toolbar icon | `texte/principal` on `surface/surface` | 3:1 | 16.68 | 13.56 | pass |
| Selection (fill) | `marque/selection` on `surface/surface` | 1.5:1 | 1.57 | 1.62 | pass |
| Callout border, info | `statut/info` on `statut/info-fond` | 3:1 | 5.58 | 7.12 | pass |
| Callout border, warning | `statut/attention` on `statut/attention-fond` | 3:1 | 4.66 | 7.38 | pass |
| Callout border, success | `statut/succes` on `statut/succes-fond` | 3:1 | 4.72 | 7.00 | pass |
| Callout border, error | `statut/erreur` on `statut/erreur-fond` | 3:1 | 5.07 | 6.71 | pass |
| Callout icon, info | `statut/info` on `statut/info-fond` | 3:1 | 5.58 | 7.12 | pass |
| Callout icon, warning | `statut/attention` on `statut/attention-fond` | 3:1 | 4.66 | 7.38 | pass |
| Selected swatch ring | `marque/accent` on `surface/surface` | 3:1 | 5.89 | 7.71 | pass |
| Scrollbar | `surface/bordure` on `surface/surface` | 3:1 | 1.52 ✗ | 1.26 ✗ | fail, exempt (below) |
| Compact field border, rest | `surface/bordure-controle` on `surface/surface` | 3:1 | 3.89 | 4.26 | pass |
| Compact field border, on the board | `surface/bordure-controle` on `surface/fond` | 3:1 | 3.48 | 4.64 | pass |
| Control border on the sidebar (any Harvey field there) | `surface/bordure-controle` on `surface/barre-laterale` | 3:1 | 3.13 | 4.64 | pass |
| Link popover field border, rest | `surface/bordure-controle` on `surface/surface` | 3:1 | 3.89 | 4.26 | pass |
| Quote rule | `surface/bordure-controle` on `surface/surface` | 3:1 | 3.89 | 4.26 | pass |
| Divider | `surface/bordure-controle` on `surface/surface` | 3:1 | 3.89 | 4.26 | pass |
| Swatch border | `surface/bordure-controle` on `surface/surface` | 3:1 | 3.89 | 4.26 | pass |
| Pressed toolbar button, fill | `marque/accent` on `surface/surface` | 3:1 | 5.89 | 7.71 | pass |
| Pressed toolbar button, icon and label | `surface/surface` on `marque/accent` | 4.5:1 | 5.89 | 7.71 | pass |
| Active menu option, 2 px ring | `marque/accent` on `surface/surface` | 3:1 | 5.89 | 7.71 | pass |
| Active menu option, ring on its tint | `marque/accent` on `marque/accent-teinte` | 3:1 | 4.84 | 6.39 | pass |

What failed before this review and what changed:

- `--surface-bordure` on the surface is 1.52:1 light and 1.26:1 dark (1.36 / 1.37 on `--surface-fond`). It was the
  compact field border, the link field border, the quote rule, the divider and the swatch borders: those identify a
  control or carry meaning, so they now use the brand token `--surface-bordure-controle` (3.9:1 / 4.3:1), through
  `--editor-bordure-controle` (see Brand tokens below).
- `--marque-accent-teinte` as the only marker of a state was 1.22:1 / 1.21:1: the pressed toolbar button is now a solid
  `--marque-accent` fill, and the keyboard-active option of a menu gets a 2 px `--marque-accent` ring.
- Kept on `--surface-bordure`, marked « exempt »: popover, menu and toolbar outlines, table and code block borders and
  the scrollbar. They are decorative boundaries; the content inside them (text, icons) identifies the element, and
  1.4.11 does not require a boundary there.
- Selection fill `--marque-primaire-teinte` was 1.40:1 light and 1.13:1 dark against the surface: hard to see in dark.
  1.4.11 does not cover the selection, but lead asked for ≥ 1.5:1. The editor now uses the brand token
  `--marque-selection` (1.57:1 / 1.62:1), with selected text ≥ 6.6:1 and links ≥ 4.57:1 on it.
- Exempt by rule: disabled field (60 %), drag ghost (60 %) and the dimmed source block (40 %).
- Text: nothing failed. Body text is AAA in both themes (16.7:1 / 13.6:1); the lowest text pair is the Markdown hint
  on the active menu row, 5.4:1.

### Brand tokens

The user approved the brand change (task 649), so the stand-ins are now brand tokens in `brand/tokens.json` (v1.1.0)
and in Harvey.figcraft's `Harvey · Couleurs` variables. front aliases its editor variables to them at the top of
`theme.css`, next to `--editor-trait-fin`:

```css
--editor-bordure-controle: var(--surface-bordure-controle);
--editor-selection: var(--marque-selection);
```

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `surface/bordure-controle` → `--surface-bordure-controle` | `#87807A`: 3.89:1 on the surface, 3.48:1 on the window, 3.13:1 on the sidebar | `#898078`: 4.26:1 / 4.64:1 / 4.64:1 | Every border that marks a control, in the editor and in every Harvey field. shadcn `--input` points at it (#42); `--border` and `--sidebar-border` stay on the decorative `--surface-bordure`. |
| `marque/selection` → `--marque-selection` | `#DFC9CC`: 1.57:1 on the surface; text 10.6:1, `primaire-teinte-texte` 8.3:1, link 6.5:1 | `#513C3C`: 1.62:1; text 8.4:1, `primaire-teinte-texte` 6.6:1, link 4.57:1 | Text selection fill only. |

`--marque-primaire-teinte` keeps its values (`#EBD5D8` / `#3D2126`): it fills `--accent` and `--sidebar-accent`,
and so it must keep `texte/secondaire` at 4.5:1 (4.76:1 / 5.73:1). No colour can be ≥ 1.5:1 on the surface and also
keep `texte/secondaire` at 4.5:1 on it: the ceiling is 4.43:1 light and 4.33:1 dark. That is why the selection is a
token of its own. It also keeps #40's pressed tint `primaire-teinte-appuye` a step deeper than rest.

Field and control borders use the control border. On main, #42 points shadcn `--input` at
`surface/bordure-controle`, so `border-input` is the control border, and the Harvey wrappers fill with
`surface/bordure` explicitly (`dark:bg-surface-bordure/30`). @blocknote/shadcn still fills with `--input`
(`dark:bg-input/30`), which would turn dark fields grey (`#423B37`, placeholder 4.33:1). So inside the editor,
`[data-harvey-editor]` scopes `--input` and `--color-input` back to `--surface-bordure`. Editor field borders name
`--editor-bordure-controle` explicitly, so they keep 3:1.
