# UX brief: app shell (#40)

The main window is where the lawyer spends the day. It must feel like a polished native Mac app (Mail, Notes,
Finder), sober and warm (§8.1), keyboard first (§9.3), fully French with *vouvoiement* and short plain labels
(NFR-05), and accessible (NFR-07). This feature draws the frame; the sections inside are later issues.

## What to design

### Main window

- Overlay title bar: the macOS traffic lights sit in the sidebar header; no visible window title.
- **Sidebar** (vibrancy, the macOS « sidebar » material) with, in this order and with these exact labels:
  Tableau de bord, Clients, Prospects, Dossiers, Personnes, Sociétés, Temps, Facturation, Agenda; a separator; « ⚙ Réglages »
  pinned at the bottom. One lucide icon per entry. States: rest, hover, active (current route, detail pages
  included), focus-visible (`--ring`), pressed.
- **Collapsed sidebar**: icons only, labels in a tooltip, same order; the toggle control and `⌃⌘S`.
- **Toolbar** above the content: `⌘K Rechercher…` field (idle, focused: it is a trigger that opens the palette,
  not a real text field), the running-timer chip slot (empty, running, paused; the chip itself is #85, draw it so
  the slot's size and place are fixed), the « + » quick-create menu (closed, open; with no entry yet, decide what it
  shows), the Claude approvals badge (none: hidden; 3 pending). Toolbar and sidebar header are drag regions.
- **Content** area: opaque background.

### Pages

- Placeholder « Bientôt disponible » empty state (minimal line style, §8.1), used by every section for now. It names
  the section (« Clients », …) and says it is coming in plain French.
- « Page introuvable » with a link back to Tableau de bord.
- Search palette placeholder (opened by `⌘K` or the toolbar field): a dialog with the search field and a line saying
  search is coming (#82 builds the real one). Escape closes it, focus returns to where it was.

### Keyboard-shortcut help sheet

Opened by `⌘/` or Aide › Raccourcis clavier. Lists every shortcut by group, with the chord in macOS glyphs:
`⌘K` Rechercher, `⌘N` Nouveau (selon la page), `⌘T` Démarrer ou arrêter le chrono, `⌘,` Réglages, `⌘F` Filtrer la
page, `⌘/` Raccourcis clavier, `⌃⌘S` Barre latérale, `⌘1`…`⌘9` the nine sections. Confirm or change the last two
(see spec decision 8), and the native menu in `api-contract.md` (labels, placement).

### Window sizes

- Minimum width (960 px): the sidebar is auto-collapsed. Fix the breakpoint (proposal: < 1 100 px) and what toggling
  does while narrow (proposal: it expands over the content as an overlay, and closes on navigation or Escape;
  the stored preference is untouched).
- Large width (e.g. 1 600 px): how the toolbar and content use the space (content max width or full bleed).

### Variants

- Light and dark for everything above (the OS appearance; `[data-theme]` forces one).
- Reduced motion: collapse/expand and menu animations become instant (`--duree` 150 ms → 0).
- Larger text size: the sidebar at a larger root font size (type scale in rem); labels must not clip or overlap
  the icons; say what truncates.
- Reduced transparency: the sidebar is opaque `--surface-barre-laterale`.

## Behaviour to specify (`design/shell-ux.md`)

- Focus order: sidebar → toolbar → content (or toolbar first: decide and say why), skip link to the content if
  useful, arrow keys inside the sidebar list or plain Tab, what has focus after a navigation (the page heading).
- VoiceOver labels in French for every control (toggle, search trigger, « + », badge, Réglages) and the landmarks
  (`nav` « Navigation principale », `main`).
- What `⌘N` does on a page with no « new » action (spec: opens the « + » menu) and with an empty « + » menu.
- Every French string the shell shows, final copy, so `front` can put it in the catalog as is.

## Constraints

- Only `Harvey · Couleurs` / `Harvey · Dimensions` variables and Brand guide components; a new value is a new
  token in `brand/tokens.json` (ui adds it), never a literal.
- WCAG AA in light and dark; focus ring at full `--ring` (the #36 note on `ring-ring/50` applies).
- Fonts: Inter for UI, Newsreader for reading, JetBrains Mono for references and amounts.

## Deliverables

- `ux`: `design/shell-ux.md` (behaviour, states, copy table, shortcut table, menu, size rules), then hand off to `ui`.
- `ui`: figcraft frames for every item above, exported as PNG (@2x) under `design/`, the source `.figcraft` file
  in `design/`, and `design/README.md` mapping each element to a token or class (as `change-detection-…/design/README.md`
  does). New tokens go to `brand/tokens.json`, regenerated with `brand/build-tokens.ts`. After implementation, `ui`
  reviews `front`'s shell against the frames.
