# Shell UX: behaviour, states, copy, shortcuts, menu (#40)

Input to `ui` (frames) and `front`/`back` (behaviour). Sources: `ux-brief.md`, `spec.md` (decisions 3, 6, 7, 8),
`api-contract.md`, SPEC §8.1, §9.1, §9.3. Everything here is a decision unless marked *proposal for ui* (a size or
token `ui` may adjust once drawn). Vocabulary: **sidebar** = barre latérale, **toolbar** = barre d'outils.

## 1. Layout and sizes

| Part | Rule |
|------|------|
| Window | Min 960 × 640, default 1200 × 800. Overlay title bar, no visible title. |
| Sidebar expanded | 240 px wide *(proposal for ui)*. Vibrancy (`sidebar` effect) unless reduced transparency. |
| Sidebar collapsed | 56 px wide *(proposal)*, icons only, centred, same row height and order. |
| Sidebar header | Same height as the toolbar (52 px *(proposal)*): holds the traffic lights (`trafficLightPosition` x 16, y 18 to be confirmed by ui), a drag region. It holds no toggle in either state: the toggle lives in the toolbar (see below). |
| Toolbar | Opaque `bg-background`, bottom hairline (`--border`). Drag region everywhere except controls. |
| Content | Opaque `bg-background`, scrolls on its own. |

### Toggle control placement (fixes the collapsed case)

The toggle button (icon `panel-left`, 32 × 32 hit area, 28 px glyph box) lives **at the leading edge of the toolbar**,
always, in both states, so it never moves when the sidebar changes width and is reachable collapsed. The sidebar
header contains only the traffic lights (and a wordmark « Harvey » when expanded, hidden when collapsed).

**Traffic lights overhang the collapsed sidebar.** The three buttons span x 16 → 68 (16 + 3 × 12 + 2 × 8), wider than
the 56 px collapsed sidebar, so they sit partly over the toolbar's leading edge. The toolbar therefore starts its
content at a leading inset that keeps the toggle clear of them in the collapsed state: toggle at x ≥ 72 (56 px sidebar
+ 16 px inset *(proposal for ui, to be verified in the frames)*); the traffic-light zone stays a drag region, never a
control. Expanded (240 px), the inset is the normal toolbar padding.

Toolbar order, left to right: toggle · search trigger (flexible, max 480 px) · [spacer, drag] · timer slot ·
quick-create « + » · approvals badge slot. Slots keep their place when empty (see 3.2).

## 2. Window width rules

| Width | Behaviour |
|-------|-----------|
| **< 1 100 px** (breakpoint, confirmed) | Sidebar is shown **collapsed** whatever `ui.sidebar_collapsed` says. |
| ≥ 1 100 px | The setting rules (expanded by default). |

Crossing the breakpoint by resizing switches the sidebar with the width transition (instant under reduced motion).
The setting is never written by a resize.

### Toggle while narrow

- Toggle (button, `⌃⌘S`, menu) opens the sidebar **as an overlay** (240 px) above the content, which does not
  reflow. A scrim (`--foreground` at low alpha, *token by ui*) dims the content and the toolbar's right part.
- It closes on: navigating (any sidebar link), `Esc`, a click on the scrim, toggling again, resizing to ≥ 1 100 px
  (the setting then rules; the overlay is simply gone).
- Focus: opening moves focus to the current section's item; closing returns focus to the toggle button (or, after a
  navigation, to the new page heading, see 5.3).
- While open the overlay is **not** modal for VoiceOver (no focus trap), but `Esc` closes it; the scrim is
  `aria-hidden`. Tab leaves the overlay normally.
- The stored preference is untouched. At ≥ 1 100 px the toggle writes `ui.sidebar_collapsed` (Device).
- The toggle's accessible name reflects the next action (§6): « Afficher la barre latérale » when it will expand or
  open the overlay, « Masquer la barre latérale » when expanded.

### Large width (e.g. 1 600 px)

- Sidebar stays 240 px. Toolbar spans the content width, its controls pinned: search trigger left (max 480 px),
  slots right. No centring.
- Content is **full bleed** at the shell level (the shell adds no max width, no gutter beyond the page's own padding).
  Reading-width limits belong to each page (a note or form caps itself at its reading width; tables use the width).
  The placeholder page centres its block in the content area, vertically a little above the middle.

## 3. Component states

States listed once per component; every one exists in light and dark. Focus-visible is the **full** `--ring`
(2 px ring, 2 px offset, never `ring-ring/50`) and is drawn for keyboard focus only.

### 3.1 Sidebar

| Element | States |
|---------|--------|
| Sidebar | expanded · collapsed · overlay (narrow) · reduced-transparency (opaque `--surface-barre-laterale`) |
| Item (link, row 32 px *(proposal)*, 16 px lucide icon, label `text-sm`) | **rest**: icon and label `--texte-secondaire`-level foreground, transparent · **hover**: `--sidebar-accent` at reduced strength *(ui picks the token)* · **active** (current route, detail pages included): `--sidebar-accent` + `--sidebar-accent-foreground`, label medium weight, `aria-current="page"` · **focus-visible**: `--ring` · **pressed**: active-looking fill one step deeper, no movement. Active + hover keeps the active look. |
| Item, collapsed | Same states on a 40 × 32 icon pill, centred. Tooltip with the label on hover (after 400 ms) and on keyboard focus (immediately), placed to the right, `side="right"`. No tooltip while the sidebar is expanded, except on a label that truncates at a larger text size (§6), which shows its full text. |
| Separator | One hairline `--sidebar-border`, above Réglages, between the nine and the pinned item. |
| Réglages | Pinned at the bottom with 12 px bottom margin, same item component and states. It is an **action, not a route**: it never gets the active state (the settings window is separate, #42). Pressing it calls `openSettings()` (no-op until #42; the pressed state still shows briefly). Label « Réglages », icon `settings`. |
| Item order and icons | Tableau de bord `layout-dashboard` · Clients `users` · Prospects `user-plus` · Dossiers `folder-open` · Personnes `user` · Sociétés `building-2` · Temps `clock` · Facturation `receipt` · Agenda `calendar` · Réglages `settings`. *(ui may swap an icon for a Harvey glyph; same name set on both sides.)* |

Collapsed and expanded are not animated by content: icons stay in place (x fixed from the sidebar's left edge,
centred in 56 px), only the labels fade and the width changes (`--duree` 150 ms ease-out).

### 3.2 Toolbar

| Element | States |
|---------|--------|
| Toggle button | rest · hover · focus-visible · pressed. Ghost icon button, 32 × 32. |
| Search trigger | A **button** that looks like a field (`<button>`, not an input): leading `search` icon, placeholder text « Rechercher… », trailing keycap (the chord from `formatChord`, « ⌘K »). **idle**: `--input` border, muted text · **hover**: border darker · **focus-visible**: `--ring` · **pressed** (and while the palette is open): slightly deeper fill. Click, `Enter` or `Space` opens the palette. Below 1 100 px the keycap is hidden; below ~560 px of available width it shrinks to the icon button (`search` icon only, same accessible name). |
| Timer slot | A fixed 200 px *(proposal)* wide, 32 px high slot, right-aligned before « + ». **Empty**: renders nothing and takes **no width** (the « + » and badge slide right); the slot is a flex item with `min-width: 0`. **Running / paused**: #85's chip fills the 200 px slot; ui draws a stand-in: running = accent dot + reference in `JetBrains Mono` + `00:42:07` + stop icon; paused = muted dot + same with `pause`. The chip is truncated (reference ellipsis) before the time, never the reverse. |
| Quick-create « + » | Icon button `plus`, 32 × 32, with a menu. **closed**: rest/hover/focus-visible/pressed · **open**: pressed look held, menu below, trailing-aligned. Menu with entries (later issues): rows of icon + label, `⌘N` hint on the first row only if it is the page default (not now). **Empty registry (today)**: the menu opens and shows a single disabled row, a short line « Aucune création disponible pour le moment. » (no icon, muted, not focusable beyond the menu container). It does not show a fake item. |
| Approvals badge slot | **None (0 pending)**: renders nothing, no width. **3 pending** (drawn for #127): a pill button `shield-check` + count « 3 », accent-tinted (`--primaire-teinte`), `aria-label` « 3 validations en attente ». Count capped visually at « 99+ ». Click → `/validations`. |

### 3.3 Content pages

**Placeholder « Bientôt disponible »** (every section route and detail route today): a centred block, minimal line style
(§8.1), max width 360 px: line-art illustration 96 px *(ui draws, 1.5 px line `--texte-secondaire`, no fill)*, then the
section name as the page `h1` (e.g. « Clients »), then « Bientôt disponible » as a subtitle, then one plain sentence
(§ copy table). No button. Detail routes (`/clients/$id`) show the section's name too (« Clients »), not the id.
`/validations` shows « Validations Claude ».

**« Page introuvable »**: same layout and illustration style, `h1` « Page introuvable », sentence, one primary
button-link « Retour au tableau de bord » → `/`. It is a real link (`<a>`), focus-visible shown.

**Search palette placeholder** (`⌘K`, trigger click): a centred Radix dialog, 560 px wide, top-offset about 15 % of the
window height, rounded `--radius` large, over a scrim. Contents: the search field (a real `input`, autofocused,
leading `search` icon, placeholder « Rechercher… ») on top; below it a hairline and a muted centred line « La recherche
arrive bientôt. » plus a hint « Échap pour fermer ». Typing does nothing. `Esc`, scrim click or `⌘K` again close it
and **focus returns to the element that had it** (the search trigger if it was used, else the previous focus).
States to draw: closed trigger, open (empty), open (with typed text, still the placeholder line).

**Shortcut help sheet** (`⌘/`, Aide › Raccourcis clavier): a centred dialog, 560 px wide, `max-height` 80 % with
internal scroll, title « Raccourcis clavier » and close button (`x`, name « Fermer »). Body: groups as `h3` + definition
rows (description left, chord keycaps right, in Inter). `⌘/` again or `Esc` closes,
focus returns to the previous element. Groups and order in 4. Chords come from `formatChord`.

## 4. Shortcut table (final)

**Decisions:** `⌃⌘S` is **confirmed** for the sidebar (it is the Apple convention in Mail, Notes, Finder and Safari; no
conflict inside WKWebView). `⌘1…⌘9` are **confirmed** as the nine sections in sidebar order (Mail and Finder precedent,
mnemonic by position, learnable from the tooltip and the help sheet; Réglages is `⌘,`). `⌘1…⌘9` are *not* put in the
native menu (the menu contract has no navigation action kind, and a menu item per section would clutter it); they work
from the webview only and are listed in the help sheet. No new chord is added; none is changed.

| Id | Chord | French description (`labelKey`) | Scope | In editable | Behaviour |
|----|-------|---------------------------------|-------|-------------|-----------|
| `search` | `⌘K` | Rechercher | global | **yes** | Opens the palette; if open, closes it. |
| `new` | `⌘N` | Nouveau (selon la page) | global/page | no | Page's `usePageNew` handler, else opens the « + » menu (see 7). |
| `timer_toggle` | `⌘T` | Démarrer ou arrêter le chrono | global | no | No-op until #85 (the chord is still swallowed, no beep). |
| `settings` | `⌘,` | Réglages | global | **yes** | `openSettings()`. |
| `filter` | `⌘F` | Filtrer la page | page | no | Focuses and selects the page's filter field; no-op if none. |
| `shortcuts_help` | `⌘/` | Raccourcis clavier | global | no | Opens or closes the help sheet. |
| `toggle_sidebar` | `⌃⌘S` | Afficher ou masquer la barre latérale | global | no | Section 2 (overlay when narrow). |
| `go.dashboard` … `go.agenda` | `⌘1` … `⌘9` | Aller à Tableau de bord … Aller à Agenda | global | no | Navigate; focus the page heading. `⌘1` Tableau de bord, `⌘2` Clients, `⌘3` Prospects, `⌘4` Dossiers, `⌘5` Personnes, `⌘6` Sociétés, `⌘7` Temps, `⌘8` Facturation, `⌘9` Agenda. |

While a **modal** (palette, help sheet, later modals) is open: page shortcuts are suspended; `⌘K` and `⌘/` toggle their
own dialogs; `⌘,` still works; `⌘N`, `⌘T`, `⌘F`, `⌘1…⌘9`, `⌃⌘S` do nothing (swallowed, no leak to the page below).

### Help sheet groups

1. **Général**: ⌘K Rechercher · ⌘, Réglages · ⌘/ Raccourcis clavier
2. **Création et temps**: ⌘N Nouveau (selon la page) · ⌘T Démarrer ou arrêter le chrono
3. **Page**: ⌘F Filtrer la page
4. **Navigation**: ⌃⌘S Afficher ou masquer la barre latérale · ⌘1 … ⌘9 Aller à (nine rows, one per section)

(`ShortcutDef` needs a `group` key in the registry; `shortcuts.group.*` strings below.)

**Known limit (menu accelerators, back to verify).** Spec decision 6 assumes a keystroke reaches the webview before
the menu. If WKWebView lets the native menu take a custom item's accelerator first, `⌘N`, `⌘F`, `⌘T`, `⌃⌘S` and `⌘/`
arrive as `menu_action` even from an editable target, and the webview cannot tell them from a menu click. Rule if
that is what back observes: a menu-origin dispatch skips the editable check (a field keeps its text, the action just
runs), still obeys the modal rules above, and the 100 ms double-fire guard still applies. The keyboard-origin rules in
the table are unchanged.

## 5. Focus, keyboard and landmarks

### 5.1 Focus order

DOM and visual order: **skip link → sidebar → toolbar → content**. Sidebar first because it is the first thing on
screen, the standard macOS app order, and because the toggle in the toolbar is reachable right after it. The skip link
« Aller au contenu » is the first tab stop, hidden until focused (appears top-left over the sidebar header, `--ring`
outlined), moves focus to `main`'s heading. Useful here because the sidebar plus toolbar is 13+ stops before the page.

Within the sidebar: plain **Tab** through the nine links then Réglages; no roving tabindex. The nine are real
`<a>` links in a `<ul>` (so `Enter` activates, and middle/⌘-click is harmless). Arrow keys are not intercepted (VoiceOver
uses them). Collapsed: same tab stops, tooltip on focus. Toolbar: toggle, search trigger, [timer chip], « + », [badge].

### 5.2 Focus after navigation

After any navigation (sidebar link, `⌘1…⌘9`, in-page link, Retour au tableau de bord, browser-style history) focus
moves to the new page's `h1` (`tabindex="-1"`, outline not shown on programmatic focus), so VoiceOver reads the
page title and Tab continues from the content. **Not** on the very first load (the focus stays on the document). The
route title also goes to `document.title` as « {page} · Harvey ». When the narrow overlay was open, it closes first.

### 5.3 VoiceOver labels and landmarks (French, see copy table for exact strings)

- The toolbar is `role="toolbar"` named « Barre d’outils » (no extra `banner` landmark).
- `<nav aria-label="Navigation principale">` wraps the nine links; Réglages sits in the same `nav` after the separator
  (`role="separator"` hidden decoratively). Active link `aria-current="page"`.
- `<main aria-label="Contenu">` is the content landmark (or labelled by the `h1`: front's call; the label « Contenu »
  is the fallback).
- Icons are `aria-hidden`; every icon-only button has a name. The tooltips are extra, never the only name.
- The palette is `role="dialog"` named « Recherche »; the help sheet named « Raccourcis clavier ». Radix handles
  `aria-modal`, trap and focus return.
- Collapsed items keep their visible-less label as `aria-label` (the label is also the link text; in the collapsed
  state the label is kept in the DOM as `sr-only`, never `display:none`).
- Live regions: none in the shell.

## 6. Variants

| Variant | Rule |
|---------|------|
| Light / dark | Everything above, with both token values; the OS appearance decides, `[data-theme]` forces. Vibrancy: dark sidebar must still keep label contrast ≥ 4.5 : 1 over the worst-case desktop (check against the opaque fallback value). |
| Reduced motion (`prefers-reduced-motion`) | `--duree` 150 ms → 0: sidebar width, overlay slide, label fade, menu and dialog entrances are instant. Tooltip delay unchanged. No other effect is lost: state changes still show. |
| Larger text | Root font size up to 200 % (type scale in rem). **Sidebar**: width grows with the root size (width in rem: 15 rem expanded, 3.5 rem collapsed), so labels stay whole; a label that still exceeds the width truncates with an ellipsis (`truncate`, single line) and shows its full text in the same tooltip (so the expanded sidebar has a tooltip only on a truncated label), icons never shrink or overlap. Row height grows (min 2 rem, `min-height`, not fixed). **Toolbar**: height grows with text; the search trigger shrinks first (it is flexible), then its keycap disappears, then it collapses to the icon; the timer chip's reference ellipsizes before its time. **Content**: the placeholder wraps; nothing is cut. The breakpoint stays in px of the window (not rem), so at big text the narrow rule still holds at 1 100 px. |
| Reduced transparency (`prefers-reduced-transparency`) | *(Verify WKWebView supports this media query; if it does not, front reads the OS setting through Rust and sets a root attribute that drives the same rule.)* The sidebar paints the opaque `--surface-barre-laterale` (ui adds a translucent token for the normal case); no other element changes. The overlay's scrim stays. |
| Increased contrast | Not specified (out of scope); borders already use `--border`. |
| Inactive window | Vibrancy follows `state: followsWindowActiveState`; the active item keeps its fill but its foreground goes to the muted level, as in Finder. |

## 7. ⌘N and the « + » menu

- Page handler registered (`usePageNew`): runs it. Nothing else opens.
- No handler (every page today): **opens the « + » menu**, focus on its first item, the toolbar's « + » shown pressed.
  Choosing an entry runs it; `Esc` closes and returns focus to where it was.
- **Empty menu (today)**: `⌘N` still opens it, showing the single disabled row « Aucune création disponible pour le
  moment. ». It is deliberately visible: the chord must give feedback rather than do nothing. Focus stays on the menu
  container; `Esc` closes.
- In an editable target `⌘N` is ignored (see spec 7); the native menu's « Nouveau… » click always runs it.
- If a modal is open, `⌘N` does nothing.

## 8. Native menu (final)

Structure and labels from `api-contract.md` are **confirmed unchanged**, with these decisions: no « Aller à » menu
(see 4); « Présentation » keeps the static label « Afficher ou masquer la barre latérale » (a state-dependent label
would need the webview to push state to Rust: not worth it); `…` U+2026 only where the item opens a dialog or
needs the page (Nouveau…, Rechercher dans Harvey…, Réglages…, Filtrer…).

| Menu | Items (label · accelerator · action) |
|------|--------------------------------------|
| **Harvey** | À propos de Harvey · — · Réglages… `⌘,` `settings` · — · Services · — · Masquer Harvey `⌘H` · Masquer les autres `⌥⌘H` · Tout afficher · — · Quitter Harvey `⌘Q` |
| **Fichier** | Nouveau… `⌘N` `new` · Rechercher dans Harvey… `⌘K` `search` · — · Démarrer ou arrêter le chrono `⌘T` `timer_toggle` · — · Fermer la fenêtre `⌘W` |
| **Édition** | Annuler `⌘Z` · Rétablir `⇧⌘Z` · — · Couper `⌘X` · Copier `⌘C` · Coller `⌘V` · Tout sélectionner `⌘A` · — · Filtrer… `⌘F` `filter` |
| **Présentation** | Afficher ou masquer la barre latérale `⌃⌘S` `toggle_sidebar` · — · Plein écran |
| **Fenêtre** | Réduire `⌘M` · Zoom · — · Tout ramener au premier plan |
| **Aide** | Raccourcis clavier `⌘/` `shortcuts_help` |

Menu strings are Rust-side French literals (not in the UI catalog); the Rust unit test pins them. Menu items with no
effect today (`timer_toggle`, `filter` with no field, `settings`) stay **enabled** (no dynamic enabling), the app just
ignores them, consistent with the keyboard.

## 9. Copy table (catalog-ready, `ui/src/i18n/fr.json`)

Vouvoiement, plain, no exclamation marks, French typographic spacing: a non-breaking space (U+00A0) before `:`, `?`, `!`
and inside « » (the table shows plain spaces; front writes U+00A0 where marked ⎵). `…` is U+2026. Keys are flat and sorted
in the file.

### Navigation and window

| Key | French |
|-----|--------|
| `nav.dashboard` | Tableau de bord |
| `nav.clients` | Clients |
| `nav.prospects` | Prospects |
| `nav.dossiers` | Dossiers |
| `nav.personnes` | Personnes |
| `nav.societes` | Sociétés |
| `nav.temps` | Temps |
| `nav.facturation` | Facturation |
| `nav.agenda` | Agenda |
| `nav.settings` | Réglages |
| `nav.validations` | Validations Claude |
| `nav.brand` | Harvey |
| `nav.sidebar.expand` | Afficher la barre latérale |
| `nav.sidebar.collapse` | Masquer la barre latérale |

### Toolbar

| Key | French |
|-----|--------|
| `toolbar.search.placeholder` | Rechercher… |
| `toolbar.timer.running` | Chrono en cours : {label}, {time} |
| `toolbar.timer.paused` | Chrono en pause : {label}, {time} |
| `toolbar.approvals.pending.one` | {count} validation en attente |
| `toolbar.approvals.pending.other` | {count} validations en attente |
| `toolbar.approvals.overflow` | 99+ |
| `quick_create.label` | Nouveau |
| `quick_create.empty` | Aucune création disponible pour le moment. |

### Pages

| Key | French |
|-----|--------|
| `page.placeholder.title` | Bientôt disponible |
| `page.placeholder.body` | Cette section n’est pas encore prête. Elle arrivera dans une prochaine version de Harvey. |
| `page.not_found.title` | Page introuvable |
| `page.not_found.body` | Cette page n’existe pas ou a été déplacée. |
| `page.not_found.back` | Retour au tableau de bord |
| `page.title_suffix` | {page} · Harvey |

### Search palette

| Key | French |
|-----|--------|
| `search.dialog_title` | Recherche |
| `search.placeholder` | Rechercher… |
| `search.coming_soon` | La recherche arrive bientôt. |
| `search.close_hint` | Échap pour fermer |

### Shortcut help sheet

| Key | French |
|-----|--------|
| `shortcuts.title` | Raccourcis clavier |
| `shortcuts.close` | Fermer |
| `shortcuts.group.general` | Général |
| `shortcuts.group.create_time` | Création et temps |
| `shortcuts.group.page` | Page |
| `shortcuts.group.navigation` | Navigation |
| `shortcuts.search` | Rechercher |
| `shortcuts.new` | Nouveau (selon la page) |
| `shortcuts.timer_toggle` | Démarrer ou arrêter le chrono |
| `shortcuts.settings` | Réglages |
| `shortcuts.filter` | Filtrer la page |
| `shortcuts.shortcuts_help` | Raccourcis clavier |
| `shortcuts.toggle_sidebar` | Afficher ou masquer la barre latérale |
| `shortcuts.go` | Aller à {section} |

(`shortcuts.go` renders « Aller à Tableau de bord », « Aller à Clients », … from the `nav.*` strings, nine rows.)

### Accessibility labels

| Key | French |
|-----|--------|
| `a11y.skip_to_content` | Aller au contenu |
| `a11y.nav_main` | Navigation principale |
| `a11y.main` | Contenu |
| `a11y.toolbar` | Barre d’outils |
| `a11y.search_trigger` | Rechercher ({chord}) |
| `a11y.quick_create` | Nouveau ({chord}) |
| `a11y.sidebar_toggle` | (uses `nav.sidebar.expand` / `nav.sidebar.collapse`) |
| `a11y.settings` | Réglages ({chord}) |
| `a11y.close` | Fermer |
| `a11y.scrim` | (decorative, `aria-hidden`, no string) |

`{chord}` is filled from the shortcut registry with `formatChord` (« ⌘K », « ⌘N », « ⌘, »), so a chord is never typed in
a catalog string and cannot drift from `SHORTCUTS`.

Tooltips in the collapsed sidebar are the `nav.*` label, followed by the chord hint for the nine (« Clients  ⌘2 ») and
for Réglages (« Réglages  ⌘, »); the chord is appended by `formatChord`, not part of the catalog string.

### Existing groups that move into the catalog by this task's feature

`startup.*` and `error.*` keep their current wording (task 4, not redesigned here). The vendored shadcn `sr-only`
« Close » becomes `a11y.close` → « Fermer ».

## 10. What `ui` draws (summary)

Frames, each in light + dark: (1) main window expanded at 1 200 × 800 with Tableau de bord active; (2) collapsed, with
a tooltip; (3) narrow 960 px: collapsed, and with the overlay open and its scrim; (4) 1 600 px; (5) every sidebar item
state strip (rest, hover, active, focus-visible, pressed, Réglages); (6) toolbar strips: search idle/focused, timer
empty/running/paused, « + » closed/open (empty-registry row), badge none/3; (7) placeholder page, « Page introuvable »;
(8) palette; (9) help sheet; (10) variants: reduced transparency, larger text (sidebar and toolbar at 150 % and 200 %).
Tokens: any translucent sidebar value, scrim, and sizes marked *proposal* go to `brand/tokens.json`.
