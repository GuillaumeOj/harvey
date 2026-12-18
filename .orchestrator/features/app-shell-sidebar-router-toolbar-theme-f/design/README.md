# App shell: frames and tokens (#40)

Frames for `shell-ux.md` (behaviour, focus, copy and shortcuts are there; this file says how the shell looks and which
token or class each element uses). Every frame exists in light and dark; dark uses the same classes, only token values
change.

## Source file

The frames live in the shared **`Harvey.figcraft`** on Google Drive (`My Drive/Harvey.figcraft`), on the page
« App shell (#40) »: 28 frames, light and dark, plus the « Components » section on their left. Only that page changed;
the other pages are not touched. There is no `.figcraft` file in the repo.

Page, frame and layer names are in English (`02 Window · collapsed + tooltip · 1200 · light`, `Toolbar (role=toolbar)`,
`Nav link (collapsed) · Clients · active`, `traffic light (native …)`); only the text layers that are UI copy stay in
French. The captions and notes in the 05 and 06 strips are annotations, so they are in English too.

Every fill, stroke, corner radius, padding and gap is **bound** to that file's own variables, not typed as a literal:

- `Harvey · Couleurs`, modes `Clair` / `Sombre`: every `color.*` token as `<group>/<name>` (e.g. `surface/fond`).
  This feature added `surface/survol`, `marque/primaire-teinte-appuye`, `translucide/barre-laterale` and
  `translucide/voile`.
- `Harvey · Dimensions`, mode `Défaut`: `rayon/*`, `espace/*`, and the 9 `coque/*` shell sizes this feature added (below).

The only literals are native or illustrative: the traffic lights (drawn by macOS), the desktop gradient behind the
vibrancy, the drop shadow (`--ombre-flottant`, which is not a variable in either collection) and the toolbar's leading
padding (12 / 80 px, see « Collapsed layout »). The shell uses none of the Brand guide components.

### Icons and components

Icons are **Lucide 0.468** (lucide.dev, ISC licence), converted from the `lucide-static` SVGs to vector networks, not
redrawn. The code uses the same set through `lucide-react`, so nothing here is a custom glyph.

Since #42 (task 676) these masters are on the shared **Components** page of `Harvey.figcraft`, not on « App shell (#40) »; the frames still use them as instances. The « Components » section held one main component per icon, named `Icon / <lucide name>`, 16 × 16, stroke 1.5, round
caps and joins, stroke bound to `texte/secondaire`. Each component's description names the library and the licence.
Every icon in the 28 frames (468 of them) is an **instance** of these, never a copy. Instances override only:

- size: 14 (timer button), 18 (palette field), 96 (placeholder, not found), and 24 / 32 / 144 / 192 at 150 % and 200 %;
- stroke colour: `texte/principal` (hover and pressed toolbar buttons), `marque/primaire-teinte-texte` (active and
  pressed links, approvals badge);
- stroke weight: only at larger text (2 / 2.67 at 16 px × 150 / 200 %). The 96 px illustrations keep 1.5
  (`absoluteStrokeWidth`).

The components are `Icon / layout-dashboard`, `users`, `user-plus`, `folder-open`, `user`, `building-2`, `clock`,
`receipt-euro`, `calendar`, `settings`, `panel-left`, `search`, `plus`, `shield-check`, `square`, `play`, `x`,
`hourglass`, `file-question`. `shell-00-components.png` shows them.

## Files (PNG @2x)

| File | Frame |
|------|-------|
| `shell-00-components.png` | The « Components » section: the 19 icon components and the library note |
| `shell-01-expanded-1200-{light,dark}.png` | Window 1200 × 800, sidebar expanded, Tableau de bord active, placeholder page |
| `shell-02-collapsed-tooltip-1200-{light,dark}.png` | Same, collapsed by the user, Clients active, tooltip « Clients ⌘2 »; full-width toolbar, rail below it |
| `shell-03-narrow-960-collapsed-{light,dark}.png` | Minimum width 960 × 640: collapsed whatever the setting, no keycap in search; same collapsed layout |
| `shell-03-narrow-960-overlay-{light,dark}.png` | Same, toggled: the sidebar as an overlay over the scrim |
| `shell-04-wide-1600-{light,dark}.png` | 1600 × 1000, timer running, 3 approvals; slots pinned right, content full bleed |
| `shell-05-sidebar-item-states-{light,dark}.png` | Link states, expanded and collapsed, plus Réglages |
| `shell-06-toolbar-states-{light,dark}.png` | Toggle, search trigger, timer slot, « + » and its empty menu, approvals badge |
| `shell-07-page-not-found-{light,dark}.png` | « Page introuvable » (no sidebar item active) |
| `shell-08-palette-{empty,typed}-{light,dark}.png` | Search palette placeholder, empty and with typed text |
| `shell-09-shortcuts-help-{light,dark}.png` | Shortcut help sheet at max height, body scrolling |
| `shell-10-reduced-transparency-{light,dark}.png` | Opaque sidebar |
| `shell-10-text-150-{light,dark}.png`, `shell-10-text-200-{light,dark}.png` | Larger text, 150 % and 200 % |

**Reduced motion** has no frame: nothing static changes. `--duree` is already 0 ms under `prefers-reduced-motion`
(tokens.css), so the width change, label fade, overlay slide and dialog entrances become instant; the frames are 01–03.

## New tokens (`brand/tokens.json`, regenerated; `bun brand/build-tokens.ts --check` passes)

| Token | CSS | Light / dark | Use |
|-------|-----|--------------|-----|
| `color.surface.survol` | `--surface-survol` | #E0D9CD / #2A2421 | Sidebar link hover (on the sidebar surface) |
| `color.marque.primaire-teinte-appuye` | `--marque-primaire-teinte-appuye` | #E2C5CA / #4A2A30 | Pressed link, one step deeper than `--sidebar-accent` (text on it ≥ 8:1) |
| `translucide.barre-laterale` | `--translucide-barre-laterale` | #EBE6DDC7 / #1A1614CC | **Vibrancy surface**: the sidebar's own paint over the window's `sidebar` vibrancy effect |
| `translucide.voile` | `--translucide-voile` | #221D1A3D / #00000080 | Scrim: narrow overlay and dialogs |
| `shell.*` | `--coque-*` (rem) | | Sizes below; the breakpoint stays in px |

`translucide.*` is CSS only (no alpha in the widget's Swift file). `globals.css` needs `--color-surface-survol`,
`--color-marque-primaire-teinte-appuye`, `--color-translucide-barre-laterale` and `--color-translucide-voile` in its
`@theme inline` block to get `bg-surface-survol` and the rest.

## Sizes and window

| What | Value | Token |
|------|-------|-------|
| Sidebar expanded / collapsed | 240 / 56 px (15 / 3.5 rem) | `--coque-barre-laterale-largeur`, `--coque-barre-laterale-largeur-repliee` |
| Toolbar height = sidebar header height | 52 px (3.25 rem) | `--coque-barre-outils-hauteur` |
| Nav row, toolbar control | 32 px (2 rem) | `--coque-ligne-navigation`, `--coque-controle` |
| Search trigger max width | 480 px | `--coque-recherche-largeur-max` |
| Timer slot | 200 px | `--coque-minuteur-largeur` |
| Palette, help sheet width | 560 px | `--coque-dialogue-largeur` |
| Breakpoint | 1100 px (px, never rem) | `--coque-point-de-rupture` (documentation: a CSS var can't feed `@media`; use `max-[1100px]:` or the JS check) |
| **`trafficLightPosition`** | **x 16, y 20** (12 px buttons, centred on the 52 px header; they span x 16 → 68). Expanded they sit on the sidebar header; collapsed, on the toolbar (see « Collapsed layout ») | Tauri window config. Verify in the built app: if Tauri measures to a different origin, adjust y until the centres sit at y 26 |
| Window | min 960 × 640, default 1200 × 800, overlay title bar, hidden title, corner radius 10 (macOS) | |

## Collapsed layout (changed in #40 review: window controls on the toolbar only)

The macOS traffic lights (x 16 → 68, y 20 → 32) must sit on **one** background. Expanded, that is the sidebar header,
as before. Collapsed, the 56 px rail used to run from y 0 and the buttons straddled the rail and the toolbar; now the
**toolbar is a full-width top bar** and the rail starts below it. Frames 02 and 03-collapsed show it, light and dark.

| | Expanded (240) | Collapsed (56, by the user or below 1100 px) |
|---|---|---|
| Toolbar box | x 240 → window right, y 0 → 52 | **x 0 → window right**, y 0 → 52 |
| Toolbar leading padding | 12 px | **80 px** (toggle at x 80; traffic lights at 16 → 68 sit inside the bar's padding) |
| Toolbar border | `border-b border-border`, under the toolbar only | same class, now **full width** (x 0 → right) at y 51 |
| Sidebar box | x 0, y 0 → bottom, 240 wide | **x 0, y 52 → bottom**, 56 wide; no header; first row at y 60 |
| Sidebar border | `border-r border-sidebar-border`, y 0 → bottom | same class, **y 52 → bottom** (it meets the toolbar's bottom border) |
| Traffic lights over | sidebar (`bg-translucide-barre-laterale` + vibrancy) | toolbar (`bg-background`) |
| Drag region | sidebar header + toolbar spacer | toolbar: its leading 80 px and the spacer |
| Content | x 240, y 52 | x 56, y 52 (unchanged) |

For front, in CSS terms: make the shell a two-row grid when collapsed, `grid-template-rows: var(--coque-barre-outils-hauteur) 1fr`
and `grid-template-columns: var(--coque-barre-laterale-largeur-repliee) 1fr`, with the toolbar on row 1 spanning both
columns (`col-span-2`) and the rail and `<main>` on row 2. Expanded, keep today's layout: the sidebar spans both rows
in column 1 and the toolbar sits in row 1, column 2. The toolbar's `pl` switches from 12 px to `pl-[80px]`: it reserves room for the
native traffic lights, which do not scale with text size, so it stays in px (not rem, not a token). No z-index is needed: the toolbar and the rail do not
overlap. The width animation (`--duree`) runs on the column; the toolbar's leading padding switches with it.

**Narrow overlay (960, toggled open).** The overlay is an expanded sidebar, so it keeps the sidebar background at the
top: it is `fixed` at x 0, **y 0** → bottom, 240 wide, above the full-width toolbar and the rail (z-order: page <
toolbar and rail < scrim < overlay < toolbar toggle). The traffic lights sit on its header, as when expanded. The
toolbar toggle stays above the overlay at x 80 in its pressed look (`relative z-*` higher than the overlay's), so it is
still the visible way to close it. The scrim covers x 240 → right, toolbar included.

The 05 strip draws links only, without a header, so its collapsed column does not change.

## Sidebar

| Element | Class / token | Notes |
|---------|---------------|-------|
| Container | `bg-translucide-barre-laterale` over the window vibrancy (`sidebar` material, `followsWindowActiveState`), `border-r border-sidebar-border` | Reduced transparency: `bg-sidebar` (`--surface-barre-laterale`, opaque) instead; nothing else changes |
| Header | Expanded and narrow overlay only: 52 px, drag region, traffic lights only, no wordmark (#256) | Same in the narrow overlay (the toolbar toggle sits at its place). **Collapsed: no sidebar header at all**; the rail starts under the toolbar |
| List | `<nav aria-label="Navigation principale"><ul>`, starts 8 px under the header (collapsed: 8 px under the rail's top, so the rows keep the same window y, 60), rows 32 px, 2 px apart, `mx-2` (8 px) | Scrolls (`overflow-y-auto`) when it does not fit above Réglages (200 % frame); Réglages stays pinned |
| Link | `flex h-(--coque-ligne-navigation) items-center gap-2.5 rounded-(--rayon-petit) px-3` (16 px icon at x 20 from the sidebar edge in **both** states) | Label `corps text-foreground`, `truncate`; icon `size-[1rem] text-muted-foreground`, stroke 1.5 |
| hover | `bg-surface-survol` | |
| active (`aria-current="page"`) | `bg-sidebar-accent text-sidebar-accent-foreground`, label `corps-fort` | Icon takes the same foreground. Active + hover keeps the active look |
| pressed | `bg-marque-primaire-teinte-appuye text-sidebar-accent-foreground` | Also on Réglages (briefly) |
| focus-visible | `outline-2 outline-offset-2 outline-ring` (full `--ring`, radius 10 = 6 + offset) | Never `ring-ring/50` |
| inactive window | active link keeps its fill, foreground `text-muted-foreground` | |
| Collapsed link | 40 × 32 pill at x 8, label `sr-only` | Tooltip `side="right"`, 6 px off the sidebar edge: `bg-foreground text-background corps-fort`, chord in `text-border`, `rounded-(--rayon-petit) px-2 h-7`, `--ombre-flottant` |
| Separator | 1 px `bg-sidebar-border`, inset 12 px, 8 px above Réglages | `--sidebar-border` and not `--surface-separateur`: in light the latter equals the sidebar surface and would vanish |
| Réglages | Same link component, 12 px from the bottom, **never active** | Icon `settings` |

Icons, in order (lucide names, same set for the tooltips and help sheet): Tableau de bord `layout-dashboard` · Clients
`users` · Prospects `user-plus` · Dossiers `folder-open` · Personnes `user` · Sociétés `building-2` · Temps `clock` ·
Facturation `receipt-euro` · Agenda `calendar` · Réglages `settings`. Toolbar: `panel-left`, `search`, `plus`,
`shield-check`; timer stand-in `square` (stop) / `play` (resume); help sheet `x`. Placeholder `hourglass`, not found
`file-question`, both 96 px with stroke 1.5 (`absoluteStrokeWidth`), `text-muted-foreground`.

## Toolbar

| Element | Class / token | Notes |
|---------|---------------|-------|
| Bar | `role="toolbar"`, `h-(--coque-barre-outils-hauteur) bg-background border-b border-border flex items-center gap-2 pr-3` | Leading padding **12 px expanded; 80 px collapsed/narrow, measured from the window edge** because the bar then starts at x 0: the toggle sits at x 80, 12 px clear of the traffic lights (they end at 68; the UX spec's 72 was too tight once drawn). Collapsed it spans the full window width (« Collapsed layout ») |
| Toggle | ghost icon button 32 × 32 (`size-(--coque-controle)`), `rounded-(--rayon-petit)`, icon `text-muted-foreground` | hover `bg-surface-separateur`, pressed `bg-surface-bordure`, focus-visible as above; hover/pressed icon `text-foreground` |
| Search trigger | `<button>` `h-(--coque-controle) w-full max-w-(--coque-recherche-largeur-max) rounded-(--rayon-petit) border border-input bg-card pl-2.5 pr-1.5 gap-2`, text `corps text-muted-foreground` | hover `border-muted-foreground`; pressed / palette open `bg-surface-separateur`; keycap `bg-surface-separateur text-muted-foreground corps-fort` (13 px; the frames draw 12 px, no brand style has that size), `h-5 px-1.5 rounded-(--rayon-petit)`. Keycap hidden below 1100 px; icon-only ghost button below ~560 px of room |
| Spacer | `flex-1`, drag region | |
| Timer slot | 200 px, `h-(--coque-controle) rounded-(--rayon-petit) border border-border bg-card pl-2.5 pr-1 gap-2` | Stand-in for #85: 8 px dot (`bg-primary` running, `bg-muted-foreground` paused), reference `font-mono` 12 px `truncate` (`2026-0042` fits whole at 100 %), time `font-mono` medium (`text-foreground` running, `text-muted-foreground` paused), 24 px button `square` (Arrêter) or `play` (Reprendre). Empty: not rendered, no width. When room runs out the chip shrinks (min 140 px × text scale) and the reference ellipsizes before the time (200 % frame) |
| « + » | ghost icon button, as the toggle | Open: pressed look held |
| « + » menu | `bg-popover border border-border rounded-(--rayon-moyen) p-1 w-70`, `--ombre-flottant`, 6 px under the button, trailing-aligned | Empty registry: one disabled row « Aucune création disponible pour le moment. » `corps text-muted-foreground px-2 py-1.5`, wraps |
| Approvals badge | `h-7 rounded-full bg-accent text-accent-foreground pl-2 pr-2.5 gap-1.5`, `shield-check` 16 + count `corps-fort` | None: not rendered. « 99+ » cap |

## Content

| Element | Class / token | Notes |
|---------|---------------|-------|
| Main | `bg-background`, scrolls on its own, full bleed | |
| Placeholder block | `mx-auto flex max-w-90 flex-col items-center text-center`, centre at ~42 % of the content height | Illustration 96 px, `mt-5` h1 `titre-page text-foreground`, `mt-1` « Bientôt disponible » `titre-section text-muted-foreground`, `mt-3` body `corps text-muted-foreground` |
| Page introuvable | same block, no subtitle; `mt-6` link-button `variant="default"` (`bg-primary text-primary-foreground corps-fort h-9 px-4 rounded-md`) « Retour au tableau de bord » | Focus ring as in #36: full `--ring` |
| Scrim | `bg-translucide-voile`, whole window (dialogs) or right of the 240 px overlay | `aria-hidden` |
| Narrow overlay | `bg-sidebar` (opaque: no vibrancy over the page), `--ombre-flottant`, **full height from y 0**, same header and list. It is an expanded sidebar, so its header (traffic lights included) keeps the sidebar background and covers the left 240 px of the full-width toolbar | The toolbar toggle stays **above** the overlay at x 80 (z-order), in its pressed look, so it is the visible way to close it |
| Search palette | Dialog 560, top 120 px (15 % of 800), `bg-popover border border-border rounded-(--rayon-grand)`, `--ombre-flottant` | Field row 52 px `px-4 gap-2.5`: `search` 18 px, input `titre-carte` (placeholder `text-muted-foreground`, caret `--primary`). Hairline `bg-border`. Body `py-7 gap-1 text-center`: « La recherche arrive bientôt. » `corps text-muted-foreground`, « Échap pour fermer » `legende text-muted-foreground` |
| Help sheet | Dialog 560, `max-h-[80vh]`, centred, same surface | Header 64 px: « Raccourcis clavier » `titre-section` + ghost close `x` (« Fermer »). Body scrolls, `px-6 pb-6 gap-6`: group `h3` in `legende text-muted-foreground`, rows 32 px description `corps` + keycap as in the search trigger, one keycap per chord |

## Larger text (150 %, 200 %)

Everything sized in rem grows with the root: sidebar 360 / 480 px, rows 48 / 64, toolbar 78 / 104, controls, icons
(`size-[1rem]`) and the placeholder. Size rows, controls and icons with the `--coque-*` variables or explicit rem, never
`h-8` / `size-8` / `size-4`: `globals.css` maps the spacing steps 1, 2, 3, 4, 6 and 8 to the px `--espace-*` tokens, so
those classes stay 32 / 16 px at any text size. The traffic lights do not scale (native). At 200 % the search trigger becomes
the icon button, the chip shrinks and ellipsizes its reference, and the nav list scrolls above Réglages; at 1200 px
the window is still above the 1100 px breakpoint, so the sidebar stays expanded. **Open point for front:** the brand
text styles in `tokens.css` are in px (`--texte-*-taille: 13px`), so they will not follow a larger root size as these
frames assume. Either the text utilities move to rem or the larger-text rule relies on WebKit's minimum font size;
flag it before the shell UI task.
