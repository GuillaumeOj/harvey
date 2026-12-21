# UI notes: @ mentions and @date inline content (#51)

These are the hi-fi frames for task 2 of `ux-brief.md`. They build on ux's decisions in `ux-notes.md`, which stays the
source of truth for behaviour.

- **Source:** Harvey.figcraft on Google Drive, page « Mentions (#51) · hi-fi ». ux's frames are on « Mentions (#51) · low-fi ».
- **Language:** the annotations are in English and the UI strings in the frames are in French.
- **Colours:** every colour is bound to a `Harvey · Couleurs` variable (modes Clair / Sombre). The dark boards are copies
  of the light ones with only the mode switched.
- **Exports:** the PNGs next to this file are 1× exports.

| Board (frame name in the file) | Shows | Light | Dark |
| --- | --- | --- | --- |
| Mention menu · results | ① `@` alone (date entries, hint, footer); ② grouped `@du`; ③ typing filter `@dupo` with the matched letters; ④ keyboard-selected row; ⑤ archived toggle on, with archived rows | `mention-menu-results-light.png` | `mention-menu-results-dark.png` |
| Mention menu · states | ⑥ loading; ⑦ no result; ⑧ one group failing; ⑨ date entries on top `@dem`; ⑩ M1 with no source (`@dem` and `@dup`) | `mention-menu-states-light.png` | `mention-menu-states-dark.png` |
| Date picker | default with today marked; a selected day (editing 27/11/2026); keyboard focus on a day | `date-picker-light.png` | `date-picker-dark.png` |
| Chips | mention chip: normal, hover + tooltip, focused + tooltip, archived, deleted, in both variants, plus the 3 types; date chip: normal, hover, focused, read-only, in both variants | `chips-light.png` | `chips-dark.png` |
| Document sample | chips in a note paragraph (Newsreader) and in a compact card field (Inter) | `document-sample-light.png` | `document-sample-dark.png` |

New masters are on the **Components** page, in the « Mentions and dates (#51) » section. The feature page holds instances only:

- `Chip / Mention`: Variant = Compact | Document × State = Normal | Hover | Focused | Archived | Deleted. Props: Label, Icon.
- `Chip / Date`: Variant = Compact | Document × State = Normal | Hover | Focused. Prop: Date.
- `Tooltip`
- `Menu / Group header`
- `Menu / Mention row`: State = Default | Active × Archived = No | Yes. Props: Label, Subtitle, Trailing, Show trailing, Icon.
- `Menu / Message` (with an optional triangle-alert icon)
- `Menu / Skeleton row`
- `Menu / Archived footer`: Value = Off | On.
- `Date picker / Day`: Default | Outside | Today | Selected | Hover | Focused | Selected focused.
- `Icon / chevron-left` (Lucide), added next to `chevron-right`.

The menu and the picker reuse `Toggle`, `Keycap`, `Icon button` and `Button / Secondary` (ghost, hug).

No brand token was added or changed. Typography uses the brand utilities only: `corps`, `corps-fort`, `etiquette`,
`legende`, `titre-carte`, `note-corps` and `note-titre`.

## Mention menu

| Part | Token / value |
| --- | --- |
| Menu surface | `--surface-surface`, 1 px `--surface-bordure` border, `--rayon-moyen` (10), `--ombre-flottant` (`0 6px 16px rgba(0,0,0,.18)`) |
| Menu box | width 320 (editor-local constant `--mention-menu-largeur`), padding `--espace-1` (4), max height 400, then the list scrolls; the footer stays |
| Anchor | 4 px under the caret line, left edge on the `@`; flips above when there is no room |
| Group header | `legende` (11/14, 600, 0.06em, uppercase), `--texte-secondaire`, height 28, padding 8 8 6 8 |
| Row | height 36, padding-inline `--espace-2` (8), gap `--espace-2` between icon and text, radius `--rayon-petit` (6) |
| Row icon | Lucide 16, stroke 1.5, `--texte-secondaire`: `user` (Personnes), `building-2` (Sociétés), `folder-open` (Dossiers), `calendar` (date entries), `calendar-clock` (« Choisir une date… ») |
| Row label | `corps` (13/18), `--texte-principal`, one line, ellipsis |
| Row subtitle | `corps`, `--texte-secondaire`, 8 px after the label, one line, truncated first (the label wins) |
| Trailing value | `corps` with `font-variant-numeric: tabular-nums`, `--texte-secondaire`, right-aligned (the date of a date entry, « archivé ») |
| Matched letters | the matched prefix in `corps-fort` (500), same colour. No highlight fill and no colour change. |
| Active row | fill `--marque-accent-teinte` plus a 2 px **inside** border `--marque-accent`, same radius. It never shifts the content: the border is drawn inside the 36 px. |
| Hover (pointer) | as the `/` menu: a `--surface-separateur` fill on the hovered row. Only the keyboard moves the active row (a click inserts the clicked row). |
| Archived row | label `--texte-secondaire`, `archive` icon + « archivé » in the trailing slot; same active style |
| Message rows (hint, « Aucun résultat », « Recherche indisponible ») | `corps`, `--texte-secondaire`, height 36; « Recherche indisponible » has `triangle-alert` 16 in `--texte-secondaire` (not red: it is not the user's error) |
| Skeleton row | a 16×16 block and a 160×8 bar, both `--editor-gris-fond` (#50: `--surface-separateur` in light, `--surface-bordure` in dark, where separateur would be 1.12:1), `--rayon-petit`. Static: no shimmer. |
| Footer | height 40, 1 px `--surface-bordure` top border, the `Toggle` from the UI kit + « Inclure les archivés » (`corps`) + `Keycap` « ⌘⇧A » on the right |

## Date picker

| Part | Token / value |
| --- | --- |
| Popover | `--surface-surface`, 1 px `--surface-bordure`, `--rayon-moyen`, `--ombre-flottant`, padding `--espace-3` (12), gap `--espace-2` (8) between the rows |
| Size | 320 wide (ux: 280), the same constant as the menu (`--mention-menu-largeur`). The quick-choices row needs about 295 px, so 280 would wrap it. Header, weekdays and grid (7×36 = 252) are centred, and the divider spans the inner width. 6 week rows always, so 329 high (ux: 330). |
| Header | height 32. `Icon button` 32 with `chevron-left` / `chevron-right` (ux said 28: the UI kit's icon button is 32 everywhere else) and tooltips « Mois précédent » / « Mois suivant ». Month « décembre 2026 » in `corps-fort`, `--texte-principal`, centred. |
| Weekday row | L M M J V S D in `legende`, `--texte-secondaire`, 36 wide each, `aria-hidden` |
| Day cell | 36 × 32, `--rayon-petit`, number in `corps` with `tabular-nums`, centred |
| Default day | no fill, `--texte-principal` |
| Outside the month | `--texte-secondaire`, still selectable |
| Today | 1 px inside border `--marque-primaire` (a shape, not only colour) |
| Hover | fill `--surface-separateur` |
| Selected | fill `--marque-primaire`, number `--marque-sur-primaire`; when the selected day is also today, the fill wins |
| Keyboard focus | the focus ring (below) |
| Divider | 1 px `--surface-bordure`, full inner width |
| Quick choices | `Button / Secondary`, ghost, hug, height 32, gap `--espace-1`: « Aujourd'hui », « Demain », « Lundi prochain » |

## Chips

Both chips are inline atoms on the text baseline. They never break across lines and never change the line height.
The fill is drawn as a background box of the chip height, centred on the line, not with vertical padding.

| | Compact (fields, cards) | Document (editor) |
| --- | --- | --- |
| Text | `corps` 13/18 (ux said 14/20: Harvey's compact UI text is `corps` everywhere) | `note-corps` 18/27 (ux said 18/29: `note-corps` is 27) |
| Chip box height | 18 = the line | 24 (`--espace-6`) inside the 27 px line |
| Icon | Lucide 16, stroke 1.5, centred in the 18 px box | Lucide 16, stroke 1.5 |
| Padding-inline / gap | `--espace-1` (4) / `--espace-1` (4) | same |
| Radius | `--rayon-petit` (6; ux said 4: Harvey has no 4 px radius) | same |
| Margin | none: the surrounding spaces separate the chip from the text | same |

**Mention chip** (icon + label, no `@`):

| State | Fill | Label | Icon | Other |
| --- | --- | --- | --- | --- |
| Normal | `--marque-primaire-teinte` | `--texte-principal` | `--marque-primaire-teinte-texte` (`user` / `building-2` / `folder-open`) | no border |
| Hover | `--marque-primaire-teinte-appuye` | `--texte-principal`, underlined (1 px, offset 2) | same | pointer; tooltip |
| Focused (node selection) | normal fill | same | same | focus ring; tooltip |
| Archived | `--editor-gris-fond` (separateur in light, bordure in dark) | `--texte-secondaire` | `archive`, `--texte-secondaire` | tooltip « Personne · archivé »; still opens |
| Archived, hover / focused | archived fill (unchanged) | as Hover / Focused, in `--texte-secondaire` | `archive` | as Hover / Focused |
| Deleted | none | « élément supprimé », italic, `--texte-secondaire` | none | 1 px dashed `--surface-bordure-controle` (dash 3, gap 2); no pointer, no tooltip; still node-selectable |
| Disabled editor | as normal at 60 % opacity | | | no hover, no open |
| Long label | | `white-space: nowrap`, ellipsis at the line width | | |

**Date chip** (calendar icon + `jj/mm/aaaa`):

| State | Fill | Border | Label |
| --- | --- | --- | --- |
| Normal | none | 1 px `--surface-bordure-controle`, inside | `--texte-principal`, `tabular-nums` (document: `lining-nums tabular-nums`) |
| Hover (edit mode) | `--surface-separateur` | same | same; pointer; tooltip |
| Focused | `--surface-surface` (see Focus ring) | same | focus ring; tooltip |
| Read-only | as normal | same | no hover fill, no pointer, no picker; the tooltip still shows |
| Disabled | as normal at 60 % opacity | | |

The calendar icon is `--texte-secondaire`. Past and future dates look the same (ux decision).

**Tooltip**: the UI kit's `TooltipContent` (`ui/src/components/ui/tooltip.tsx`, as #40), with no override:
a
`--texte-principal` fill with `--surface-fond` text, `corps-fort`, at least 28 high, padding-inline 8. It sits 6 px
above the chip (the kit's `sideOffset`) and flips below when there is no room. It is `aria-hidden`. The `Tooltip`
master of this section must match it: in the frames it is drawn with `corps` in `--surface-surface`, padding 4 8.

- Mentions show the type: « Personne », « Société », « Dossier », plus « · archivé » when archived.
- Dates show the long form: « vendredi 27 novembre 2026 ».
- It opens 400 ms after hover or on keyboard focus (ux).

**In a selection**: a text selection that crosses a chip paints the text around it with `--marque-selection`. The chip
keeps its own fill and gets the same `--marque-selection` as an outer 2 px box-shadow, so it reads as selected without
losing its type colour. Chips with no fill of their own take the surface fill below.

## Focus ring

The same ring as the rest of Harvey (`FOCUS_RING` in `ui/src/lib/controlClasses.ts`) and as #50: a 2 px `--ring`
(`--marque-accent`) outline with a 2 px offset (`outline-2 outline-offset-2 outline-ring`; in the editor CSS,
`outline: var(--editor-trait-anneau) solid var(--ring)` with a 2 px `outline-offset`). This is ux's « 2 px ring, 2 px
offset ». The gap shows whatever is behind the element. It is used on:

- focused chips;
- focused picker days;
- picker nav buttons and quick choices (from the UI kit).

**Surface fill.** An element with no fill of its own (the date chip, the deleted chip, a picker day) gets a
`--surface-surface` fill while it is focused or inside a text selection. Its label and outline then keep the ratios of
the table whatever is under it: on bare `--marque-selection` they would fall under AA, and `fond` in a card field is also covered.

Menu rows do not take DOM focus: the focus stays in the text (`aria-activedescendant`). The active row style above is the visual cue.

## Motion

| What | Motion |
| --- | --- |
| Menu and picker open / close | opacity 0 → 1, `--duree` (150 ms), `--courbe` (ease-out); no movement |
| Menu resize when groups settle | none (ux: it resizes once, with no animation) |
| Active row change, hover fills | none (instant) |
| Tooltip | 400 ms delay, then opacity over `--duree` |
| Skeleton rows | static |
| `prefers-reduced-motion: reduce` | `--duree` is 0 ms: everything appears at once |

## Departures from the low-fi

- Chip radius 6 (`--rayon-petit`), padding 4 (`--espace-1`): Harvey has no 4 px radius or 6 px space token.
- Compact chip text is `corps` 13/18 (chip 18 high), and the document line is `note-corps` 18/27 with a 24 px chip. These
  are the editor's real tokens, which `ux-notes.md` §8 asked ui to confirm.
- Picker nav buttons are the 32 px `Icon button`, and the picker is 320 wide, so « Aujourd'hui », « Demain » and « Lundi prochain » fit on one row.
- Menu: the group header is `legende` 11 px (ux: 10 px), the row radius is `--rayon-petit` 6 (ux: 8), and the subtitle is `corps` 13 px, 8 px after the label (ux: 12 px, 6 px). Harvey has no 10 px text utility and no 8 px radius. The only 12 px utility is `etiquette`, which is weight 500, so the subtitle uses `corps` and shares the label's line metrics.
- Matched letters use weight 500, with no colour or fill.
- `Menu / Mention row` shows the archived state with the `archive` icon and « archivé » in the trailing slot. The chip
  swaps its type icon for `archive`.
- Chips in a text selection (lead decision: AA wins over ux-notes §8): ux-notes §8 asked for no selection style of their own. Here they get a 2 px
  `--marque-selection` outer box-shadow, and the date and deleted chips get a `--surface-surface` fill. With nothing
  added, the deleted label (4.22 / 4.01) and the outlines (2.48 / 2.63) would fail AA on bare `--marque-selection`.

## Contrast (WCAG 2.2 AA)

These ratios are computed from the `Harvey · Couleurs` values (Clair / Sombre). The thresholds are:

- 4.5:1 for text (all text here is under 18.66 px bold or 24 px regular, so none counts as large text);
- 3:1 for non-text UI parts and for the shapes a state relies on (WCAG 1.4.11).

| Kind | Pair | Foreground | Background | Light | Dark | Needs | Result |
|---|---|---|---|---|---|---|---|
| text | Body text, menu labels, day numbers | texte/principal | surface/surface | 16.68 | 13.56 | 4.5 | pass |
| text | Text on the board background | texte/principal | surface/fond | 14.93 | 14.77 | 4.5 | pass |
| text | Secondary text: subtitles, group headers, weekday letters, outside days, hints, « Aucun résultat » | texte/secondaire | surface/surface | 6.64 | 6.50 | 4.5 | pass |
| text | Mention chip label | texte/principal | marque/primaire-teinte | 11.95 | 11.96 | 4.5 | pass |
| text | Mention chip label, hover | texte/principal | marque/primaire-teinte-appuye | 10.39 | 10.37 | 4.5 | pass |
| non-text | Mention chip icon | marque/primaire-teinte-texte | marque/primaire-teinte | 9.38 | 9.36 | 3 | pass |
| non-text | Mention chip icon, hover | marque/primaire-teinte-texte | marque/primaire-teinte-appuye | 8.15 | 8.12 | 3 | pass |
| text | Archived chip label | texte/secondaire | editor-gris-fond (separateur / bordure) | 5.34 | 5.18 | 4.5 | pass |
| non-text | Archived chip icon (archive) | texte/secondaire | editor-gris-fond (separateur / bordure) | 5.34 | 5.18 | 3 | pass |
| text | Hovered menu row label | texte/principal | surface/separateur | 13.42 | 12.10 | 4.5 | pass |
| text | Deleted chip label « élément supprimé » (italic), also inside a selection | texte/secondaire | surface/surface | 6.64 | 6.50 | 4.5 | pass |
| non-text | Deleted chip dashed outline, also inside a selection | surface/bordure-controle | surface/surface | 3.89 | 4.26 | 3 | pass |
| text | Date chip label, also inside a selection | texte/principal | surface/surface | 16.68 | 13.56 | 4.5 | pass |
| non-text | Date chip outline, also inside a selection | surface/bordure-controle | surface/surface | 3.89 | 4.26 | 3 | pass |
| text | Date chip label, hover | texte/principal | surface/separateur | 13.42 | 12.10 | 4.5 | pass |
| non-text | Date chip outline, hover | surface/bordure-controle | surface/separateur | 3.13 | 3.80 | 3 | pass |
| non-text | Date chip calendar icon, also inside a selection and focused | texte/secondaire | surface/surface | 6.64 | 6.50 | 3 | pass |
| non-text | Date chip calendar icon, hover | texte/secondaire | surface/separateur | 5.34 | 5.80 | 3 | pass |
| non-text | Compact date chip outline on fond (card field on the page) | surface/bordure-controle | surface/fond | 3.48 | 4.64 | 3 | pass |
| text | Compact deleted chip label on fond | texte/secondaire | surface/fond | 5.94 | 7.08 | 4.5 | pass |
| non-text | Focus ring on surface | marque/accent | surface/surface | 5.89 | 7.71 | 3 | pass |
| non-text | Focus ring on fond (a chip in a card field on the page) | marque/accent | surface/fond | 5.27 | 8.39 | 3 | pass |
| text | Tooltip text (kit `TooltipContent`) | surface/fond | texte/principal | 14.93 | 14.77 | 4.5 | pass |
| text | Active row label | texte/principal | marque/accent-teinte | 13.72 | 11.25 | 4.5 | pass |
| text | Active row subtitle / trailing, archived label | texte/secondaire | marque/accent-teinte | 5.46 | 5.39 | 4.5 | pass |
| non-text | Active row icons (type, archive) | texte/secondaire | marque/accent-teinte | 5.46 | 5.39 | 3 | pass |
| non-text | Active row 2 px inside border | marque/accent | marque/accent-teinte | 4.84 | 6.39 | 3 | pass |
| non-text | Active row border vs menu surface | marque/accent | surface/surface | 5.89 | 7.71 | 3 | pass |
| non-text | Today outline | marque/primaire | surface/surface | 10.20 | 7.40 | 3 | pass |
| non-text | Today outline, hovered day | marque/primaire | surface/separateur | 8.21 | 6.60 | 3 | pass |
| text | Selected day number | marque/sur-primaire | marque/primaire | 10.20 | 8.12 | 4.5 | pass |
| non-text | Selected day fill vs surface | marque/primaire | surface/surface | 10.20 | 7.40 | 3 | pass |
| text | Hovered day number | texte/principal | surface/separateur | 13.42 | 12.10 | 4.5 | pass |
| text | Text inside a selection | texte/principal | marque/selection | 10.62 | 8.38 | 4.5 | pass |
| text | Secondary text on bare selection (not used: the deleted chip takes a surface fill) | texte/secondaire | marque/selection | 4.22 | 4.01 | 4.5 | fail, avoided |
| non-text | Chip outline on bare selection (not used: date and deleted chips take a surface fill) | surface/bordure-controle | marque/selection | 2.48 | 2.63 | 3 | fail, avoided |
| decorative | Menu and picker outline | surface/bordure | surface/surface | 1.52 | 1.26 | — | exempt: the shadow and the content define the popover |
| decorative | Skeleton blocks (aria-hidden) | editor-gris-fond (separateur / bordure) | surface/surface | 1.24 | 1.26 | — | exempt: placeholder, announced by the live region |

Notes on the table:

- **Hover fills.** The hover fills (mention appuye vs teinte, date chip separateur vs surface, day hover) are under 3:1
  against the normal state. WCAG does not require hover to contrast, and each hover also has a non-colour cue: the
  underline, or the pointer and tooltip.
- **Focus.** Focus is always carried by the ring, which passes in both modes.
- **Archived chips.** They are told apart by the `archive` icon and the tooltip, not by the grey fill alone. The
  separateur fill against surface is 1.24 / 1.12, which is decorative.
- **Deleted chips.** They are told apart by the dashed outline (3:1 or more), the italics and the label.
- **Disabled editor at 60 % opacity.** It is exempt (WCAG 1.4.3 excludes inactive components).

The frames still show three things the notes override (lead decision: the notes win, no redraw):
- the tooltip master;
- the raw 6 px spacings;
- in dark, `--surface-separateur` for the skeleton and the archived chip.
