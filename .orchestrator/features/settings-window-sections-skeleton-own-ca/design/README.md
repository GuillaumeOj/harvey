# Settings window: hi-fi frames (#42)

## Source file

Shared Drive file `Harvey.figcraft` (« My Drive » of the team account), page **Settings window**.
Each frame comes twice, light then dark (dark on the right, through the `Harvey · Couleurs` dark mode,
not copied colours). Every reusable piece is a master on the file's **Components** page (below), and the
frames use instances of them only.

All fills, strokes and text colours are bound to the `Harvey · Couleurs` variables, radii to
`Harvey · Dimensions`. The PNGs here are 2x exports of those frames.

The spec is [`settings-ux.md`](settings-ux.md). This file says how each element maps to a token or a
Tailwind class, and where the frames depart from the spec.

Type uses the brand text-style utilities (`corps`, `corps-fort`, `titre-carte`, `legende`, …): `globals.css`
resets Tailwind's `text-*` sizes, `font-*` weights and families, so `text-xs`, `font-medium`, `font-semibold` or
`font-serif` produce nothing. A size with no brand style is a rem arbitrary value, so it follows the text size.

## Components page

The **Components** page of `Harvey.figcraft` (third, after « Icône d'application ») holds the file's shared
masters. The Settings window frames and the App shell (#40) frames use instances of them only: no master is
left on either page, and nothing is detached. Text, icons and nested controls are instance overrides. A row
without a help line has its help layer hidden. Layer and variant names are in English; the UI copy stays French.

| Section | Master | Variants |
|---|---|---|
| Icons · Lucide | `Icon / <lucide name>`, one master per icon: `building-2`, `calendar`, `calendar-clock`, `check`, `chevron-down`, `circle-alert`, `clock`, `external-link`, `file-question`, `folder-open`, `hard-drive`, `hash`, `hourglass`, `info`, `layout-dashboard`, `list`, `panel-left`, `panel-top`, `play`, `plug`, `plus`, `power`, `receipt`, `receipt-euro`, `search`, `settings`, `shield-check`, `sliders-horizontal`, `square`, `user`, `user-plus`, `users`, `wrench`, `x` | none: size and colour are instance overrides |
| Controls | `Control / Toggle` | `Value` on · off × `State` rest · focus · disabled · error; `Text size` 150 % and 200 % (off, rest) |
| | `Control / Select` | `State` rest · hover · focus · disabled · error; `Text size` 150 % and 200 % (rest) |
| | `Control / Text field` | `State` rest · hover · focus · disabled · error |
| | `Button / Secondary` | `State` rest · hover · focus · disabled |
| Settings window (#42) | `Settings / Sidebar item` | `State` rest · hover · selected · focus · selected+focus · pressed · inactive; `Text size` 150 % and 200 % (rest, selected) |
| | `Settings / Row` | `Control` toggle · select · text field · value · any × `Layout` inline · stacked × `State` rest · focus · saved · disabled · error · loading × `Text size` 100 · 150 · 200 %: only the 20 combinations the frames use |
| | `Settings / Row group` | `State` rest · loading. The card is a slot (« Rows ») that takes `Settings / Row` instances and the 1 px row separators |
| | `Settings / Banner` | `Tone` attention (wrench) · success (check) |
| | `Settings / Placeholder` | `State` placeholder · error (adds « Réessayer », a `Button / Secondary`) |
| | `Settings / Saved feedback`, `Settings / Inline error` | none: nested in the saved and error rows |
| | `Window / Traffic lights` | none (zoom disabled, as in Settings) |

- **Lucide**: lucide-react 1.82.0, the version `ui/package.json` uses, stroke 1.5. In code, use the `lucide-react`
  component of the same name with `strokeWidth={1.5}` and `aria-hidden`.
- **App icon**: an instance of `Icône Harvey / Par défaut` (light) or `Icône Harvey / Sombre` (dark). It is scaled
  to 96 inside a squircle slot. These two masters stay on the brand page « Icône d'application ». In code: the
  `brand/icon/` art with `alt=""`, since the name « Harvey » sits right under it.
- **Controls are stand-ins**: the Brand guide draws buttons and fields but has no toggle and no select. They follow
  the Brand guide style, and #41's kit replaces them when it lands: use the shadcn `Switch`, `Select`, `Input` and
  `Button variant="outline"` with the classes below. The focus, disabled, hover and error variants are the states
  in the tables below, drawn on the control itself. At 150 % and 200 % text, the `Text size` variants are the
  rem-scaled sizes.
- **#41**: the "UI kit (#41)" masters move to Components when #41 lands. The nine icons duplicated there (search,
  x, plus, users, calendar, check, chevron-down, circle-alert, info) are merged then. Until then, the Settings and
  #40 frames use only the Components page, and #41's frames use only their own page.

## Files

| File | What it shows |
|---|---|
| `settings-01-first-open-{light,dark}.png` | First open: Général selected, focus ring on the selected item (§2, §3) |
| `settings-02a-minimum-{light,dark}.png` | 640 × 460 minimum: rows wrap, the select and the field stack under their label (§4) |
| `settings-02b-wide-{light,dark}.png` | 1100 × 700: the column stops at 600 and centres (§4) |
| `settings-03-sidebar-states-{light,dark}.png` | Section list item: rest, hover, selected, focus-visible, selected + focus, pressed, window inactive (§3) |
| `settings-04a-generic-section-{light,dark}.png` | Generic section: intro line, two groups, toggle / select / text field rows (§4) |
| `settings-04b-long-scrolled-{light,dark}.png` | Long section scrolled: header hairline appears (§4) |
| `settings-05-row-states-{light,dark}.png` | Row states: rest, focus, « Enregistré » (field and toggle), disabled, validation error, write error (§5) |
| `settings-06a-maintenance-on-{light,dark}.png` | Maintenance banner on, controls disabled (§7) |
| `settings-06b-maintenance-off-{light,dark}.png` | Maintenance finished: success banner, 4 s (§7) |
| `settings-06c-maintenance-placeholder-{light,dark}.png` | Banner over a placeholder section (Sauvegarde) (§7) |
| `settings-07-reopened-placeholder-{light,dark}.png` | Reopened on another section (Numérotation): placeholder (§2, §6) |
| `settings-08-about-{light,dark}.png` | À propos, full content, tall window (§6) |
| `settings-09a-loading-rows-{light,dark}.png` | Loading: row skeletons (§8) |
| `settings-09b-loading-about-{light,dark}.png` | Loading: À propos values as skeletons (§8) |
| `settings-09c-error-{light,dark}.png` | Read failed (`error.storage`): error block with « Réessayer » (§8) |
| `settings-10a-larger-text-150-{light,dark}.png` | Larger text, 150 % (§4, larger text) |
| `settings-10b-larger-text-200-{light,dark}.png` | Larger text, 200 %: rows stack, h1 truncates (§4, larger text) |

## New tokens

| Token | Light | Dark | Why |
|---|---|---|---|
| `color.surface.bordure-controle` → `--surface-bordure-controle` | `#87807A` | `#898078` | Border of a field, a select, the off toggle track. `surface.bordure` is only 1.5:1, under the 3:1 WCAG 1.4.11 asks of a control's edge. Same values as the Drive variable `surface/bordure-controle` (#50). |
| shadcn `--input` now maps to `surface.bordure-controle` | | | So `border-input` (shadcn `Input`, `Select`, `Switch` off) meets 3:1 everywhere, not only in settings. `--input` is now a border colour, plus the off toggle track: shadcn's dark fills (`dark:bg-input/30`, `/50`) must use `surface-bordure` instead, as `Button variant="outline"` does. The one exception is the `Switch` off track: replace `dark:data-[state=unchecked]:bg-input/80` with plain `bg-input` in both modes, since a `surface-bordure` track is 1.2:1 in dark (the frames and `contrast.md` use `bordure-controle`, 4.26:1). Check this after every `shadcn add`. |
| `settings.*` → `--reglages-*` (rem) | | | Settings window sizes, below. `brand/build-tokens.ts` emits them like the `shell` group. |

No new tint: the banners reuse `statut.attention-fond` and `statut.succes-fond`, as the spec says
(§9). The ux hand-off note asked for `--attention-teinte` / `--succes-teinte`; the spec wins.

## Sizes

| Token | px | Use |
|---|---|---|
| `--reglages-barre-laterale-largeur` | 224 (14rem) | Section list width |
| `--reglages-colonne-largeur-max` | 600 | Content column max width |
| `--reglages-ligne-hauteur-min` | 44 | Row min height |
| `--reglages-controle-colonne-min` / `-max` | 128 / 280 | Control column |
| `--reglages-champ-largeur` | 200 | Default select and text field width |
| `--reglages-message-largeur-max` | 280 | Inline error message max width |
| `--coque-barre-outils-hauteur` | 52 | Sidebar header (traffic lights) and content header |
| `--coque-ligne-navigation` | 32 | Section list item height |

Window: default 760 × 540, minimum 640 × 460 (Tauri config, not a token). Traffic lights at
x 16, y 20, as in #40.

## Window and section list

| Element | Classes / tokens |
|---|---|
| Window background | `bg-background` (`surface.fond`) |
| Section list | `w-(--reglages-barre-laterale-largeur) bg-translucide-barre-laterale border-r border-sidebar-border`, `role="tablist" aria-orientation="vertical"` |
| Sidebar header (drag region, traffic lights) | `h-(--coque-barre-outils-hauteur)`, `data-tauri-drag-region` |
| List padding | `px-2 pt-2`, items stacked with no gap |
| Item | `flex h-(--coque-ligne-navigation) items-center gap-2.5 rounded-(--rayon-petit) px-3`, `role="tab"` |
| Item icon | 16, `text-muted-foreground` |
| Item label, rest | `corps text-foreground`, truncates |
| Hover | `bg-surface-survol` |
| Selected | `bg-sidebar-accent text-sidebar-accent-foreground`, label `corps-fort`, icon `text-sidebar-accent-foreground`, `aria-selected="true"` |
| Pressed | `bg-marque-primaire-teinte-appuye` |
| Focus-visible | `outline-2 outline-offset-2 outline-ring` (`marque.accent`), radius 10 |
| Window inactive | selected keeps `bg-sidebar-accent`, label `text-muted-foreground` |
| Separator before À propos | `mx-3 my-1.5 h-px bg-sidebar-border` |

## Content

| Element | Classes / tokens |
|---|---|
| Content header | `h-(--coque-barre-outils-hauteur) px-6 bg-background`, drag region |
| h1 (section name) | `titre-carte text-foreground truncate` (15/20 semibold) |
| Header hairline (scrolled only) | `border-b border-border`, only while `scrollTop > 0` |
| Body | `overflow-y-auto px-6 pt-2 pb-8`, `role="tabpanel"` |
| Column | `mx-auto w-full max-w-(--reglages-colonne-largeur-max)` |
| Section intro | `corps text-muted-foreground`, then 16 |
| Group title | `legende text-muted-foreground` (11/14 semibold, uppercase, 0.06em), 8 above the card |
| Group card | `rounded-(--rayon-moyen) border border-border bg-card`, `role="group"` + `aria-labelledby` the title; 24 between groups |
| Row | `flex items-start gap-4 min-h-(--reglages-ligne-hauteur-min) px-4 py-[0.75rem]`, 1 px `border-t border-border` between rows. The 12 top and bottom padding is the same for every control (see « Row padding and control alignment » below) |
| Row label | `corps-fort text-foreground` |
| Help text | `text-[0.75rem]/[1rem] text-muted-foreground`, 2 under the label (12/16: no brand style, see open points) |
| Control column | right-aligned, `shrink-0 self-start`; stacked under the help text (8 gap, full width) when the control is wider than 160 and the label would get less than 160. Column width `min(var(--reglages-controle-colonne-min), 100%)` to `--reglages-controle-colonne-max`, so it never overflows a narrow column |
| Toggle (`Switch`) | 36 × 20; on: track `bg-primary`, knob `bg-card`; off: track `bg-input` (`bordure-controle`), knob `bg-card` |
| Select / text field | `h-7 w-(--reglages-champ-largeur) max-w-full rounded-(--rayon-petit) border border-input bg-card px-2 corps`, chevron-down 16 `text-muted-foreground` |
| Control focus | `outline-2 outline-offset-2 outline-ring`, on the control only, not the row |
| Disabled (maintenance) | control `opacity-50`, `disabled`; label and help unchanged |
| « Enregistré » | `check` 14 `text-statut-succes` + `text-[0.75rem]/[1rem] text-muted-foreground`, gap 4, 12 left of the control; shows 2 s then fades 150 ms (`--duree`). The visible text is `aria-hidden`: the one window-level live region announces « {label} : enregistré » (spec §3.2) |
| Validation error | field `border-destructive`; under the control, right-aligned, max `--reglages-message-largeur-max`: `circle-alert` 14 + `text-[0.75rem]/[1rem] text-destructive`, gap 6; row grows; `aria-invalid` + `aria-describedby` |
| Write error (`error.storage`) | same message line under a toggle: « L’enregistrement a échoué. Réessayez. », the toggle goes back to its old value |

### Row padding and control alignment

Every row has the same 12 (`py-[0.75rem]`, not `py-3`: `globals.css` maps the spacing steps 1–8 to px tokens, so `py-3` would stay 12 px at larger text while the frames and the rem min height scale) between its top edge and the first thing in it, and between
its last thing and its bottom edge, whatever the control. The first line of a row is as tall as
the taller of the label line (18, the `corps-fort` line height) and the control. That taller one
sits at the 12 padding, and the other is centred on it:

| Control | Height | Control top | Label top | Help top |
|---|---|---|---|---|
| Toggle (`Switch`) | 20 (`h-5`) | 12 | 13 | 33 |
| Select, text field | 28 (`h-7`) | 12 | 17 | 37 |
| None (À propos value) | 18 (text) | 12 | 12 | — (18 + 24 = 42, so the 44 min height leaves 14 under it) |

Classes (row and control column as in the table above; the control has no top margin):

- Label offset = (control height − 1.125rem label line) / 2: `mt-[0.0625rem]` beside a toggle,
  `mt-[0.3125rem]` beside a select or a field, none otherwise. Help keeps `mt-0.5` under the label.
- All rem, so the rule holds at 150 % and 200 % text (frames 10a and 10b: toggle 30/40, label
  offset 1.5/2).
- A stacked row (control under the help text, frames 02a, 10a, 10b) has no first-line control:
  no label offset, the label sits at the 12 padding and the control 8 under the help.
- « Enregistré », the focus ring and the inline error follow the control: « Enregistré » centred on
  it, the ring 4 outside it, the error 6 under it. The row's bottom padding is 12 under the lowest
  of help, control and error.
- Skeleton rows (09a) follow the same rule: control bar at 12, label bar centred on it.

## Banners

| Element | Classes / tokens |
|---|---|
| Maintenance on | `rounded-(--rayon-moyen) border border-statut-attention/35 bg-statut-attention-fond p-3`, `wrench` 16 `text-statut-attention`, gap 10; title corps-fort, body corps, both `text-foreground`; `role="status"`; 24 under it |
| Maintenance off | same with `succes`: `border-statut-succes/35 bg-statut-succes-fond`, `check`; shown 4 s |

## Placeholder, error and loading

| Element | Classes / tokens |
|---|---|
| Block | centred, width 320, top at 42 % of the body height |
| Illustration | 72 circle, 1.5 px `border-muted-foreground`, icon 40 `text-muted-foreground` (section icon; `circle-alert` in `text-destructive` for the error) |
| Title (h2) | `text-[0.9375rem]/[1.25rem] font-[500] text-foreground` (15/20 medium), 16 under the circle |
| Body | `corps text-muted-foreground`, 6 under the title |
| « Réessayer » | `Button variant="outline"`, h 32, `bg-card border-input`, label corps-fort; 16 under the body |
| Skeleton bars | `rounded-full bg-surface-separateur`, label 140 × 10, help 220 × 8, control 96 × 10; three rows per group; `aria-busy="true"` on the panel |

## À propos

| Element | Classes / tokens |
|---|---|
| App icon | 96, squircle (radius 22 %, continuous corners), 16 under the header |
| « Harvey » | `font-lecture text-[1.75rem]/[2.125rem] font-[500] text-foreground` (Newsreader 28/34 medium) |
| « Version 0.1.0 » | corps `text-muted-foreground`, 4 under the name, 24 to the first group |
| Information values | right column: corps `text-foreground`; version in JetBrains Mono (`font-mono`) |
| Font rows | each font name in its own family; licence `text-muted-foreground` |
| « Données stockées localement » | group title, then one paragraph, `corps text-muted-foreground max-w-[30rem]` (480, no card) |
| Reserved slot (#48) | dashed annotation only; nothing renders |

## Larger text

All sizes above are rem, so the window follows the text size. At 150 % and 200 % the section list
keeps 14rem (wider in px), rows stack more often, labels wrap, the h1 truncates with an ellipsis and
a `title` tooltip. The section list takes 448 px at 200 %, so at the 640 px minimum the column is only
144 px: the select and the field are `max-w-full` and a stacked control takes the column width (frame 10b
draws the select at the column width, not at `--reglages-champ-largeur`).

## Contrast

[`contrast.md`](contrast.md): every text / background pair and every non-text element, light and
dark. All pass AA.

## Departures from the spec

| Spec | Frames | Why |
|---|---|---|
| Sidebar 200 (§1, proposal) | 224 | « Widget & barre de menus » truncates at 200 with the 12 + 16 + 10 + 12 item padding. |
| Item gap 8, rest label `text-muted-foreground` (§3) | gap 10, rest label `text-foreground` | Same as the main window's sidebar (#40), so the two lists look alike. Both pass AA. |
| Toggle off track `border` colour | `bordure-controle` | `surface.bordure` is 1.5:1, below 3:1. |
| ux hand-off note: new tints, traffic lights y 18 | no new tint, y 20 | The spec (§9) and #40 say so. |

## Open points

- Controls are stand-ins until #41: the kit's `Switch`, `Select`, `Input` and outline `Button`
  replace them; sizes and tokens above stay. When #41 lands, its masters join the Components page (see above).
- Help and error text use 12/16, which has no brand text style. If the brand adds a
  `texte.legende-courante` style, swap it in.
- The text styles are in px in `tokens.json` and the rem conversion is done by the generator, as noted in #40.
