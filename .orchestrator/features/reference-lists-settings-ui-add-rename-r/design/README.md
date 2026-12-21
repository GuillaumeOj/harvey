# Listes de choix (reference lists): frames, token map and contrast (#44, T-715)

Hi-fi frames for the « Listes de choix » settings section (section id `reference_lists`), built from
[`reference-lists-ux.md`](reference-lists-ux.md) and the feature's `ux-brief.md`. Every frame exists in light and dark mode;
the dark copy is the same frame switched to the `Harvey · Couleurs` dark mode, so the two never drift apart.

## Source file

- **Harvey.figcraft** (shared Google Drive file), page **`Settings · Listes de choix`** (page id 61941, formerly « Settings · Listes de référence »): 43 frames,
  each light frame with its dark twin 100 px to its right, stacked top to bottom in the order of the table below.
- **Masters**: page `Components`, section **`Reference lists (#44)`**. The new Lucide icons (`grip-vertical`, `star`,
  `lock`, `trash-2`, `ellipsis`) sit in `Icons · Lucide` with the others. No other page was touched.
- The window shell reuses the #42 / #43 Settings frames: 224 px sidebar (`Settings / Sidebar item`, traffic lights),
  52 px content header with the h1, body padding 8 / 24 / 32 / 24, gap 16, column max 600 centred (frame 00d).
- No new asset: every icon is a Lucide component instance. No new token: the list colours already exist
  (`--liste-*`, `LIST_PALETTE`).

## Files (PNG)

Exports at @2x unless noted. The 150 % and 200 % frames are drawn at logical px (the 760 × 540 window ÷ 1.5 and ÷ 2)
and exported at @3x and @4x, so they show the real 760 × 540 window at that text size, pixel for pixel.

| File | Frame | Scale |
|------|-------|-------|
| `reference-lists-00a-default-760-{light,dark}.png` | Default · Statuts de prospect · 760 × 540 | @2x |
| `reference-lists-00b-chooser-open-{light,dark}.png` | List chooser open · grouped select · 760 × 540 | @2x |
| `reference-lists-00c-minimum-640-{light,dark}.png` | Minimum window 640 × 460 · compact layout (table < 29rem) | @2x |
| `reference-lists-00d-wide-1100-{light,dark}.png` | Wide window 1 100 × 700 · column stops at 600, centred | @2x |
| `reference-lists-20-invoice-status-{light,dark}.png` | Statuts de facture · badges, computed hints (Contestée, Irrécouvrable included) · whole section | @2x |
| `reference-lists-21-practice-area-{light,dark}.png` | Domaines d’activité · editable code (mono) · whole section | @2x |
| `reference-lists-22-payment-method-{light,dark}.png` | Moyens de paiement · read-only code · whole section | @2x |
| `reference-lists-23-other-list-{light,dark}.png` | Activités · no badge, no code; in-use values show « Valeur utilisée » · whole section | @2x |
| `reference-lists-01-row-default-{light,dark}.png` | Row · default value ★ · delete disabled, reason as tooltip (focus) | @2x |
| `reference-lists-02-row-semantic-{light,dark}.png` | Row · « Équivaut à » (lock badge) · delete disabled with its reason (hover) | @2x |
| `reference-lists-03-row-computed-{light,dark}.png` | Row · computed status hint (second line, info 12) + badge tooltip | @2x |
| `reference-lists-04-row-deactivated-{light,dark}.png` | Row · deactivated (texte-secondaire, « Désactivée », ★ disabled) | @2x |
| `reference-lists-05-row-in-use-{light,dark}.png` | Row · in use: info « Valeur utilisée » replaces the trash, popover open | @2x |
| `reference-lists-06-row-last-active-{light,dark}.png` | Row · last active value of its équivalence · switch disabled, reason | @2x |
| `reference-lists-07a-rename-open-{light,dark}.png` | Inline rename · field open, text selected (↩ saves, Échap cancels) | @2x |
| `reference-lists-07b-rename-saving-{light,dark}.png` | Inline rename · saving (field read-only, aria-busy, no spinner) | @2x |
| `reference-lists-07c-rename-saved-{light,dark}.png` | Inline rename · saved: « Enregistré » 2 s on the second line | @2x |
| `reference-lists-08-colour-popover-{light,dark}.png` | Colour popover · current Ardoise (check + ring), focus moved to Pin, caption | @2x |
| `reference-lists-09a-error-empty-label-{light,dark}.png` | Error · empty label in an open rename (ref.label_required, sent nothing) | @2x |
| `reference-lists-09b-error-duplicate-label-{light,dark}.png` | Error · duplicate label on add (conflict.ref.label_taken) | @2x |
| `reference-lists-09c-error-invalid-code-{light,dark}.png` | Error · invalid code (server answer layout; typing cannot produce it) | @2x |
| `reference-lists-09d-error-duplicate-code-{light,dark}.png` | Error · duplicate code (conflict.ref.code_taken) | @2x |
| `reference-lists-10a-drag-mouse-{light,dark}.png` | Reorder with the mouse · lifted row, drop indicator, empty slot | @2x |
| `reference-lists-10b-keyboard-reorder-{light,dark}.png` | Reorder with the keyboard · Rendez-vous fixé picked up and moved up one place | @2x |
| `reference-lists-11-row-controls-{light,dark}.png` | Row controls · rest / hover / focus-visible / disabled, and row hover / focus | @2x |
| `reference-lists-12a-text-150-{light,dark}.png` | Larger text 150 % · 760 × 540 window drawn at logical px (÷1.5) · compact | @3x (logical 507 × 360) |
| `reference-lists-12b-text-200-{light,dark}.png` | Larger text 200 % · 760 × 540 window drawn at logical px (÷2) · stacked rows | @4x (logical 380 × 270) |
| `reference-lists-13a-notice-reorder-mismatch-{light,dark}.png` | List notice · reorder mismatch (list rolled back and reloaded) | @2x |
| `reference-lists-13b-notice-not-found-{light,dark}.png` | List notice · value deleted in another window | @2x |
| `reference-lists-14a-add-status-{light,dark}.png` | Add a value · status list · « Équivaut à » select open (preselected on the default's équivalence) | @2x |
| `reference-lists-14b-add-practice-area-{light,dark}.png` | Add a value · Domaines d’activité · code field (uppercased as typed) + help | @2x |
| `reference-lists-14c-add-compact-{light,dark}.png` | Add a value · compact (640) · stacked add row | @2x |
| `reference-lists-15a-delete-dialog-{light,dark}.png` | Delete · confirmation (alertdialog, focus on Annuler) | @2x |
| `reference-lists-15b-delete-busy-{light,dark}.png` | Delete · busy (spinner, inert, Échap ignored) | @2x |
| `reference-lists-15c-delete-in-use-{light,dark}.png` | Delete · the value became used meanwhile: « Désactiver à la place » | @2x |
| `reference-lists-15d-compact-menu-{light,dark}.png` | Compact ⋯ menu · « Supprimer… » disabled with its reason as a second line | @2x |
| `reference-lists-16a-loading-{light,dark}.png` | Loading · chooser and header at once, 6 skeleton rows, no « Ajouter » (aria-busy) | @2x |
| `reference-lists-16b-read-error-{light,dark}.png` | Read error (Storage) · #42 error block in the card's place, chooser still usable | @2x |
| `reference-lists-16c-maintenance-{light,dark}.png` | Maintenance · #42 banner, every control aria-disabled, reason on focus | @2x |
| `reference-lists-17a-long-label-760-{light,dark}.png` | Long content · 100-character label clamped to 2 lines, full text in the tooltip | @2x |
| `reference-lists-17b-long-label-640-{light,dark}.png` | Long content · 100-character label at 640 (compact: clamp lifted, the row grows) | @2x |
| `reference-lists-17c-long-list-760-{light,dark}.png` | Long list · Rôles des parties (19 values) · whole section (the window scrolls) | @2x |
| `reference-lists-17d-long-list-640-{light,dark}.png` | Long list · 640 × 460 scrolled to the end: « Ajouter une valeur » one Tab after the grid | @2x |

Data is the seed (`crates/harvey-core/src/reference/seed.rs`): seed colours where the seed sets one, otherwise the
rotation by position (bordeaux, rouille, ocre, olive, sauge, pin, ardoise, indigo, prune, taupe). In-use flags are
made up for the frames.

## Copy revision (#330, task 727)

The frames carry the copy of §0 of [`reference-lists-ux.md`](reference-lists-ux.md); only strings changed, no layout.

| Where | Now reads | Key |
|-------|-----------|-----|
| Sidebar item (also on the #42 `Settings window` and #43 `Settings · Général` pages, 62 labels) and `h1` | « Listes de choix » | `settings.section.reference_lists` |
| Section intro | « Renommez, recolorez et réordonnez vos valeurs. Un cadenas signale une valeur sur laquelle Harvey s’appuie : vous pouvez la renommer ou la désactiver, mais pas la supprimer. » | `ref.intro` |
| Column header, add-row select | « Équivaut à » | `ref.col.semantic`, `ref.add.semantic` |
| Badge tooltip (frame 03) | « Harvey traite cette valeur comme « Payée ». Cette équivalence ne peut pas être modifiée. » | `ref.semantic.badge_tip` |
| Disabled delete reason (02, 15d, Row menu, master tooltip) | « Harvey s’appuie sur cette valeur : vous pouvez la renommer ou la désactiver, mais pas la supprimer. » | `ref.delete.disabled_semantic` |
| Last active reason (06) | « C’est la seule valeur active qui équivaut à « Converti ». Activez-en une autre d’abord. » | `ref.active.disabled_last` |
| Add-row help, status lists | « Cette équivalence ne pourra plus être modifiée. » | `ref.add.semantic_help` |
| Practice areas: description, add-row code help | « Les domaines de droit de vos dossiers. Code facultatif, utilisable dans la numérotation. » / « Code court facultatif, utilisable dans la numérotation des dossiers (Réglages › Numérotation). 1 à 10 lettres majuscules ou chiffres. » | `ref.list.practice_area.description`, `ref.add.code_help` |
| Row error master (last active) | « Une valeur au moins doit rester active pour cette équivalence. Activez-en une autre d’abord. » | `validation.ref.semantic_last_active` |

`ref.code.help` (new) describes the inline and add-row code fields (`aria-describedby`); it has no visible text in the
frames. The generic `Settings / Sidebar item` master on Components keeps its sample label.

## Masters (`Components › Reference lists (#44)`)

| Master | Variants | Notes |
|--------|----------|-------|
| `Ref / Row` | Layout full (488) / compact (368) / stacked (200 % text) × Kind status / code / code-readonly / plain | The whole row, as front builds it. Cells: `handle`, `colour`, `label cell` (`label button`, hidden `rename field`, hidden `counter`, `second line`: badge or code in compact, `computed hint`, `inactive`, `saved`), `semantic` or `code`, `default`, `active`, `delete` / hidden `in use` (full) or `menu` (compact). Row height 48, padding 6 / 8, even. |
| `Ref / Header row` | Kind status / code / plain | 32 px, `etiquette` `texte-secondaire`. ★ and actions have visually hidden headers (no visible text). |
| `Ref / Handle` | rest, row-hover, hover, focus, picked, disabled | Ghost 28 + `grip-vertical`. |
| `Ref / Colour chip` | State rest / hover / focus / disabled × Tone active / inactive | 28 button, 12 dot + 1 px `--border` ring. |
| `Ref / Swatch` | rest, hover, focus, selected, selected+focus | 32 target, 20 dot, `check` in `liste-<c>-fond`. |
| `Ref / Semantic badge` | | `lock` 12 + name, `bg-muted` `text-texte-secondaire`, pill. |
| `Ref / Code` | Kind editable / readonly × State | Mono 13 (`font-mono`), « Aucun code » when empty. |
| `Ref / Default star` | off, off-hover, off-focus, off-disabled, on, on-focus, on-disabled | `star` 16; on = filled `marque-primaire`. |
| `Ref / Row action` | Icon trash-2 / info / ellipsis × rest / hover / focus / disabled | Ghost 28. |
| `Ref / Switch cell` | Value on / off × rest / focus / disabled | #42 Toggle 32 × 18 in a 48 cell. |
| `Control / Select 36` | rest, hover, focus, open, disabled | The chooser trigger and the « Équivaut à » select. |
| `Menu / Option`, `Menu / Item` | Option rest / highlighted / selected / selected+highlighted; Item default / destructive / note × rest / highlighted / disabled (with reason line) | Select listbox and compact ⋯ menu. |
| `Tooltip / Multiline` | | 248 max, the #41 tooltip with wrapping text. |
| `Ref / Colour popover`, `Ref / In-use popover`, `Ref / Row menu`, `Ref / Delete dialog` | Row menu: semantic / default / in-use / deactivated; dialog: default / busy / error-in-use | Overlays, `shadow-flottant`. |
| `Ref / Add row` | Layout full / compact × Kind status / code / plain | Two lines in full: the fields, then help + Annuler / Ajouter. |
| `Ref / Drop indicator`, `Ref / Row error`, `Ref / List notice` (reorder_mismatch / not_found), `Ref / Skeleton row` | | |

## Element → token / class

Type utilities are the brand ones (`brand/generated/tokens.css`): `corps` (14/20), `corps-fort`, `libelle`, `etiquette`
(12/16), `legende`, `titre-*`, plus `font-mono` for codes. Spacing 1 / 2 / 3 / 4 / 6 / 8 are the fixed px scale of the
`Harvey · Dimensions` collection.

| Element | Token / class |
|---------|---------------|
| Window background, content header | `bg-background` (`--surface-fond`) |
| h1 « Listes de choix » | `titre-carte` `text-foreground` (as #42 / #43) |
| Section intro, list description | `corps` `text-texte-secondaire` |
| « Liste » label | `libelle` `text-foreground` |
| Chooser trigger | `Select` (h 36, `border-input`, `bg-surface-surface`, `rounded-moyen`); menu `bg-popover` `shadow-flottant`, group headings `legende` uppercase `text-texte-secondaire`, selected option `bg-marque-primaire-teinte text-marque-primaire-teinte-texte` + `check` |
| Grid card | `bg-card border border-border rounded-grand overflow-hidden`; separators 1 px `bg-border` |
| Header row | h 32, `etiquette` `text-texte-secondaire` |
| Row | h 48 (grows with a second line or a wrapped label), `px-2 py-1.5` even; hover `bg-surface-survol/50` |
| Handle | Ghost 28, `grip-vertical` 16 `text-texte-secondaire`, row hover `text-foreground`; picked `bg-surface-bordure` (the shell's pressed look) + `aria-pressed`; `cursor-grab` / `cursor-grabbing` |
| Colour dot | **`LIST_PALETTE[c].dot`** (`bg-liste-<c>`), 12, `ring-1 ring-border`; deactivated `opacity-60` |
| Label | `corps` `text-foreground`, `line-clamp-2` (lifted at 200 %), hover `bg-surface-separateur rounded-petit`; deactivated `text-texte-secondaire` |
| Semantic badge | `bg-muted text-texte-secondaire border border-border rounded-full`, `etiquette`, `lock` 12. It is **not** coloured by the list colour: the badge names the fixed sens, the dot carries the value's colour |
| Value badge elsewhere in the app | **`LIST_PALETTE[c].badge`** (`border-liste-<c> bg-liste-<c>-fond text-liste-<c>`) — contrast below |
| Code | `font-mono` 13, `text-foreground` (editable) / `text-texte-secondaire` (read-only); « Aucun code » `corps` `text-texte-secondaire` |
| Second line (computed hint, « Désactivée », « Enregistré ») | `etiquette` `text-texte-secondaire`, `info` 12 / `check` 14 (`text-statut-succes` on the icon only) |
| Default ★ | `star` 16, off `text-texte-secondaire`, on `fill-marque-primaire text-marque-primaire` |
| Actif switch | #42 `Switch` (on `bg-primary`), disabled `opacity-50` |
| Delete, in use, ⋯ | Ghost 28, `trash-2` / `info` / `ellipsis` 16 `text-texte-secondaire`, disabled `opacity-50` + `aria-disabled` (stay focusable) |
| Focus | `ring-2 ring-ring` (`--marque-accent`) around the focused cell only, never the row |
| Inline fields (rename, code, add) | #43 `Control / Input` (h 36, `border-input`, focus `border-ring ring-1`), error `border-destructive` + `aria-invalid` |
| Field and row errors | #43 `Form / Field message` error: `circle-alert` 16 + `corps` `text-destructive`; row error band `bg-statut-erreur-fond` |
| List notice | `bg-statut-info-fond`, `info` 16 `text-statut-info`, `corps` `text-foreground`, close Ghost 28 |
| Maintenance banner, read error block | #42 `Settings / Banner` (attention), #42 `Settings / Placeholder` (error) |
| Tooltip | `bg-foreground text-card` (`surface-surface`), `corps`, padding 4 / 8, wraps at 248, `rounded-petit`, `shadow-flottant`; after 400 ms on hover and on focus |
| Popovers, menus, dialog | `bg-popover border border-border rounded-grand shadow-flottant`; scrim `bg-translucide-voile` |
| Colour popover swatch | 32 target, **`LIST_PALETTE[c].dot`** 20, current: `check` 12 in `text-liste-<c>-fond` + 2 px `ring-foreground`; focus `ring-ring` |
| Drop indicator | 2 px `bg-primary` line with a 6 px dot, inset 6 |
| Lifted row (mouse drag) | `bg-card border border-border shadow-flottant rounded-moyen` |
| Skeleton | `bg-muted` bars, `animate-pulse` (off under reduced motion) |

**List colours are only ever read from `LIST_PALETTE` / the `--liste-*` variables.** No hex, no Tailwind palette class
(`bg-blue-*`…) anywhere on this screen.

## Departures from the UX spec (to confirm)

1. **Compact breakpoint 29 rem, not 33 rem (D7).** The spec assumed a 200 px Settings sidebar (536 px column at 760).
   The real #42 sidebar is 224 px, so the column is **488 px** at 760: with 33 rem (528) the default window would
   already be compact. At 29 rem (464 px) the 760 window keeps the full table (label column 120 px with the 152 px
   invoice badge, 184 px with the 84 px prospect badge), and 640 (368 px) is compact. Frame 00a / 00c. The breakpoint
   keeps room for a classic scrollbar: when macOS shows scroll bars always (or a mouse is connected), the settings
   `<main>` scrollbar takes about 15 px, so a long list (frame 17c) leaves a 473 px table. A 30 rem (480 px) rule would
   flip the default window to compact on long lists only, and back on short ones.
2. **200 % text: a stacked row** (controls on one line, then the label, then the badge or code). At 200 % the 760
   window has a 132 px column, too narrow for the compact row. Frame 12b. The colour popover stays 5 × 2 there (the
   spec's 2 × 5 at 200 % isn't drawn).
3. **Swatch dot 20 px, not 12** so it can hold the `check` of the current colour; the chip in the row keeps 12.
4. **« Aucun code » in regular `texte-secondaire`**: the brand has no Inter Italic.
5. **Type**: the spec's `text-xs` maps to `etiquette` and `text-sm` to `corps`; errors and help in `corps` like #43.
6. **The header row has no visible text** over ★ and the actions (visually hidden column headers).
7. **The handle is never faded**: rest `texte-secondaire` (6.6:1), row hover `foreground`. The 60 % idea fails 1.4.11
   in light (2.69:1).
8. **Delete flows are drawn on Activités**: in status lists every value has an équivalence (« Équivaut à »), so every trash is disabled
   there (frame 02). The dialog copy reads « Supprimer « Négociation » ? » / liste « Activités ».
9. **Add row in two lines** (fields, then help + buttons) at full width too, since the help sentence doesn't fit
   beside the buttons in 488 px.
10. Lead decision applied: the « Statut calculé automatiquement » hint is keyed on the équivalence (decision 11), so
    Contestée and Irrécouvrable (équivalence `issued`) show it too (frame 20).

## Contrast (WCAG 2.2 AA)

Computed from the token hex values (`brand/tokens.json`), alpha composited where the frame uses opacity.
Text needs 4.5:1, UI parts and graphical objects 3:1 (1.4.11).

### The 10 list colours

`text` = `LIST_PALETTE[c].badge` text on its `-fond` (the coloured badge used in the rest of the app). `dot` = the
12 px dot / swatch on the card surface and on the window background.

| Colour | Light: on -fond (text, 4.5) | Light: dot on surface (3) | Light: dot on fond (3) | Dark: on -fond (text, 4.5) | Dark: dot on surface (3) | Dark: dot on fond (3) | Inactive dot (60 %) light / dark on surface |
|---|---|---|---|---|---|---|---|
| `liste-ardoise` | 4.83 ✓ | 5.79 ✓ | 5.18 ✓ | 5.32 ✓ | 6.26 ✓ | 6.82 ✓ | 2.55 / 3.12 (decorative) |
| `liste-bordeaux` | 5.69 ✓ | 7.21 ✓ | 6.45 ✓ | 4.85 ✓ | 5.31 ✓ | 5.78 ✓ | 3.03 / 2.76 (decorative) |
| `liste-indigo` | 7.18 ✓ | 9.22 ✓ | 8.25 ✓ | 4.94 ✓ | 5.26 ✓ | 5.73 ✓ | 3.26 / 2.76 (decorative) |
| `liste-ocre` | 4.99 ✓ | 5.75 ✓ | 5.15 ✓ | 6.27 ✓ | 7.76 ✓ | 8.45 ✓ | 2.54 / 3.68 (decorative) |
| `liste-olive` | 4.99 ✓ | 5.61 ✓ | 5.02 ✓ | 7.04 ✓ | 9.07 ✓ | 9.88 ✓ | 2.51 / 4.14 (decorative) |
| `liste-pin` | 5.01 ✓ | 5.65 ✓ | 5.06 ✓ | 7.07 ✓ | 9.21 ✓ | 10.03 ✓ | 2.56 / 4.18 (decorative) |
| `liste-prune` | 5.03 ✓ | 6.29 ✓ | 5.63 ✓ | 4.90 ✓ | 5.48 ✓ | 5.97 ✓ | 2.85 / 2.82 (decorative) |
| `liste-rouille` | 4.94 ✓ | 6.00 ✓ | 5.37 ✓ | 5.13 ✓ | 5.93 ✓ | 6.46 ✓ | 2.65 / 3.01 (decorative) |
| `liste-sauge` | 5.04 ✓ | 5.81 ✓ | 5.20 ✓ | 6.43 ✓ | 7.97 ✓ | 8.68 ✓ | 2.59 / 3.72 (decorative) |
| `liste-taupe` | 4.91 ✓ | 5.86 ✓ | 5.25 ✓ | 5.43 ✓ | 6.40 ✓ | 6.97 ✓ | 2.56 / 3.20 (decorative) |

The inactive dot (deactivated row, 60 %) is decorative: the state is carried by « Désactivée » and by the
`texte-secondaire` label (6.64 / 6.50:1), and the colour by its name in the popover caption and `aria-label`.

### Everything else on the screen

| Pair | Foreground / background | Light | Dark | Need |
|---|---|---|---|---|
| Value label, header text | `principal` / `surface` | 16.68 ✓ | 13.56 ✓ | 4.5 |
| Label on hovered row (survol 50 %) | `principal` / `survol50` | 14.18 ✓ | 13.09 ✓ | 4.5 |
| Deactivated label, « Désactivée », hint, help | `secondaire` / `surface` | 6.64 ✓ | 6.50 ✓ | 4.5 |
| Deactivated label on hovered row | `secondaire` / `survol50` | 5.64 ✓ | 6.28 ✓ | 4.5 |
| Intro, description, captions | `secondaire` / `fond` | 5.94 ✓ | 7.08 ✓ | 4.5 |
| Semantic badge (lock + name) | `secondaire` / `barre` | 5.34 ✓ | 7.08 ✓ | 4.5 |
| h1, « Liste » label | `principal` / `fond` | 14.93 ✓ | 14.77 ✓ | 4.5 |
| Selected option / nav item | `teinte-texte` / `teinte` | 9.38 ✓ | 9.36 ✓ | 4.5 |
| Field error, row error, dialog error | `erreur` / `surface` | 6.25 ✓ | 7.35 ✓ | 4.5 |
| Error on erreur-fond (row error band) | `erreur` / `erreur-fond` | 5.07 ✓ | 6.71 ✓ | 4.5 |
| List notice text | `principal` / `info-fond` | 13.83 ✓ | 12.44 ✓ | 4.5 |
| Notice icon | `info` / `info-fond` | 5.58 ✓ | 7.12 ✓ | 3 |
| Primary / destructive button | `sur-primaire` / `primaire` | 10.20 ✓ | 8.12 ✓ | 4.5 |
| Star on, switch on (UI) | `primaire` / `surface` | 10.20 ✓ | 7.40 ✓ | 3 |
| Focus ring --ring on surface | `accent` / `surface` | 5.89 ✓ | 7.71 ✓ | 3 |
| Focus ring --ring on fond | `accent` / `fond` | 5.27 ✓ | 8.39 ✓ | 3 |
| Control border (input, select) | `ctrl` / `surface` | 3.89 ✓ | 4.26 ✓ | 3 |
| Tooltip text | `surface` / `principal` | 16.68 ✓ | 13.56 ✓ | 4.5 |
| Disabled control (50 %) | `secondaire50` / `surface` | 2.22 | 2.67 | exempt (WCAG 1.4.3, disabled) |

Row actions, handle and star at rest use full `texte-secondaire` (6.64 / 6.50:1 on the surface, 5.64 / 6.28:1 on a
hovered row). Disabled controls (50 %) are exempt (1.4.3 / 1.4.11, inactive components); each one keeps its reason as a
tooltip and `aria-describedby`.
