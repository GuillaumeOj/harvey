# Shared UI kit: frames and tokens (#41)

Frames for `kit-ux.md` (behaviour, keyboard, VoiceOver and copy are there; this file says how the kit looks and which
token or class each element uses). Every frame exists in light and dark; dark uses the same classes, only token values
change.

## Source file

The frames live in the shared **`Harvey.figcraft`** on Google Drive (`My Drive/Harvey.figcraft`), on the page
« UI kit (#41) ». The page holds frames only: its main components live on the file's shared **« Components »** page (see
« Icons and components »), and every frame uses instances of them. Saves touch only that page and the additions on
« Components »; the other pages are checked unchanged after each save (same node data, ids and layer counts). There is
no `.figcraft` file in the repo.

Page, frame and layer names are in English (`01 · Data table · default · sorted asc · hover + focused row · light`,
`Data table (role=grid)`, `cell · nom`); only the text layers that are UI copy stay in French. Sample data is invented.

Every fill, stroke, corner radius, padding, gap and fixed size is **bound** to the file's variables, not typed as a
literal: `Harvey · Couleurs` (modes `Clair` / `Sombre`, dark frames set the mode `Sombre`) and `Harvey · Dimensions`
(`rayon/*`, `espace/*`, `coque/*`, and the `kit/*` sizes this feature adds, below). The only literals are the pill radius
(`rounded-full`), the switch geometry, the 1 / 2 px stroke weights and the drop shadow (`--ombre-flottant`, not a
variable in either collection).

### Icons and components

Icons are **Lucide** (lucide.dev, ISC licence), converted from the `lucide-static` SVGs to vector networks, not redrawn;
the code uses the same set through `lucide-react`. One main component per icon, `Icon / <lucide name>`, 16 × 16,
stroke 1.5, round caps and joins, stroke bound to `texte/secondaire`, in the section « Icons · Lucide »; every icon in
the frames is an instance that overrides only its size (12, 14, 16, 24) and stroke colour. The kit uses `search`, `x`,
`plus`, `chevron-down`, `check`, `circle-alert`, `info`, `users`, `calendar` (the mains #40 and #42 already shared) and
adds `archive`, `chevron-up`, `circle-check`, `list-filter`, `loader-circle`, `minus` (Lucide 0.468) at the end of that
section.

Controls, in the section « Controls » (variants in brackets):

- `Control / Toggle` [Value × State × Text size × **Size**]: the kit switch is `Size=32 × 18` (Value on/off, State
  rest). #42's variants gain `Size=36 × 20`; their instances are unaffected.
- `Button / Secondary` [State × **Variant** × **Icon** × **Width**]: the kit buttons are `Width=hug`, State rest,
  Variant primary, secondary, ghost, destructive or text, Icon no (and yes for primary and secondary). #42's four
  variants gain `Variant=secondary, Icon=no, Width=fixed`.
- `Checkbox` [off, on, mixed], `Radio` [off, on], `Icon button`, `Keycap`.

Kit composites, in the section « UI kit (#41) »: `Status badge` [10 colours × tableau/detail × actif/inactif],
`Table row` [rest, hover, focused, selected, selected+focused, archived, archived+selected] and
`Illustration / <name>` (the nine empty-state drawings, below).

Three kinds of buttons are detached instances, named so in the layer list: the spinner buttons (« Création… », busy
« Supprimer définitivement »), which add a child, and the 20 px-tall « Annuler » text button in toasts.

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

Two text styles were added for the kit, each with its `@utility` in `globals.css` and its Figma style:

| Style | Value | Figma | Use |
|-------|-------|-------|-----|
| `libelle` | 0.875rem / 1.25rem, 500 (14 / 20) | Harvey/Libellé | Form labels, detail-size badge, typed-confirm label |
| `etiquette` | 0.75rem / 1rem, 500 (12 / 16) | Harvey/Étiquette | Table-size badge, « Archivé » pill, filter count pill |

Type is set only with the brand text styles (`corps`, `corps-fort`, `libelle`, `etiquette`, `titre-*`, `legende`).
`globals.css` removes Tailwind's type scale, so `text-xs`, `text-sm` or `font-medium` produce no CSS.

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
| `kit-07-table-empty-no-data-{light,dark}.png` | No data at all: EmptyState only (no toolbar, no header), with the `clients` illustration |
| `kit-08-table-no-result-{light,dark}.png` | Search matches nothing: compact block « Aucun résultat » + « Effacer la recherche » |
| `kit-09-table-all-archived-{light,dark}.png` | Everything archived and the switch off: « Aucun élément actif » + « Afficher les archivés » |
| `kit-10-table-error-{light,dark}.png` | Load error: toolbar dimmed, alert icon, « Impossible de charger la liste », detail, « Réessayer » |
| `kit-11-table-long-content-scrolled-{light,dark}.png` | Long list scrolled 22 px (header shadow, overlay scrollbar), truncated Nom and Domaine cells, tooltip under the hovered Nom cell |
| `kit-12-modal-empty-{light,dark}.png` | « Nouveau client » quick-create, empty, focus on Nom, Statut preselected (« Actif ») |
| `kit-13-modal-filled-{light,dark}.png` | Filled, focus in the Note slot so the first hint reads `⌘↩` Créer |
| `kit-14-modal-errors-{light,dark}.png` | After a failed submit: Nom required + invalid e-mail, focus (ring) on Nom |
| `kit-15-modal-submitting-{light,dark}.png` | Locked: fields dimmed, « Annuler » and × dimmed (aria-disabled), « Création… » with spinner |
| `kit-16-modal-server-error-{light,dark}.png` | Server error banner at the top of the body, values kept, focus on « Créer » |
| `kit-17-modal-discard-confirm-{light,dark}.png` | Dirty form closed: neutral confirm « Abandonner la saisie ? » above the modal, focus on « Continuer la saisie » |
| `kit-20-toasts-types-{light,dark}.png` | Success, info, error (× always), undo with countdown (hovered, × shown), undo focused via ⌥⌘T, reduced-motion « 5 s », « Archivage annulé », undo failed with detail, long wrapping message |
| `kit-21-toasts-stacked-{light,dark}.png` | Three toasts top-right of the content, newest (undo) on top |
| `kit-30-confirm-default-{light,dark}.png` | « Supprimer ce client ? » over the page, focus on « Annuler » |
| `kit-31-confirm-states-{light,dark}.png` | Busy, error, typed (empty → button disabled; matched « société durand » → enabled), neutral tone |
| `kit-40-form-fields-{light,dark}.png` | Text, date, time, money, duration, select, ref picker × rest, focus, filled, error, disabled, read-only |
| `kit-41-form-misc-{light,dark}.png` | Counter from 80 %, too-long paste, RichTextSlot rest/focus/error, toggles, radio groups (vertical, horizontal + error), select with no options, select popover open, ref picker with its current value deactivated, future calendar popover sketch on DateField |
| `kit-50-status-badges-{light,dark}.png` | 10 list colours × table / detail × active / inactive, plus the picker's dot + label |
| `kit-60-empty-states-{light,dark}.png` | EmptyState for each of the nine illustrations with its `empty.<name>.*` copy, the page-level « Aucun résultat » with « Effacer les filtres », and « Bientôt disponible » (no illustration, no action) |

The frames show the content area (1000 px wide, the window minus the expanded sidebar at a 1240 px window), 24 px
padding (`p-6`), page header « Clients » + « Nouveau client »; the shell itself is #40's. Specimen sheets (20, 31, 40, 41, 50, 60) are
not screens: they lay states side by side on `bg-background`.

Not drawn: the larger-text variant of the modal. Everything is in rem, so at 200 % it is the same frame scaled; the modal stays
30 rem wide (proportionally larger, capped at 90 % of the window) and its body scrolls under a fixed header and footer.

## Data table

| Element | Class / token | Notes |
|---------|---------------|-------|
| Stack | `flex flex-col gap-4` (16) | Toolbar row (or bulk bar) → chips row (only with active filters) → grid |
| Toolbar row | `flex items-center gap-2` (8), controls `h-(--coque-controle)` (32) | Right group wraps under the search field below 960 px |
| Search field | `w-(--kit-recherche-largeur) h-(--coque-controle) rounded-(--rayon-petit) border border-input bg-card pl-2.5 pr-1.5 gap-2` | `search` 16 `text-muted-foreground`; placeholder `corps text-muted-foreground`; the shell's `Keycap` (#40). Focused: `outline-2 outline-ring` (drawn as a 2 px `marque/accent` border). With text: value `corps text-foreground`, clear button 20 px ghost with `x` 14 |
| Filtrer | secondary button: `h-(--coque-controle) px-3 gap-2 rounded-(--rayon-petit) border border-input bg-card corps-fort` + `list-filter` 16 | Open: `bg-surface-separateur`. Count pill `min-w-4.5 h-4.5 px-1.25 rounded-full bg-primary text-primary-foreground etiquette tabular-nums` |
| Archived switch | `Switch` 32 × 18 (track `bg-input` off, `bg-primary` on; knob 14 `bg-card` + small shadow) + label `corps` | |
| Result count | `corps text-muted-foreground tabular-nums`, right end (`ml-auto`) | |
| Grid container | `rounded-(--rayon-moyen) border border-border bg-card overflow-hidden` | Fills the remaining height; rows scroll inside |
| Header row | `h-(--kit-tableau-entete) border-b border-border bg-card`, sticky | Scrolled: `shadow-[0_2px_4px_rgb(0_0_0/0.08)]` |
| Header cell | `px-3`, label `corps-fort text-muted-foreground`; sorted: `text-foreground` + `chevron-up` / `chevron-down` 14 `text-foreground`, `gap-1` | Sortable label is a `<button>` (focus ring as #40). Columns in the sample: checkbox 40 · Nom flex · Type 120 · Statut 150 · Domaine 220 · Créé le 120 |
| Row | `h-(--kit-tableau-ligne) border-b border-surface-separateur bg-card` | Cells `px-3`, one line, `truncate`; first cell `corps-fort`, others `corps`; dates `tabular-nums` |
| hover | `bg-surface-separateur` | Checkbox appears (`off`) |
| selected | `bg-accent` (`marque/primaire-teinte`), checkbox `on` | Text stays `text-foreground` (≥ 13:1) |
| focused (roving) | `outline-2 -outline-offset-2 outline-ring` on the row | Also selected + focused: tint + ring |
| archived | cells `text-muted-foreground`, Statut badge in its inactive form, pill « Archivé » after the name: `h-5 px-1.5 rounded-full border border-input etiquette text-muted-foreground` | |
| Checkbox column | `w-(--kit-tableau-colonne-case)`, checkbox centred | Hidden at rest (`opacity-0`, still in the a11y tree), shown on hover, focus, and on every row once a selection exists; header checkbox `mixed` when some are selected |
| Checkbox | `size-(--kit-case) rounded-(--kit-case-rayon) border border-input bg-card`; on / mixed `bg-primary border-primary` + `check` / `minus` 12 × 12, centred on both axes (`flex items-center justify-center`), drawn stroke 2 px (`absoluteStrokeWidth strokeWidth={2}`) `text-primary-foreground` | Icon box at 2, 2 inside the 16 px box, no nudge: Lucide's `check` bounding box is centred horizontally and 0.25 px high at 12 px, the same in Figma and in code. In the file the variants are auto layout, centred on both axes |
| Bulk bar | same row box as the toolbar: « 3 sélectionnés » `corps-fort`, 8 px, secondary buttons, `ml-auto` ghost « Désélectionner » | Cross-fade 150 ms (`--duree`) |
| Chips row | `flex flex-wrap gap-2` | Chip `h-7 rounded-full border border-input bg-card pl-2.5 pr-1 gap-1`, label `corps`, remove button 20 px round with `x` 14. Focused chip body: `outline-ring` 2 px |
| « Tout effacer » | text button `text-primary corps-fort px-1 h-6` | Same component in the popover header and per section (« Effacer ») |
| Filter popover | `w-(--kit-filtres-largeur) max-h-96 rounded-(--rayon-moyen) border border-border bg-popover px-4 shadow-(--ombre-flottant)`, 6 px under Filtrer, left-aligned with it | Title row 44 px: « Filtres » `titre-carte` + « Tout effacer ». Sections `py-3 gap-2 border-t border-surface-separateur`, legend `corps-fort` + « Effacer ». Options 28 px, `gap-2`, radio / checkbox 16 + label `corps`; select options with a colour carry the 8 px dot `bg-(--liste-<c>)`. Date fields: label `corps-fort` above a 36 px field; quick ranges are secondary buttons, `flex-wrap gap-2`. Body scrolls (overlay scrollbar), title row stays |
| Skeleton row | row box, bars `h-2.5 rounded-full bg-surface-separateur`, widths vary per column | Shimmer 1.2 s; static under reduced motion. `aria-hidden` |
| Compact empty block | centred in the grid body: `titre-carte`, `corps text-muted-foreground`, 4 px, secondary button | Error variant adds `circle-alert` 24 `text-destructive` above |
| EmptyState (no data) | the page's `EmptyState`, see « EmptyState and illustrations » | Toolbar, chips and header are not drawn |
| Tooltip (truncated cell) | as #40: `bg-foreground text-background corps-fort h-7 px-2 rounded-(--rayon-petit) shadow-(--ombre-flottant)` | 600 ms on hover, anchored under the cell, 4 px off |

## Quick-create modal

| Element | Class / token | Notes |
|---------|---------------|-------|
| Scrim | `bg-(--translucide-voile)` over the whole window | Toasts stay above it |
| Dialog | `w-(--kit-modale-largeur) max-w-[90vw] max-h-[85vh] rounded-(--rayon-grand) border border-border bg-card shadow-(--ombre-flottant)`, centred | Entrance fade + 4 px rise, `--duree` |
| Header | `pt-4 pr-4 pb-2 pl-6 flex items-center`; title `titre-section` (`h2`); close = #40 icon button 32 px with `x` 16 | × last in DOM |
| Body | `px-6 pt-2 pb-6 flex flex-col gap-4`, scrolls | Single column of form-kit fields, full width (432) |
| Server banner | `rounded-(--rayon-petit) bg-(--statut-erreur-fond) p-3 gap-2`, `circle-alert` 16 `text-destructive`, text `corps text-foreground` | `role="alert"`, first child of the body |
| Footer | `px-6 py-4 border-t border-surface-separateur flex items-center gap-2` | Leading hints: keycap (as the search ⌘F keycap) + `corps text-muted-foreground`, 4 px inside, 16 px between hints; trailing « Annuler » secondary, « Créer » primary |
| Submitting | inputs `opacity-60` (read-only), « Annuler » and × `opacity-50` (aria-disabled), « Créer » → `loader-circle` 16 spinning + « Création… » | Same button width is not required |
| Focus on a button | `outline-2 outline-offset-2 outline-ring` (drawn as a 2 px outside stroke) | As every focus ring in #40 |

## Toasts

| Element | Class / token | Notes |
|---------|---------------|-------|
| Viewport | `fixed top-[calc(var(--coque-barre-outils-hauteur)+16px)] right-4 flex flex-col gap-2 w-(--kit-toast-largeur) max-w-[90vw]` | Newest first; max 3 |
| Toast | `rounded-(--rayon-moyen) border border-border bg-card shadow-(--ombre-flottant) py-3 pr-3 pl-4 flex gap-3 items-start overflow-hidden relative` | Min height 44 |
| Icon | 16 in a 20 px tall box (aligned to the first line): success `circle-check text-(--statut-succes)`, error `circle-alert text-destructive`, info `info text-(--statut-info)` | Shape differs per type |
| Message | `corps text-foreground flex-1`, wraps, max 4 lines; detail line `corps text-muted-foreground` | Never truncated |
| Annuler | text button `text-primary corps-fort h-5 px-1` | |
| Close | 20 px, `rounded-(--rayon-petit)`, `x` 14 `text-muted-foreground` | Hover / focus only, always on error |
| Countdown | track `absolute inset-x-0 bottom-0 h-0.5 bg-surface-separateur`, bar `bg-primary` scaling from the left (`origin-left`, `scale-x` → 0) | Reduced motion: no bar, « 5 s » `corps text-muted-foreground tabular-nums` before Annuler |

## Confirm dialog

| Element | Class / token | Notes |
|---------|---------------|-------|
| Dialog | `w-(--kit-confirmation-largeur)`, same box as the modal, no close button, no footer hairline | `role="alertdialog"` |
| Body | consequences `corps text-foreground`; typed label `libelle` + 36 px field (focus ring shown since it has initial focus) | 16 px gaps |
| Inline error | `circle-alert` 16 + `corps text-destructive`, `gap-2` | Under the consequences |
| Buttons | « Annuler » secondary then destructive `bg-destructive text-primary-foreground` (« Supprimer définitivement »); neutral tone uses primary | Disabled (typed, no match): `opacity-50`; busy: spinner before the label, « Annuler » `opacity-50` |

## Form kit

| Element | Class / token | Notes |
|---------|---------------|-------|
| Field | `flex flex-col gap-1` | Label → control → help row → error row |
| Label | `libelle text-foreground`; « (facultatif) » `corps text-muted-foreground`, 4 px after | |
| Control | `h-(--kit-champ-hauteur) rounded-(--rayon-petit) border border-input bg-card px-3 gap-2 corps` | Value `text-foreground`, one line, ellipsis; placeholder `text-muted-foreground` |
| Focus | `border-ring` 2 px (drawn); in code `outline-2 outline-ring outline-offset-0` | |
| Error | `border-destructive`; error row `circle-alert` 14 + `corps text-destructive`, `gap-1` | Focused + error: ring outside the red border (frame 14) |
| Disabled | whole field `opacity-50` | |
| Read-only | `border-transparent bg-muted` (`surface/barre-laterale`), text `text-foreground`; selects lose the chevron | |
| Help row | `corps text-muted-foreground`; counter `tabular-nums` at the trailing edge | |
| Money / duration | `text-right tabular-nums`; `€` suffix `text-muted-foreground` inside the trailing padding | |
| Select / ref trigger | control + `chevron-down` 16 `text-muted-foreground` at the end; ref adds the 8 px dot `bg-(--liste-<c>)` before the label; inactive current value: « désactivé » `corps italic text-muted-foreground` after the label | |
| Popover list | `rounded-(--rayon-moyen) border border-border bg-popover p-1 shadow-(--ombre-flottant)`, options `h-8 px-2 rounded-(--rayon-petit) gap-2`, highlighted `bg-accent text-accent-foreground`, current `check` 16 `text-primary` at the end | |
| RichTextSlot | bordered like a control, `min-h-30` (drawn 96 in the modal, 120 alone), `px-3 py-2`, stand-in « Éditeur de texte » muted | |
| ToggleField | Switch 32 × 18 then label `libelle`, help below it, `gap-2` | |
| RadioGroupField | legend like a label; options 28 px, radio 16 + `corps`, `gap-2`; vertical `gap-1`, horizontal `gap-4` | |
| Radio | `size-(--kit-case) rounded-full border border-input bg-card`; on: `border-primary bg-primary` + 6 px dot `bg-primary-foreground`, centred (at 5, 5) | Auto layout, centred on both axes |
| Switch | track 32 × 18 `rounded-full`, off `bg-input`, on `bg-primary`; knob 14 `bg-card` + small shadow | |

## EmptyState and illustrations

The nine illustrations were drawn for Harvey; they are not Lucide icons. Each one is a component,
`Illustration / <name>` (see « Icons and components »). The files, their names and their format (viewBox, stroke, markup) are in `brand/empty-states/README.md`. This section covers only how they sit in
the component.

| Element | Class / token | Notes |
|---------|---------------|-------|
| Block | `max-w-112 mx-auto flex flex-col items-center gap-2 text-center`, centred a little above the middle of a page body (`pb-15`) | Frame 07 shows it in a page. In frame 60 each state sits in a 480 × 376 specimen cell with an 11 px annotation; the cells are not part of the component |
| Illustration | `size-(--kit-illustration)` (8 rem), `bg-muted-foreground` through the SVG mask, `aria-hidden`; an 8 px spacer under it | Decorative, so no contrast minimum applies; `texte/secondaire` still reaches 5.9 / 7.1 on `surface/fond`. Absent, with its spacer, when `illustration` is not given (« Bientôt disponible ») |
| Title | `titre-section text-foreground`, `h2` | |
| Text | `corps text-muted-foreground`, `max-w-112` (28 rem), centred, two lines at most | `clients`, `societes` and `dossiers` wrap at 448 px |
| Action | primary `Button` with an 8 px spacer above it. Creation actions (« Nouveau client » …) carry `plus` 16; clearing actions (« Effacer la recherche », « Effacer les filtres ») have no icon | Absent when `action` is not given (« Bientôt disponible », read-only pages) |

The page-level « Aucun résultat » with filters uses the `recherche` illustration with the table's `table.empty.filtered.*`
copy: title « Aucun résultat », action « Effacer les filtres ». It is for a page whose whole body is the search result.
Inside a `DataTable`, the compact block of frame 08 stays, with no illustration. « Bientôt disponible » keeps the
`page.placeholder.*` keys, and the section name stays the page's `h1` above it, as in #40.

## Status badge

| Element | Class / token | Notes |
|---------|---------------|-------|
| Table size | `h-(--kit-pastille-hauteur) px-2 rounded-full border border-(--liste-<c>) bg-(--liste-<c>-fond) text-(--liste-<c>) etiquette max-w-56 truncate` | |
| Detail size | `h-(--kit-pastille-hauteur-detail) px-3 libelle …` | |
| Inactive | `border-dashed bg-muted`; detail adds « · désactivé » `corps italic text-muted-foreground`; table: `sr-only` « désactivé » | |
| Picker chip | 8 px dot `rounded-full bg-(--liste-<c>)` + label `corps` | |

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

