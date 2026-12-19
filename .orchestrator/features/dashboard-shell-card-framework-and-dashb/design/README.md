# Dashboard: hi-fi frames (#45)

## Source file

Shared Drive file `Harvey.figcraft`, page **Dashboard**. Each frame exists twice: light at the top, dark
5000 px below it. The dark copy uses the dark mode of `Harvey · Couleurs`, not copied colours.

- **Bindings.** Every fill, stroke and icon colour is bound to a `Harvey · Couleurs` variable, and the radii
  to `Harvey · Dimensions`. The only literal colours are the native traffic lights.
- **Components.** Buttons, checkboxes, the toolbar and the sidebar are instances of the Components page and
  of the App shell (#40) frames. The two new icons are new masters there: `Icon / triangle-alert` and
  `Icon / chevron-right` (Lucide, stroke 1.5).
- **Exports.** The PNGs are 2× exports. Frames 03 and 09 are drawn at 640 px, the width a 960 px window has at
  150 % text, so their PNGs are 960 px at 2×. See « 150 % frames » below.

The spec is [`dashboard-ux.md`](dashboard-ux.md); the section numbers below (§…) refer to it. This file maps
each element to a token or a Tailwind class, and notes where the frames depart from the spec.

**Text classes.** Type uses the brand text-style utilities only: `titre-page`, `titre-section`, `titre-carte`,
`corps`, `corps-fort`, `mono`. `globals.css` resets `text-*` sizes and `font-*` weights, so `text-sm` or
`font-medium` produce nothing.

## Files

| File | What it shows |
|---|---|
| `dashboard-01-full-1600-{light,dark}.png` | D1: full card set, 1600 × 1463, 3 columns. Factures, Sauvegarde and Synchronisation carry the warning accent; Rappels has one overdue row |
| `dashboard-02-full-1200-{light,dark}.png` | D2: the same set at 1200 wide, 2 columns |
| `dashboard-03-full-narrow-150-{light,dark}.png` | D3: 960 px window at 150 % text, sidebar collapsed, 1 column, date under the h1 |
| `dashboard-04-card-states-compact-{light,dark}.png` | D4: compact card (Temps non facturé) in each state: loading, empty, error, content, warning, focus-visible on « Voir tout », focus-visible on « Réessayer » |
| `dashboard-05-card-states-wide-{light,dark}.png` | D5: wide card (Dossiers récents) in the same states; « Réessayer » sits beside the message |
| `dashboard-06-m1-welcome-alone-{light,dark}.png` | D6: M1 with no data, the welcome card alone (1200 × 800) |
| `dashboard-07-m1-welcome-prospects-backup-{light,dark}.png` | D7: M1 welcome + Prospects (5 statuses) + Sauvegarde OK |
| `dashboard-07b-m1-welcome-prospects-empty-backup-{light,dark}.png` | D7 variant: the Prospects empty line |
| `dashboard-08-m1-welcome-prospects-backup-1600-{light,dark}.png` | D8: D7 at 1600 × 900, 3 columns, trailing cell empty |
| `dashboard-09-m1-welcome-narrow-150-{light,dark}.png` | D9: welcome at 960 × 640 and 150 %, 1 column, actions wrapped |
| `dashboard-10-page-first-load-{light,dark}.png` | D10: first load. Header without the date, welcome skeleton (full: 100 / 70 %) |
| `dashboard-11-page-error-{light,dark}.png` | D11: page-level error, « Réessayer » focus-visible |
| `dashboard-12-card-tokens-{light,dark}.png` | D12: token strip. Skeleton bar, card chrome, warning accent, « Voir tout » rest/hover/focus/pressed, card error vs inner failure |

## Token and class map

### Page

| Element | Token | Class |
|---|---|---|
| Main background | `--surface-fond` | `bg-background` |
| Content padding | `space/6` (24). The 704 / 1088 breakpoints are measured padding included, and a container query measures its container's content box (padding excluded), so the container and the padding are two elements: an unpadded query container around a padded inner block | outer `@container`, inner `p-6` |
| Page column | max 1320, centred | `mx-auto w-full max-w-[82.5rem]` |
| Header row | h1 + date on one row, baseline-aligned, `justify-between`; under 704 px of content the date goes under the h1, 4 px gap (D3, D9). Switch on the container, not on wrapping: the two fit on one row at 960 / 150 % | `flex flex-col gap-1 @min-[44rem]:flex-row @min-[44rem]:items-baseline @min-[44rem]:justify-between @min-[44rem]:gap-x-4` |
| h1 « Tableau de bord » | `texte/principal` | `titre-page text-foreground` |
| Date « Vendredi 18 décembre 2026 » | `texte/secondaire` | `corps text-muted-foreground` (absent on first load, D10) |
| Header → grid | `space/6` (24) | `gap-6` on the column |
| Grid | 1 / 2 / 3 columns at < 704 / ≥ 704 / ≥ 1088 px of content area (§ columns) | `grid gap-4 grid-cols-1 @min-[44rem]:grid-cols-2 @min-[68rem]:grid-cols-3` (rem, so 150 % text drops a column) |
| Grid gap | `space/4` (16), both axes | `gap-4` |
| Spans | compact 1, wide 2 (1 when there is a single column), full = every column | `col-span-*` |

**Row heights.** Cards in one row stretch to the tallest; a card's footer stays at the bottom (`mt-auto`). The
grid packs cards in registration order, with no dense packing: the trailing hole in D1 and D8 is expected.

### Card chrome (D12 rows 1–3)

| Element | Token | Class |
|---|---|---|
| Card | fill `surface/surface`, 1 px `surface/bordure`, radius `rayon/moyen` (10), no shadow, no hover | `bg-card border border-border rounded-(--rayon-moyen)` |
| Padding | `space/4` (16) | `p-4` |
| Header | title left, optional « Voir tout » at the right end (wraps under the title when it no longer fits), 24 px min height | `flex flex-wrap items-center justify-between gap-2 min-h-6` |
| Title `h2` | `texte/principal` | `titre-carte text-foreground` |
| Header → body | `space/3` (12) | `gap-3` (flex column) |
| Body → footer | `space/4` (16). The card's `gap-3` already gives 12, so the footer adds 4 and is pinned to the bottom | `mt-auto pt-1` |
| Footer buttons | secondary or ghost, 8 px gap, wrap | `flex flex-wrap gap-2` |
| Rows inside a body | `corps`, 8 px between rows; numbers and references `mono` | `gap-2`, `font-mono` via `mono` |
| Group label (Agenda « Aujourd'hui ») | `texte/secondaire` | `corps text-muted-foreground` |

### States (D4, D5)

| State | Drawing | Class |
|---|---|---|
| Loading | Bars 12 px high, `rayon/petit` (6), `surface/separateur`, 8 px gap. Compact: 3 bars 100/80/60 %. Wide: 4 bars 100/92/80/56 %. Full: 2 bars 100/70 %. Title kept, no « Voir tout », `aria-busy="true"` | `h-3 rounded-(--rayon-petit) bg-surface-separateur`, pulse `opacity 1 ↔ 0.55`, 1.4 s; static under `prefers-reduced-motion` |
| Empty | Body min 72 px, one sentence | `min-h-18 corps text-muted-foreground` |
| Error | `circle-alert` 16 `texte/secondaire` + « Impossible de charger » `corps-fort texte/principal` (neutral, never red); secondary « Réessayer » under the message (compact) or beside it (wide) | `text-muted-foreground` icon, `corps-fort text-foreground` |
| Warning accent | 1 px `statut/attention` border, `statut/attention-fond` fill, `triangle-alert` 16 `statut/attention` before the title (8 px gap, `role="img"` « Attention »). Title and body keep their usual colours | `border-statut-attention bg-statut-attention-fond`, icon `text-statut-attention` |
| Inner failure (overdue, failed) | `circle-alert` 14 + words, both `statut/erreur`; always icon and word | `text-statut-erreur corps-fort` |

### « Voir tout » (D12 row 4)

| State | Drawing | Class |
|---|---|---|
| Rest | `corps-fort` `marque/primaire`, `chevron-right` 14 after it (2 px gap, `aria-hidden`), hit area ≥ 28 px high | `corps-fort text-primary inline-flex items-center gap-0.5 min-h-7` |
| Hover | underline | `hover:underline` |
| Focus-visible | 2 px `marque/accent` ring, 2 px offset, radius 4, keyboard focus only | `FOCUS_RING` from `ui/src/lib/controlClasses.ts` + `rounded-[0.25rem]` (`rounded-sm` is 6 px in this theme) |
| Pressed | `marque/primaire-teinte-texte` | `active:text-marque-primaire-teinte-texte` |

The card and its header must not clip: the ring draws 4 px outside the link.

### Card content (D1, D7)

| Element | Token | Class |
|---|---|---|
| Big figure (Temps non facturé, Factures) | `titre-section`, `texte/principal` | `titre-section text-foreground` |
| Figure caption | `texte/secondaire` | `corps text-muted-foreground` |
| Prospect status dot | 8 px circle in the status's `liste/*` colour (fg value) | `size-2 rounded-full bg-liste-<couleur>` |
| Rappels checkbox | the `Checkbox` component, unchecked | shadcn `Checkbox` |
| Sauvegarde OK | `check` 16 in `statut/succes` + « Sauvegarde à jour » `corps-fort`; « Dernière : … » `corps texte/secondaire`; « Chiffrée » chip | icon `text-statut-succes` |
| « Chiffrée » chip | `surface/separateur` fill, `rayon/petit`, `shield-check` 14 + label `corps texte/secondaire`, padding 2/8/2/6 | `bg-surface-separateur rounded-(--rayon-petit) px-2 py-0.5 gap-1` |

### Welcome card (D6–D10)

| Element | Token | Class |
|---|---|---|
| Card | size `full`, the usual chrome | `col-span-full` |
| Body | two `corps` paragraphs, max 560 px, 8 px apart | `max-w-140 corps text-foreground space-y-2` |
| Actions | primary « Voir les clients », secondary « Voir les prospects », ghost « Ouvrir les réglages », 8 px gap, wrap (D9) | `flex flex-wrap gap-2` |

### Page error (D11)

| Element | Token | Class |
|---|---|---|
| Block | centred, 72 px above and below, `role="alert"` | `flex flex-col items-center text-center py-18` |
| Icon circle | 72 px, 1.5 px `texte/secondaire` line, no fill; `circle-alert` 40 inside | `size-18 rounded-full border-[1.5px] border-muted-foreground` |
| h2 | `titre-section texte/principal`, 20 px under the circle | `mt-5 titre-section text-foreground` |
| Sentence | `corps texte/secondaire`, max 360 | `mt-2 max-w-90 corps text-muted-foreground` |
| « Réessayer » | secondary button, 20 px under the sentence; the frame shows it focus-visible | `mt-5` |

## Departures from the spec

- **Footer button height.** The spec says small buttons, 28 px high with a 32 px hit area. The frames use the
  kit's existing 32 px `Button` instances, since there is no 28 px variant yet. In code, use `size="sm"` if
  #41's `Button` has it, else the default.
- **150 % frames.** D3 and D9 are drawn at 640 × n (the CSS width of a 960 px window at 150 % text) and exported
  at 3×, so the PNG reads like a 2× capture of the real 960 px window. The layout (1 column, date under the h1,
  wrapped welcome actions) is what the rem breakpoints give.
- **Spacing at larger text.** The spec (§1.2, §7) wants padding and gaps in rem, so they grow with the text. The
  token steps are px: `globals.css` maps `--spacing-1/2/3/4/6/8` to `--espace-*` (4 / 8 / 12 / 16 / 24 / 32 px),
  so `p-6`, `p-4`, `gap-4`, `gap-3`, `gap-2`, `h-3` and `size-2` stay fixed at 150 %. D3 and D9, drawn at 640 and
  scaled up, show them 1.5× larger than the code gives; trust the classes over the 150 % frames for those sizes.
  Steps outside the token set (`min-h-18`, `max-w-140`, `mt-5` …) keep Tailwind's 0.25 rem base and do scale.

## Contrast (WCAG AA)

Text needs 4.5:1. Icons, borders and focus rings need 3:1 (WCAG 1.4.11). All values come from
`brand/tokens.json`, light and dark.

| Use | Foreground | Background | Light | Dark | Needs |
|---|---|---|---|---|---|
| Card title, body, amounts, h1 | `texte/principal` | `surface/surface` | 16.7:1 ✓ | 13.6:1 ✓ | 4.5:1 |
| h1, page error h2 on window | `texte/principal` | `surface/fond` | 14.9:1 ✓ | 14.8:1 ✓ | 4.5:1 |
| Body text in a warning card | `texte/principal` | `statut/attention-fond` | 14.0:1 ✓ | 12.2:1 ✓ | 4.5:1 |
| Date, empty line, meta, notes | `texte/secondaire` | `surface/surface` | 6.6:1 ✓ | 6.5:1 ✓ | 4.5:1 |
| Date line under the h1 | `texte/secondaire` | `surface/fond` | 5.9:1 ✓ | 7.1:1 ✓ | 4.5:1 |
| Secondary line in a warning card | `texte/secondaire` | `statut/attention-fond` | 5.6:1 ✓ | 5.8:1 ✓ | 4.5:1 |
| « Voir tout » (rest, hover) | `marque/primaire` | `surface/surface` | 10.2:1 ✓ | 7.4:1 ✓ | 4.5:1 |
| « Voir tout » in a warning card | `marque/primaire` | `statut/attention-fond` | 8.5:1 ✓ | 6.6:1 ✓ | 4.5:1 |
| « Voir tout » pressed | `marque/primaire-teinte-texte` | `surface/surface` | 13.1:1 ✓ | 10.6:1 ✓ | 4.5:1 |
| Overdue / failure words | `statut/erreur` | `surface/surface` | 6.2:1 ✓ | 7.4:1 ✓ | 4.5:1 |
| Overdue words in Factures (warning card) | `statut/erreur` | `statut/attention-fond` | 5.2:1 ✓ | 6.6:1 ✓ | 4.5:1 |
| Active rail item label/icon | `marque/primaire-teinte-texte` | `marque/primaire-teinte` | 9.4:1 ✓ | 9.4:1 ✓ | 4.5:1 |
| triangle-alert icon (non-text) | `statut/attention` | `statut/attention-fond` | 4.7:1 ✓ | 7.4:1 ✓ | 3:1 |
| Warning card border vs window (non-text) | `statut/attention` | `surface/fond` | 5.0:1 ✓ | 8.9:1 ✓ | 3:1 |
| check icon, Sauvegarde OK (non-text) | `statut/succes` | `surface/surface` | 5.6:1 ✓ | 7.9:1 ✓ | 3:1 |
| circle-alert error icon (non-text) | `texte/secondaire` | `surface/surface` | 6.6:1 ✓ | 6.5:1 ✓ | 3:1 |
| Focus ring vs card | `marque/accent` | `surface/surface` | 5.9:1 ✓ | 7.7:1 ✓ | 3:1 |
| Focus ring vs warning card | `marque/accent` | `statut/attention-fond` | 4.9:1 ✓ | 6.9:1 ✓ | 3:1 |
| Focus ring vs window | `marque/accent` | `surface/fond` | 5.3:1 ✓ | 8.4:1 ✓ | 3:1 |
| Chiffrée chip label | `texte/secondaire` | `surface/separateur` | 5.3:1 ✓ | 5.8:1 ✓ | 4.5:1 |
| Prospect status dot « ardoise » (non-text, label beside it) | `liste/ardoise` fg | `surface/surface` | 5.8:1 ✓ | 6.3:1 ✓ | 3:1 |
| Prospect status dot « indigo » (non-text, label beside it) | `liste/indigo` fg | `surface/surface` | 9.2:1 ✓ | 5.3:1 ✓ | 3:1 |
| Prospect status dot « ocre » (non-text, label beside it) | `liste/ocre` fg | `surface/surface` | 5.8:1 ✓ | 7.8:1 ✓ | 3:1 |
| Prospect status dot « rouille » (non-text, label beside it) | `liste/rouille` fg | `surface/surface` | 6.0:1 ✓ | 5.9:1 ✓ | 3:1 |
| Prospect status dot « taupe » (non-text, label beside it) | `liste/taupe` fg | `surface/surface` | 5.9:1 ✓ | 6.4:1 ✓ | 3:1 |
| Skeleton bar (decorative, aria-busy carries the state) | `surface/separateur` | `surface/surface` | 1.24:1 | 1.12:1 | none (decorative) |
- **Buttons** come from the kit components; their contrast is covered by the UI kit (#41) and the Brand guide.
- **Skeleton bars** are decorative: their contrast is deliberately low. `aria-busy` on the grid (first load) or
  on the card tells assistive tech that content is loading.
- **Warning state** is never carried by colour alone: the triangle icon has `role="img"` « Attention », and
  the reason is in the card's words.
