# UX brief: Tableau de bord (#45)

The Tableau de bord is the first thing the lawyer sees each morning and the page they come back to between tasks. It
answers "what needs me today?" at a glance: calm, sober and warm (§8.1), dense enough to be useful on a 13" laptop,
keyboard first (§9.3), fully French with *vouvoiement* (NFR-05), accessible (NFR-07). This issue builds the page, the
grid and the generic card; the real cards arrive with later issues, so the design is mostly a **system** they follow.

Read first: `spec.md` (decisions 6–8), `api-contract.md`, and the #40 shell design in
`.orchestrator/features/app-shell-sidebar-router-toolbar-theme-f/design/shell-ux.md` (page title, focus ring, empty
state style, copy tone). The settings design (`…/settings-window-sections-skeleton-own-ca/design/settings-ux.md`) has
the skeleton style already used in the app: reuse it.

## What to design

### The page

- Page header: the `h1` « Tableau de bord » and, optionally, today's date in French (« Vendredi 18 décembre 2026 »).
  Decide whether the date is worth it and where. No greeting by name (there is no user name in M1).
- The grid inside the shell's content area: columns per content width (container widths, not window widths: the
  sidebar may be expanded or collapsed), gap, outer padding, max width on very wide windows (or not). Give the
  breakpoints in px of content width.
- Card sizes: `compact` (one column) and `wide` (two columns when the grid has two or more; full width in one column).
  Decide whether cards in a row stretch to the same height or keep their own (masonry-like is out: CSS grid only).
- Order: the FR-120 order below, welcome first. Say what happens when a card is absent (`None`): the next ones simply
  move up; no hole.

### The target layout (all FR-120 cards)

Lay out the full set, with plausible French content, so later issues follow it. Name the size of each and give its
empty-state copy:

| Order | Card (title) | Owner | Notes |
|---|---|---|---|
| 1 | Agenda (aujourd'hui et 7 jours) | #107 | grouped by day « Aujourd'hui », « Demain », weekday + date |
| 2 | Rappels (dus / en retard) | #107 | overdue highlighted, checkbox to mark done |
| 3 | Chronomètre | #123 | matter reference in mono, elapsed, stop / resume |
| 4 | Temps aujourd'hui / cette semaine | #123 | durations `1 h 05` |
| 5 | Temps non facturé | #123 | amount `1 234,56 €` |
| 6 | Factures impayées / en retard | #123 | count, outstanding TTC, most overdue lines |
| 7 | Prospects actifs par statut | #59 | counts per status, list colours |
| 8 | Dossiers récents | #74 | references + titles, « Démarrer » later (#85) |
| 9 | Sauvegarde | #66 | status, last backup, « chiffré » |
| 10 | Validations Claude en attente | #127 | count + latest three summaries |
| 11 | Synchronisation de l'agenda | #107 | warnings only; hidden when all is fine |

Only sketch each card's body enough to fix size and density; their owners design the details. Do decide which cards
use the **warning accent** by default (e.g. sync warnings, overdue invoices) and what the accent is (border, icon,
tint — tokens only; never colour alone, NFR-07).

### The generic card (the chrome every card uses)

- Anatomy: title (`h2`, which text style), optional « Voir tout » link (where, what it looks like, its focus state),
  body, optional footer actions. Title icon or not — decide once for all cards.
- States, each in compact and wide:
  - **loading**: skeleton (shape that roughly matches a typical body);
  - **empty**: one short line in the card's own words (e.g. « Rien de prévu cette semaine »), muted;
  - **error**: « Impossible de charger » + « Réessayer » (button or link), what VoiceOver says;
  - **with content**;
  - **warning accent**.
- Hover / focus: are cards themselves clickable? My proposal: no, only their links and buttons are (a whole-card link
  hides several targets). Confirm or argue.

### Page-level states

- First load: every registered card shows its skeleton (in M1, just the welcome card).
- `dashboard_get` failed and there is no data yet: one page-level error block (« Impossible de charger le tableau de
  bord » + « Réessayer »), in the style of the #40 empty states.
- Refetch with data on screen: nothing visible (no spinner). Confirm.

### M1 state: welcome

- The **welcome card** on a fresh database (no client or prospect yet): wide, first. Write its copy: a short welcome,
  one or two sentences on what Harvey does next, and actions that exist in M1 — links to Clients / Prospects (their
  routes exist; the quick-create entries arrive with #59) and to Réglages (opens the settings window). It disappears
  once a first client or prospect exists. Decide whether it needs an illustration (if so, `ui` makes it and exports
  it under `brand/`).
- Show it alone (today's real M1 screen), then with the two other M1 cards that land later in M1: « Prospects actifs
  par statut » (#59) and « Sauvegarde » (#66).

### Windows

- Narrow (single column, e.g. the shell's minimum width with the sidebar collapsed) and wide (e.g. 1600 px), light
  and dark. Larger text (150 %): the grid drops to fewer columns rather than squeezing.

### Keyboard and VoiceOver

- Tab order follows the visual order, card by card. Each card is a `section` labelled by its title (landmark list in
  VoiceOver's rotor: decide `region` or not — too many landmarks is noise).
- Focus after navigating to `/`: the `h1`, as on other pages (#40).
- Live updates (refetch after `entity_changed`) never move focus and are not announced, except an error appearing
  in a card the user is focused in (decide).
- Reduced motion: skeleton shimmer off.

## Deliverable

`design/dashboard-ux.md`: layout and breakpoints, the card anatomy and states, the target layout with each card's size
and empty copy, the welcome card copy and actions, keyboard and VoiceOver behaviour, and the list of frames for `ui`
(names, sizes, light + dark). Hand off to `ui` when done.
