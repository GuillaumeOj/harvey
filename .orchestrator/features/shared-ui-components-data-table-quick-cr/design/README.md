# Shared UI kit: frames and tokens (#41)

Frames for `kit-ux.md` (behaviour, keyboard, VoiceOver and copy are there; this file says how the kit looks and which
token or class each element uses). Every frame exists in light and dark; dark uses the same classes, only token values
change.

## Source file

The frames live in the shared **`Harvey.figcraft`** on Google Drive (`My Drive/Harvey.figcraft`), on the page
« UI kit (#41) », with the « Components » section on their left. Only that page was added; the other pages are not touched
(checked after each save: same page ids, names and layer counts). There is no `.figcraft` file in the repo.

Page, frame and layer names are in English (`01 · Data table · default · sorted asc · hover + focused row · light`,
`Data table (role=grid)`, `cell · nom`); only the text layers that are UI copy stay in French. Sample data is invented.

Every fill, stroke, corner radius, padding, gap and fixed size is **bound** to the file's variables, not typed as a
literal: `Harvey · Couleurs` (modes `Clair` / `Sombre`, dark frames set the mode `Sombre`) and `Harvey · Dimensions`
(`rayon/*`, `espace/*`, `coque/*`, and the `kit/*` sizes this feature adds, below). The only literals are the pill radius
(`rounded-full`), the switch geometry, the 1 / 2 px stroke weights and the drop shadow (`--ombre-flottant`, not a
variable in either collection).

### Icons and components

Icons are **Lucide 0.468** (lucide.dev, ISC licence), converted from the `lucide-static` SVGs to vector networks, not
redrawn; the code uses the same set through `lucide-react`. One main component per icon, `Icon / <lucide name>`,
16 × 16, stroke 1.5, round caps and joins, stroke bound to `texte/secondaire`; every icon in the frames is an instance
that overrides only its size (12, 14, 16, 24) and stroke colour. Set: `search`, `x`, `plus`, `list-filter`,
`chevron-up`, `chevron-down`, `check`, `minus`, `circle-alert`, `circle-check`, `info`, `loader-circle`, `archive`,
`users`, `calendar`. They are the page's own components (same glyphs and conventions as the App shell page) so the kit
page does not depend on another feature's page.

Kit components on the page (variants in brackets): `Checkbox` [off, on, mixed], `Switch` [off, on], `Radio` [off, on],
`Button` [primary, secondary, ghost, destructive, text; primary/secondary with icon], `Icon button`, `Keycap`,
`Status badge` [10 colours × tableau/detail × actif/inactif], `Table row` [rest, hover, focused, selected,
selected+focused, archived, archived+selected]. Frames use instances of them.

## New tokens (`brand/tokens.json`, regenerated; `bun brand/build-tokens.ts --check` passes)

| Token | CSS | Value | Use |
|-------|-----|-------|-----|
| `color.surface.bordure-controle` | `--surface-bordure-controle` | #87807A / #898078 | Border of anything that **is** a control: field, select, checkbox, radio, chip, secondary button, switch track off. ≥ 3:1 on surface and fond (1.4.11). shadcn `--input` now maps to it. Same value as the Settings window and Editor branches add, so the merge is a no-op |
| `kit.tableau-ligne` | `--kit-tableau-ligne` | 2.75rem (44) | Table row height |
| `kit.tableau-entete` | `--kit-tableau-entete` | 2.25rem (36) | Table header row height |
| `kit.tableau-colonne-case` | `--kit-tableau-colonne-case` | 2.5rem (40) | Checkbox column width (always reserved when `selectable`) |
| `kit.champ-hauteur` | `--kit-champ-hauteur` | 2.25rem (36) | Form control height |
| `kit.case` | `--kit-case` | 1rem (16) | Checkbox and radio size |
| `kit.case-rayon` | `--kit-case-rayon` | 4px | Checkbox corner radius |
| `kit.modale-largeur` | `--kit-modale-largeur` | 30rem (480) | Quick-create modal width |
| `kit.confirmation-largeur` | `--kit-confirmation-largeur` | 26rem (416) | Confirm dialog width |
| `kit.toast-largeur` | `--kit-toast-largeur` | 22.5rem (360) | Toast width |
| `kit.filtres-largeur` | `--kit-filtres-largeur` | 20rem (320) | Filter popover width |
| `kit.illustration` | `--kit-illustration` | 8rem (128) | Empty-state illustration box |
| `kit.pastille-hauteur` / `-detail` | `--kit-pastille-hauteur(-detail)` | 1.375rem / 1.75rem | Status badge, table / detail size |
| `kit.recherche-largeur` | `--kit-recherche-largeur` | 20rem (320) | Table search field (flexes 16–24 rem per kit-ux; 20 drawn) |

`globals.css` needs `--color-surface-bordure-controle` in its `@theme inline` block for `border-surface-bordure-controle`
(or use `border-input`, which now resolves to it). Size the kit with these variables (`h-(--kit-tableau-ligne)`), never
`h-11`: the spacing steps are px in `globals.css` and would not follow the text size.

## Files (PNG @2x)

| File | Frame |
|------|-------|
| `kit-01-table-default-{light,dark}.png` | Clients table, sorted by Nom ascending, row 2 hover (checkbox shows), row 5 keyboard-focused (ring) |
| `kit-02-table-search-sorted-desc-{light,dark}.png` | Quick search « del » focused with clear button, « 2 sur 12 clients », sorted by Créé le descending |
| `kit-03-table-filters-{light,dark}.png` | Filtrer with count 4 (pressed), popover open at the top (select with colour chips, multi-select), chips row with « +2 » and « Tout effacer »; under the table the open-ended chip forms and a focused chip |
| `kit-03b-table-filters-scrolled-{light,dark}.png` | Same popover scrolled to its end: date range Du / Au, the five quick ranges, boolean Tous / Oui / Non |
| `kit-04-table-selection-bulk-{light,dark}.png` | 3 selected (one selected + focused), header checkbox mixed, bulk bar replacing the toolbar row |
| `kit-05-table-archived-{light,dark}.png` | « Afficher les archivés » on, archived rows muted with the « Archivé » pill, one archived + selected |
| `kit-06-table-loading-{light,dark}.png` | Toolbar dimmed, header not sortable, 10 skeleton rows |
| `kit-07-table-empty-no-data-{light,dark}.png` | No data at all: EmptyState only (no toolbar, no header); dashed box = illustration placeholder (#265) |
| `kit-08-table-no-result-{light,dark}.png` | Search matches nothing: compact block « Aucun résultat » + « Effacer la recherche » |
| `kit-09-table-all-archived-{light,dark}.png` | Everything archived and the switch off: « Aucun élément actif » + « Afficher les archivés » |
| `kit-10-table-error-{light,dark}.png` | Load error: toolbar dimmed, alert icon, « Impossible de charger la liste », detail, « Réessayer » |
| `kit-11-table-long-content-scrolled-{light,dark}.png` | Long list scrolled 22 px (header shadow, overlay scrollbar), truncated Nom and Domaine cells, tooltip under the hovered Nom cell |

The frames show the content area (1000 px wide, the window minus the expanded sidebar at a 1240 px window), 24 px
padding (`p-6`), page header « Clients » + « Nouveau client »; the shell itself is #40's.

## Data table

| Element | Class / token | Notes |
|---------|---------------|-------|
| Stack | `flex flex-col gap-4` (16) | Toolbar row (or bulk bar) → chips row (only with active filters) → grid |
| Toolbar row | `flex items-center gap-2` (8), controls `h-(--coque-controle)` (32) | Right group wraps under the search field below 960 px |
| Search field | `w-(--kit-recherche-largeur) h-(--coque-controle) rounded-(--rayon-petit) border border-input bg-card pl-2.5 pr-1.5 gap-2` | `search` 16 `text-muted-foreground`; placeholder `corps text-muted-foreground`; keycap as #40 (`bg-surface-separateur`, 12 px medium, `h-5 px-1.5`). Focused: `outline-2 outline-ring` (drawn as a 2 px `marque/accent` border). With text: value `corps text-foreground`, clear button 20 px ghost with `x` 14 |
| Filtrer | secondary button: `h-(--coque-controle) px-3 gap-2 rounded-(--rayon-petit) border border-input bg-card corps-fort` + `list-filter` 16 | Open: `bg-surface-separateur`. Count pill `min-w-4.5 h-4.5 px-1.25 rounded-full bg-primary text-primary-foreground` 11 px semibold, tabular |
| Archived switch | `Switch` 32 × 18 (track `bg-input` off, `bg-primary` on; knob 14 `bg-card` + small shadow) + label `corps` | |
| Result count | `corps text-muted-foreground tabular-nums`, right end (`ml-auto`) | |
| Grid container | `rounded-(--rayon-moyen) border border-border bg-card overflow-hidden` | Fills the remaining height; rows scroll inside |
| Header row | `h-(--kit-tableau-entete) border-b border-border bg-card`, sticky | Scrolled: `shadow-[0_2px_4px_rgb(0_0_0/0.08)]` |
| Header cell | `px-3`, label `corps-fort text-muted-foreground`; sorted: `text-foreground` + `chevron-up` / `chevron-down` 14 `text-foreground`, `gap-1` | Sortable label is a `<button>` (focus ring as #40). Columns in the sample: checkbox 40 · Nom flex · Type 120 · Statut 150 · Domaine 220 · Créé le 120 |
| Row | `h-(--kit-tableau-ligne) border-b border-surface-separateur bg-card` | Cells `px-3`, one line, `truncate`; first cell `corps-fort`, others `corps`; dates `tabular-nums` |
| hover | `bg-surface-separateur` | Checkbox appears (`off`) |
| selected | `bg-accent` (`marque/primaire-teinte`), checkbox `on` | Text stays `text-foreground` (≥ 13:1) |
| focused (roving) | `outline-2 -outline-offset-2 outline-ring` on the row | Also selected + focused: tint + ring |
| archived | cells `text-muted-foreground`, Statut badge in its inactive form, pill « Archivé » after the name: `h-5 px-1.5 rounded-full border border-input` + 12 px medium `text-muted-foreground` | |
| Checkbox column | `w-(--kit-tableau-colonne-case)`, checkbox centred | Hidden at rest (`opacity-0`, still in the a11y tree), shown on hover, focus, and on every row once a selection exists; header checkbox `mixed` when some are selected |
| Checkbox | `size-(--kit-case) rounded-(--kit-case-rayon) border border-input bg-card`; on / mixed `bg-primary border-primary` + `check` / `minus` 12, stroke 2 `text-primary-foreground` | |
| Bulk bar | same row box as the toolbar: « 3 sélectionnés » `corps-fort`, 8 px, secondary buttons, `ml-auto` ghost « Désélectionner » | Cross-fade 150 ms (`--duree`) |
| Chips row | `flex flex-wrap gap-2` | Chip `h-7 rounded-full border border-input bg-card pl-2.5 pr-1 gap-1`, label `corps`, remove button 20 px round with `x` 14. Focused chip body: `outline-ring` 2 px |
| « Tout effacer » | text button `text-primary corps-fort px-1 h-6` | Same component in the popover header and per section (« Effacer ») |
| Filter popover | `w-(--kit-filtres-largeur) max-h-96 rounded-(--rayon-moyen) border border-border bg-popover px-4 shadow-(--ombre-flottant)`, 6 px under Filtrer, left-aligned with it | Title row 44 px: « Filtres » `titre-carte` + « Tout effacer ». Sections `py-3 gap-2 border-t border-surface-separateur`, legend `corps-fort` + « Effacer ». Options 28 px, `gap-2`, radio / checkbox 16 + label `corps`; select options with a colour carry the 8 px dot `bg-(--liste-<c>)`. Date fields: label `corps-fort` above a 36 px field; quick ranges are secondary buttons, `flex-wrap gap-2`. Body scrolls (overlay scrollbar), title row stays |
| Skeleton row | row box, bars `h-2.5 rounded-full bg-surface-separateur`, widths vary per column | Shimmer 1.2 s; static under reduced motion. `aria-hidden` |
| Compact empty block | centred in the grid body: `titre-carte`, `corps text-muted-foreground`, 4 px, secondary button | Error variant adds `circle-alert` 24 `text-destructive` above |
| EmptyState (no data) | `max-w-112 mx-auto flex flex-col items-center gap-2 text-center`, centre a little above the middle (`pb-15`) | Illustration box `size-(--kit-illustration)` (#265 fills it), 8 px, `titre-section`, text `corps text-muted-foreground` max 28 rem, 8 px, primary button with `plus` |
| Tooltip (truncated cell) | as #40: `bg-foreground text-background corps-fort h-7 px-2 rounded-(--rayon-petit) shadow-(--ombre-flottant)` | 600 ms on hover, anchored under the cell, 4 px off |

## Contrast (WCAG 2.1 AA), computed from `brand/tokens.json`

| Foreground | Background | Use | Light | Dark | Min |
|---|---|---|---|---|---|
| `texte/principal` | `surface/surface` | row text | 16.7 | 13.6 | 4.5:1 |
| `texte/secondaire` | `surface/surface` | header label, muted cells, count | 6.6 | 6.5 | 4.5:1 |
| `texte/secondaire` | `surface/fond` | result count, help text on window | 5.9 | 7.1 | 4.5:1 |
| `texte/principal` | `marque/primaire-teinte` | selected row text | 12.0 | 12.0 | 4.5:1 |
| `texte/secondaire` | `marque/primaire-teinte` | archived + selected row | 4.8 | 5.7 | 4.5:1 |
| `texte/principal` | `surface/separateur` | hover row text | 13.4 | 12.1 | 4.5:1 |
| `texte/secondaire` | `surface/separateur` | keycap, skeleton-free hover muted text | 5.3 | 5.8 | 4.5:1 |
| `marque/sur-primaire` | `marque/primaire` | primary button, checkbox on, count pill | 10.2 | 8.1 | 4.5:1 |
| `marque/sur-primaire` | `statut/erreur` | destructive button | 6.2 | 8.1 | 4.5:1 |
| `marque/primaire` | `surface/surface` | text button on popover | 10.2 | 7.4 | 4.5:1 |
| `marque/primaire` | `surface/fond` | text button on window (Tout effacer) | 9.1 | 8.1 | 4.5:1 |
| `statut/erreur` | `surface/surface` | error icon / field error text | 6.2 | 7.4 | 4.5:1 |
| `surface/fond` | `texte/principal` | tooltip text | 14.9 | 14.8 | 4.5:1 |
| `surface/bordure-controle` | `surface/surface` | field, checkbox, radio, chip border (non-text) | 3.9 | 4.3 | 3:1 |
| `surface/bordure-controle` | `surface/fond` | secondary button border on window (non-text) | 3.5 | 4.6 | 3:1 |
| `marque/accent` | `surface/surface` | focus ring (non-text) | 5.9 | 7.7 | 3:1 |
| `marque/accent` | `marque/primaire-teinte` | focus ring on selected row (non-text) | 4.2 | 6.8 | 3:1 |
| `marque/primaire` | `surface/surface` | checkbox / radio on, switch on (non-text) | 10.2 | 7.4 | 3:1 |
| `liste/bordeaux` | `liste/bordeaux-fond` | badge bordeaux | 5.7 | 4.8 | 4.5:1 |
| `liste/bordeaux` | `surface/barre-laterale` | badge bordeaux inactive | 5.8 | 5.8 | 4.5:1 |
| `liste/rouille` | `liste/rouille-fond` | badge rouille | 4.9 | 5.1 | 4.5:1 |
| `liste/rouille` | `surface/barre-laterale` | badge rouille inactive | 4.8 | 6.5 | 4.5:1 |
| `liste/ocre` | `liste/ocre-fond` | badge ocre | 5.0 | 6.3 | 4.5:1 |
| `liste/ocre` | `surface/barre-laterale` | badge ocre inactive | 4.6 | 8.4 | 4.5:1 |
| `liste/olive` | `liste/olive-fond` | badge olive | 5.0 | 7.0 | 4.5:1 |
| `liste/olive` | `surface/barre-laterale` | badge olive inactive | 4.5 | 9.9 | 4.5:1 |
| `liste/sauge` | `liste/sauge-fond` | badge sauge | 5.0 | 6.4 | 4.5:1 |
| `liste/sauge` | `surface/barre-laterale` | badge sauge inactive | 4.7 | 8.7 | 4.5:1 |
| `liste/pin` | `liste/pin-fond` | badge pin | 5.0 | 7.1 | 4.5:1 |
| `liste/pin` | `surface/barre-laterale` | badge pin inactive | 4.5 | 10.0 | 4.5:1 |
| `liste/ardoise` | `liste/ardoise-fond` | badge ardoise | 4.8 | 5.3 | 4.5:1 |
| `liste/ardoise` | `surface/barre-laterale` | badge ardoise inactive | 4.7 | 6.8 | 4.5:1 |
| `liste/indigo` | `liste/indigo-fond` | badge indigo | 7.2 | 4.9 | 4.5:1 |
| `liste/indigo` | `surface/barre-laterale` | badge indigo inactive | 7.4 | 5.7 | 4.5:1 |
| `liste/prune` | `liste/prune-fond` | badge prune | 5.0 | 4.9 | 4.5:1 |
| `liste/prune` | `surface/barre-laterale` | badge prune inactive | 5.1 | 6.0 | 4.5:1 |
| `liste/taupe` | `liste/taupe-fond` | badge taupe | 4.9 | 5.4 | 4.5:1 |
| `liste/taupe` | `surface/barre-laterale` | badge taupe inactive | 4.7 | 7.0 | 4.5:1 |

