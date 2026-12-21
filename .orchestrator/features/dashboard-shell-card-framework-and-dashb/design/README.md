# Dashboard: hi-fi frames, round 2 (#45)

## Source file

Shared Drive file `Harvey.figcraft`, page **Dashboard**. Every frame exists twice: light in the left column (x 0),
dark in the right column (x 1840), on the same row. The dark copy sets the `Harvey · Couleurs` collection to its
`Sombre` mode; no colour is copied. Top-level frames are at least 200 px apart (pairwise bounds check: 36 frames,
no pair closer than 160 px).

- **Bindings.** Every fill, stroke, icon stroke and focus-ring colour is bound to a `Harvey · Couleurs` variable,
  and the radii `petit` / `moyen` to `Harvey · Dimensions`. The only literal colours are the native traffic lights.
- **Components.** Icons are Lucide instances from the Components page. Round 2 adds three masters to
  « Icons · Lucide »: `Icon / refresh-cw`, `Icon / rotate-cw` and `Icon / bot`, converted from lucide-static with a
  1.5 stroke, not redrawn. Buttons and checkboxes are kit instances. Toolbar and sidebar are copies of the #40 shell
  (the 960 px frame uses the collapsed shell of « 03 Narrow window »).
- **Type.** New text style `Harvey/Chiffre` (Inter 24 / 32, Semi Bold), added to the Brand guide type scale (« 03 ·
  Typographie ») and to `brand/tokens.json` as `text.chiffre`. `bun brand/build-tokens.ts` now emits
  `--texte-chiffre-*`, and `ui/src/styles/globals.css` has `@utility chiffre` like the other text styles (its theme
  test requires one per text token). `legende` is not used on the dashboard.
- **Exports.** PNGs at 2×. D3 and D9 are drawn at the window width ÷ 1.5 and exported at 3×; see « 150 % frames ».

The spec is [`dashboard-ux.md`](dashboard-ux.md); the § numbers below refer to it.

## Files

| File | Frame | What it shows |
|---|---|---|
| `dashboard-01-full-1600-{light,dark}.png` | D1 | Wide, every section: chips (Sauvegarde OK, Agenda warning, Validations 3), banner, 6 tiles in a row (Facturé 62 %, En retard accented), strip with a running timer, Agenda (span 2) \| Rappels, Factures \| Prospects \| Dossiers |
| `dashboard-02-full-1200-{light,dark}.png` | D2 | Regular at 1200: tiles 3 per row, Agenda \| Rappels, Factures \| Prospects, Dossiers on the full row (one line per item) |
| `dashboard-02b-full-960-{light,dark}.png` | D2b | **Acceptance case**: 960 window, sidebar collapsed, 856 px box. Agenda \| Rappels and the three strip cells each on one row |
| `dashboard-03-full-narrow-150-{light,dark}.png` | D3 | Narrow: 1100 window at 150 % text, sidebar expanded (692 px box). Date under the h1, chips wrapped, tiles 2 per row, strip stacked, one card column |
| `dashboard-04-card-states-span1-{light,dark}.png` | D4 | Card at 360: loading, empty, error, content, warning accent, focus-visible on « Voir tout » and on « Réessayer » |
| `dashboard-05-card-states-span2-{light,dark}.png` | D5 | Same at 720 (span 2); « Réessayer » beside the message |
| `dashboard-06-m1-welcome-alone-{light,dark}.png` | D6 | M1 today: header and banner only (1200 × 800) |
| `dashboard-07-m1-welcome-prospects-backup-{light,dark}.png` | D7 | End of M1: Sauvegarde chip, banner, the Prospects donut in one cell of two |
| `dashboard-07b-m1-welcome-prospects-empty-backup-{light,dark}.png` | D7 variant | Same, Prospects empty line |
| `dashboard-08-m1-welcome-prospects-backup-1600-{light,dark}.png` | D8 | D7 at 1600 × 900, trailing cells empty |
| `dashboard-09-m1-welcome-narrow-150-{light,dark}.png` | D9 | M1 at 1100 × 700 and 150 %: date under the h1, banner actions under the text, Prospects full width |
| `dashboard-10-page-first-load-{light,dark}.png` | D10 | First load: h1 without the date, 3 chip pills, banner block, 6 tile skeletons, strip cells with bars, card skeletons |
| `dashboard-11-page-error-{light,dark}.png` | D11 | Page-level error, « Réessayer » focus-visible |
| `dashboard-12-tokens-{light,dark}.png` | D12 | Token specimens: skeletons, tile progress, card and accent, banner, link states, chip tones, donut gap |
| `dashboard-13-kpi-band-states-{light,dark}.png` | D13 | KPI band at 1312 and 672: content; objective not set, objective reached (108 %), En retard at 0, rate « — »; loading; error row |
| `dashboard-14-time-strip-states-{light,dark}.png` | D14 | Strip at 1312, 672 and narrow 440: running timer (« Arrêter » focus-visible), no timer / 0 h / « Tout est facturé », a cell loading and one in error (icon link focus-visible) |
| `dashboard-15-status-chips-states-{light,dark}.png` | D15 | Chips: Sauvegarde OK / warning / error, Agenda OK / warning, Validations, loading pills, hover, focus-visible, wrapped on two lines |
| `dashboard-16-prospects-donut-{light,dark}.png` | D16 | Donut card at 429 (legend right): 5 statuses, 1 status, 7 folded into « Autres », hover/focus on a legend row, empty, loading; at 300 (legend under): 5 and 7 statuses |

Round 1's `dashboard-04-card-states-compact`, `dashboard-05-card-states-wide` and `dashboard-12-card-tokens` are
gone (renamed to the files above).

## Token and class map

Type uses the brand text-style utilities only (`titre-page`, `titre-section`, `titre-carte`, `chiffre`, `corps`,
`corps-fort`, `mono`, `mono-petit`). `globals.css` resets `text-*` sizes and `font-*` weights, so `text-sm` or
`font-medium` produce nothing. Figures are tabular (`tabular-nums`). Sizes below are px at 100 % text; §1.3 wants
them in rem.

### Page and regions (§1)

| Element | Token / value | Class |
|---|---|---|
| Main background | `surface/fond` | `bg-background` |
| Page padding | 24 (`space/6`); the dashboard box (§1.4) is the content area **minus** this padding | `@container p-6` on one element: a size query measures the content box, so the breakpoints see the box inside the padding (856 at 960, 692 at 1100 / 150 %) |
| Column | max 1320, centred | `mx-auto w-full max-w-[82.5rem]` |
| Between regions | 24 | `gap-6` on the column |
| Inside a region (tiles, cards, both axes) | 12 | `gap-3` |
| Header row | h1 + date, baseline, `justify-between`, wraps; narrow: date under the h1, 4 apart. Switch on the container, not on wrapping: at 692 px (1100 / 150 %) the two still fit one row, yet D3 / D9 put the date under | `flex flex-col gap-1 @min-[30rem]:flex-row @min-[30rem]:flex-wrap @min-[30rem]:items-baseline @min-[30rem]:justify-between @min-[30rem]:gap-x-4` |
| h1 | `texte/principal` | `titre-page text-foreground` |
| Date | `texte/secondaire` | `corps text-muted-foreground` (absent with no data) |
| Header → chips | 12 | `gap-3` |
| Layout breakpoints | narrow < 30 rem, regular 30–67.99 rem, wide ≥ 68 rem of the box | `@min-[30rem]:…`, `@min-[68rem]:…` |
| Tiles per row | 2 / 3 / 6 (1 under 20 rem) | `grid grid-cols-1 @min-[20rem]:grid-cols-2 @min-[30rem]:grid-cols-3 @min-[68rem]:grid-cols-6` |
| Cards | 1 / 2 / 3 columns; Agenda `col-span-2` at wide, Dossiers `col-span-2` at regular | `grid grid-cols-1 @min-[30rem]:grid-cols-2 @min-[68rem]:grid-cols-3` |

Rows stretch to the tallest item (tiles, cards, strip cells): plain grid `stretch`, never `dense`.

### Status chips (§7, D15)

| Element | Token / value | Class |
|---|---|---|
| Row | wraps, 8 both ways | `flex flex-wrap gap-2` |
| Chip OK / neutral | `surface/surface`, 1 px `surface/bordure`, pill, min height 24, padding 3 × 8, icon → text 6 | `inline-flex items-center rounded-full border border-border bg-card min-h-6 px-2 py-[3px] gap-1.5` |
| Chip warning | `statut/attention-fond`, 1 px `statut/attention`; `triangle-alert` 14 `statut/attention` | `border-statut-attention bg-statut-attention-fond` |
| Text | label `corps-fort` + « · » + value `corps`, `texte/principal`, one text run | `corps` with a `corps-fort` span |
| Icons | `check` 14 `statut/succes`; `refresh-cw` and `bot` 14 `texte/secondaire`; trailing `chevron-right` 12 `texte/secondaire`; error: `circle-alert` 14 + trailing `rotate-cw` 12 | `size-3.5`, `size-3` |
| Hover | `surface/survol` | `hover:bg-surface-survol` |
| Focus-visible | `--ring` 2 px, 2 px offset (D15) | `FOCUS_RING` |
| Loading | pill 24 × 112, `surface/separateur` | `h-6 w-28 rounded-full bg-surface-separateur` |

### Banner (§8)

| Element | Token / value | Class |
|---|---|---|
| Block | `marque/primaire-teinte`, `rayon/moyen`, padding 12 × 16, no border | `rounded-(--rayon-moyen) bg-marque-primaire-teinte px-4 py-3` |
| Layout | text and actions on one row, `justify-between`, 16 apart; actions wrap under the text (8) when they don't fit; narrow: stacked | `flex flex-wrap items-center justify-between gap-x-4 gap-y-2` |
| Text | `h2` « Bienvenue dans Harvey. » styled inline `corps-fort` + sentence `corps`, both `marque/primaire-teinte-texte`, one run of text; the block is `role="group"` labelled by the `h2` (§8) | `div.corps.text-marque-primaire-teinte-texte` holding `h2.inline.corps-fort` and `p.inline` |
| Actions | primary, secondary, ghost; 8 apart | `flex flex-wrap gap-2` |
| Loading | 56 high, `surface/surface` + border, bars 10 px at 60 / 30 % | |

### KPI band (§3, D13)

| Element | Token / value | Class |
|---|---|---|
| Heading row | `h2` `titre-carte`, month `corps texte/secondaire` 8 after it (baseline); « Facturation › » at the right end | `flex items-baseline gap-2`, link `ms-auto` |
| Heading → tiles | 8 | `gap-2` |
| Tile | `surface/surface`, 1 px `surface/bordure`, `rayon/moyen`, padding 12 × 16, rows 2 apart | `rounded-(--rayon-moyen) border border-border bg-card px-4 py-3 flex flex-col gap-0.5` |
| Label | `corps texte/secondaire` | |
| Figure | `chiffre` (24 / 32, 600), `texte/principal`, tabular | `chiffre tabular-nums text-foreground` |
| Context | `corps texte/secondaire`; wraps | |
| Progress | track 4 px, radius 2, `surface/separateur`; fill `marque/primaire`; text after it, 8 apart; bar `aria-hidden` | `h-1 rounded-full bg-surface-separateur`, fill `bg-primary` |
| Reached | full bar, then `check` 12 `statut/succes` + « Objectif atteint · 108 % » on the next line | |
| No target | « Définir un objectif › » `corps-fort marque/primaire`, chevron 12 | |
| Warning tile | `statut/attention-fond`, 1 px `statut/attention`, `triangle-alert` 14 before the label (6) | |
| Loading | 96 high; bars 10 / 20 / 10 at 50 / 70 / 85 %, 10 apart | |
| Error | one 96 px row spanning the band: `circle-alert` 16 + message `corps-fort` + secondary « Réessayer » | |

### Time strip (§4, D14)

| Element | Token / value | Class |
|---|---|---|
| Strip | one `surface/surface` block, 1 px `surface/bordure`, `rayon/moyen`, clips; narrow: rows stacked; a `None` cell is not rendered and the others share the width | `grid overflow-hidden rounded-(--rayon-moyen) border border-border bg-card @min-[30rem]:grid-flow-col @min-[30rem]:auto-cols-fr` |
| Cell | padding 12 × 16, label row then figure row, 2 apart; 1 px `surface/separateur` rule on the left of every cell but the first (on top at narrow) | `px-4 py-3 border-surface-separateur border-t first:border-t-0 @min-[30rem]:border-t-0 @min-[30rem]:border-s @min-[30rem]:first:border-s-0` |
| Label row | 18 high; label `corps texte/secondaire`; control at the right end, overhanging the row (28 tall) so the cell stays ≈ 70 | `flex h-[1.125rem] items-center justify-between` |
| Figure | `titre-section`, tabular; timer in `mono` at 20 / 26 (JetBrains Mono Medium) | `titre-section tabular-nums` |
| Secondary | `corps texte/secondaire` (matter reference `mono`), 8 after the figure, baseline; wraps under it | `flex flex-wrap items-baseline gap-x-2` |
| « Arrêter » | ghost small: 28 high, padding 0 × 8, `square` 14 + `corps-fort`, `rayon/petit` | |
| Icon link | 28 × 28, `chevron-right` 16 `texte/secondaire`, `rayon/petit` | `size-7` |
| Narrow | rows stacked, 1 px `surface/separateur` between, ≈ 44 high, padding 10 × 16; label left, figure right, control at the end | |
| Cell loading | label + 20 px bar; error: `circle-alert` 14 + « Impossible de charger » + link-styled « Réessayer » | |

### Card (§5, D4, D5)

| Element | Token / value | Class |
|---|---|---|
| Card | `surface/surface`, 1 px `surface/bordure`, `rayon/moyen`, padding 16, header → body 12 | `rounded-(--rayon-moyen) border border-border bg-card p-4 flex flex-col gap-3` |
| Header | `h2` `titre-carte`, « Voir tout › » (`corps-fort marque/primaire`, chevron 14, 2 apart) at the right end, wraps under the title | `flex flex-wrap items-center justify-between gap-x-2 gap-y-1` |
| List rows | min 32, one line (two-line rows: padding 6), 1 px `surface/separateur` under each row but the last | `min-h-8 border-b border-surface-separateur last:border-b-0` |
| Columns, one-line rows | 8 apart. Dossiers (span 2): reference `mono` (content width) · title fills and truncates · client a fixed 200 column (12.5 rem), left-aligned, truncates · last activity a fixed 96 column (6 rem), right-aligned; client and last activity in `texte/secondaire`. Every row uses the same column widths, so the client and date line up from row to row. Agenda (span 2): time `mono` · title fills · matter reference `mono` at the end (fixed-width figures already line up) | row `flex items-center gap-2`; title `min-w-0 flex-1 truncate`; client `w-[12.5rem] shrink-0 truncate text-muted-foreground`; date `w-24 shrink-0 text-end tabular-nums text-muted-foreground` |
| Day heading (Agenda) | `corps-fort texte/secondaire`, 8 above (not the first) | |
| Overdue | `circle-alert` 14 (12 in Factures) + words, `statut/erreur` | |
| Loading | bars 12, `rayon/petit`, 8 apart: 100 / 80 / 60 % (span 1), 100 / 92 / 80 / 56 % (span 2) | `h-3 rounded-(--rayon-petit) bg-surface-separateur` |
| Empty | one `corps texte/secondaire` line, body min 56 | `min-h-14` |
| Error | `circle-alert` 16 + « Impossible de charger » `corps-fort`; secondary « Réessayer » under (span 1) or beside (span 2) | |
| Warning accent | `statut/attention-fond`, 1 px `statut/attention`, `triangle-alert` 16 before the title | |
| Focus-visible | `--ring` 2 px with a 2 px offset in the surface colour | `FOCUS_RING` |

### Donut (§6, D16)

| Element | Token / value | Class |
|---|---|---|
| Body | donut then legend, 16 apart, centred; under 320 px of card: legend under the donut. The query is on the card, not the dashboard box, so the card carries its own container | card `@container`; body `flex items-center gap-4 @max-[20rem]:flex-col` |
| Donut | 112 diameter, ring 16, starts at 12 o'clock, clockwise in list order, 2 px gap between segments; SVG `aria-hidden` | |
| Segment colour | the status's `liste/<couleur>` fg; « Autres » `surface/bordure-controle` | |
| Centre | total `titre-section` tabular + « actifs » `corps texte/secondaire` | |
| Legend row | min 24, padding 3 × 4, radius 4: dot 8 · name `corps` (fills) · count (24, right) · share `texte/secondaire` (44, right), 8 apart | |
| Hover / focus | other segments and rows at 40 % opacity; focused row gets the ring | `opacity-40`, 120 ms |
| Loading | 112 ring in `surface/separateur` + 3 bars | |

## Departures from the spec

- **Button height.** Banner actions and « Réessayer » use the kit's 32 px `Button` instances (no 28 px variant).
  So the banner is 56 high, not 52. The strip's « Arrêter » is drawn 28 high as asked.
- **Banner at regular.** At 1200 (912 box) the sentence and the three actions don't fit one row, so the actions wrap
  under the text (≈ 88 px). The copy is ux's; one line at regular would need a shorter sentence.
- **En retard context.** « 3 factures · la plus ancienne 32 j » wraps in a wide tile (176 px of text), which makes
  that row of tiles ≈ 116 high instead of 96.
- **150 % frames.** D3 and D9 are drawn at 733 × n (a 1100 px window ÷ 1.5) with the 240 sidebar and 16 padding
  (24 ÷ 1.5), giving a 461 box (692 ÷ 1.5). They are exported at 3×, so the PNG reads like a 2× capture of the real
  window.

## Contrast (WCAG AA)

Text needs 4.5:1. Icons, borders, chart marks and focus rings need 3:1 (WCAG 1.4.11). All values come from
`brand/tokens.json`, light and dark.

| Use | Foreground | Background | Light | Dark | Needs |
|---|---|---|---|---|---|
| Titles, figures, body, legend names | `texte/principal` | `surface/surface` | 16.7 ✓ | 13.6 ✓ | 4.5 |
| h1, page error h2 | `texte/principal` | `surface/fond` | 14.9 ✓ | 14.8 ✓ | 4.5 |
| Chip text, warning chip / tile text | `texte/principal` | `statut/attention-fond` | 14.0 ✓ | 12.2 ✓ | 4.5 |
| Chip text on hover | `texte/principal` | `surface/survol` | 11.9 ✓ | 12.6 ✓ | 4.5 |
| Labels, context lines, shares, dates | `texte/secondaire` | `surface/surface` | 6.6 ✓ | 6.5 ✓ | 4.5 |
| Date under the h1 | `texte/secondaire` | `surface/fond` | 5.9 ✓ | 7.1 ✓ | 4.5 |
| En retard label and context | `texte/secondaire` | `statut/attention-fond` | 5.6 ✓ | 5.8 ✓ | 4.5 |
| « Voir tout », « Facturation », « Définir un objectif » | `marque/primaire` | `surface/surface` | 10.2 ✓ | 7.4 ✓ | 4.5 |
| « Facturation » on the window | `marque/primaire` | `surface/fond` | 9.1 ✓ | 8.1 ✓ | 4.5 |
| Link pressed | `marque/primaire-teinte-texte` | `surface/surface` | 13.1 ✓ | 10.6 ✓ | 4.5 |
| Banner text | `marque/primaire-teinte-texte` | `marque/primaire-teinte` | 9.4 ✓ | 9.4 ✓ | 4.5 |
| Overdue words | `statut/erreur` | `surface/surface` | 6.2 ✓ | 7.4 ✓ | 4.5 |
| Progress fill vs track (non-text; the context text carries the value too) | `marque/primaire` | `surface/separateur` | 8.2 ✓ | 6.6 ✓ | 3 |
| Icon links, error icons (non-text) | `texte/secondaire` | `surface/surface` | 6.6 ✓ | 6.5 ✓ | 3 |
| `triangle-alert`, warning borders (non-text) | `statut/attention` | `statut/attention-fond` | 4.7 ✓ | 7.4 ✓ | 3 |
| Warning tile / chip border vs window (non-text) | `statut/attention` | `surface/fond` | 5.0 ✓ | 8.9 ✓ | 3 |
| `check` icon, chip on the window (non-text) | `statut/succes` | `surface/fond` | 5.0 ✓ | 8.6 ✓ | 3 |
| `check` icon, reached tile (non-text) | `statut/succes` | `surface/surface` | 5.6 ✓ | 7.9 ✓ | 3 |
| Focus ring vs card | `marque/accent` | `surface/surface` | 5.9 ✓ | 7.7 ✓ | 3 |
| Focus ring vs window | `marque/accent` | `surface/fond` | 5.3 ✓ | 8.4 ✓ | 3 |
| Focus ring vs warning chip | `marque/accent` | `statut/attention-fond` | 4.9 ✓ | 6.9 ✓ | 3 |
| Donut segment / legend dot « ardoise » | `liste/ardoise` | `surface/surface` | 5.8 ✓ | 6.3 ✓ | 3 |
| Donut segment / legend dot « rouille » | `liste/rouille` | `surface/surface` | 6.0 ✓ | 5.9 ✓ | 3 |
| Donut segment / legend dot « pin » | `liste/pin` | `surface/surface` | 5.6 ✓ | 9.2 ✓ | 3 |
| Donut segment / legend dot « prune » | `liste/prune` | `surface/surface` | 6.3 ✓ | 5.5 ✓ | 3 |
| Donut segment / legend dot « ocre » | `liste/ocre` | `surface/surface` | 5.8 ✓ | 7.8 ✓ | 3 |
| Donut segment « indigo » (D16, 7 statuses) | `liste/indigo` | `surface/surface` | 9.2 ✓ | 5.3 ✓ | 3 |
| Donut segment « taupe » (D16, 7 statuses) | `liste/taupe` | `surface/surface` | 5.9 ✓ | 6.4 ✓ | 3 |
| Donut segment « Autres » | `surface/bordure-controle` | `surface/surface` | 3.9 ✓ | 4.3 ✓ | 3 |
| Skeletons (decorative; `aria-busy` carries the state) | `surface/separateur` | `surface/surface` | 1.2 | 1.1 | none |
| Card / tile / chip border (decorative; content and text carry the shape) | `surface/bordure` | `surface/fond` | 1.4 | 1.4 | none |

- **Chart colours.** Every segment clears 3:1 against the card surface, but the palette isn't separable by
  colour alone (§6.2): the legend names each status with its count and share, in segment order, and the segments
  are split by 2 px gaps. Text never takes a status colour.
- **Buttons** come from the kit; their contrast is covered by the UI kit (#41) and the Brand guide.
