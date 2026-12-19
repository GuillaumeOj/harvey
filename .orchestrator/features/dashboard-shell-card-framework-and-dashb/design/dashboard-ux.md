# Dashboard UX: hierarchy, regions, card chrome, states, welcome (#45, round 2)

Input to `ui` (frames) and `front` (behaviour); section 11 is the input to `lead` for spec decisions 6–7 and
`api-contract.md`. Sources: `ux-brief.md`, `spec.md` (decisions 6–8 and « Design round 2 »), `api-contract.md`, the
#40 shell design (focus ring, page title, copy tone), the settings design (skeleton, read-error wording) and the round 1
frames the user rejected. Tokens are `brand/tokens.json` names. Everything is a decision unless marked *proposal for
ui* (a size `ui` may adjust once drawn).

**Round 2 in one paragraph.** Round 1 was a uniform grid of twelve look-alike cards: every piece of information got
the same frame, the same weight and a heading, so nothing stood out and the eye had no fixed place to go. Round 2
orders the page by importance in fixed **regions**, each with its own visual weight: (a) the month's figures as a
band of **KPI tiles**, (b) what to act on today (a slim **time strip**, then Agenda and Rappels side by side), (c) the
lists (Factures impayées, Prospects as a donut, Dossiers récents), (d) system status as small **chips** under the page
title. Big numbers, small labels, few words. The welcome becomes a one-line **banner**.

## 0. Decisions at a glance

| Question | Decision |
|----------|----------|
| Page structure | Five **regions** in a fixed order: `status` (chips, under the title) → `banner` (welcome) → `kpis` (Mois en cours) → `time` (strip) → `cards` (Agenda, Rappels, Factures, Prospects, Dossiers). A section belongs to exactly one region (section 11) |
| Layouts | Three, by the width of the dashboard's own box (container query, rem): **narrow** < 30 rem, **regular** 30–67.99 rem, **wide** ≥ 68 rem |
| 960 px window, 100 % text | **Regular** (box 856 px: below a 1 100 px window the sidebar is always collapsed, and expanding it opens an overlay that does not reflow the content): Agenda \| Rappels on one row, the three time cells on one row, KPI tiles 3 per row |
| Stacking | Only **narrow** stacks (for example a 1 100 px window at 150 % text with the sidebar expanded: 692 px = 28.8 rem, or 200 % text) |
| Max width | **1 320 px**, centred (unchanged) |
| Date under the title | Kept: « Vendredi 18 décembre 2026 » from the payload's `today`, muted, same row as the `h1` |
| Packing in `cards` | Static spans per layout, `grid-auto-flow: row`, **no `dense`**; DOM order = visual order = tab order |
| Whole card / tile / chip clickable | **No.** Only the links and buttons inside |
| Money in tiles | **Whole euros** (« 7 450 € »); lists keep cents |
| Month-over-month comparison | **None in v1** (a partial month against a full one misleads; see 3.4) |
| Prospects | **Donut** + legend with status, count and share (section 6) |
| Refetch with data | Invisible, silent (unchanged) |

## 1. The page

### 1.1 Order and visual weight

```
Tableau de bord                                              Vendredi 18 décembre 2026     ← header (h1 + date)
(✓ Sauvegarde · 08:12) (⚠ Agenda · 2 non synchronisés) (Validations Claude · 3)            ← status chips (d)
┌ Bienvenue dans Harvey. Ajoutez un premier client…   [Voir les clients] [Voir les prospects] [Réglages] ┐ ← banner (fresh base only)
Mois en cours  décembre 2026                                                  Facturation ›  ← kpis (a)
┌Facturé──┐┌Encaissé─┐┌En retard┐┌Heures───┐┌Taux─────┐┌Nouveaux─┐
│ 7 450 € ││ 6 120 € ││⚠ 3 200 €││ 96 h    ││ 78 €/h  ││ 4       │
│▓▓▓▓░░ 62%││Reste dû…││3 factures││dont 78 h ││96 h trav.││2 clients │
└─────────┘└─────────┘└─────────┘└─────────┘└─────────┘└─────────┘
┌ Chronomètre 00:42:07 2024-017 [■ Arrêter] │ Temps travaillé 1 h 05 · sem. 12 h 40 │ Non facturé 1 235 € · 14 h 20 ┐ ← time (b)
┌ Agenda ──────────────────────────────┐┌ Rappels ─────────────┐                      ← cards (b)
┌ Factures impayées ┐┌ Prospects actifs ┐┌ Dossiers récents ┐                          ← cards (c)
```

The weight goes down the page: after the `h1`, KPI figures are the largest type on the page (24 / 32, a new brand text
style `chiffre` that `ui` adds, see 3.2), time figures next (`titre-section` 20 / 26), card bodies are `corps`. Chips
are the smallest element and carry no heading weight. **Why the chips sit at the top although they rank last:** their *weight* says they are minor (one 24 px line, no frame when fine), and their
*position* guarantees that a failed backup or a sync error is seen without scrolling, always in the same place, like a
status bar. Chips in the page footer would be below the fold in every window.

### 1.2 Header

- `h1` « Tableau de bord », `titre-page` (28 / 34, 600), focus target after navigating to `/` (#40 §5.2):
  `tabindex="-1"`, no outline on programmatic focus. `document.title` « Tableau de bord · Harvey ».
- Date: `<time datetime="2026-12-18">`, same row, right-aligned, baseline-aligned, `corps` `--texte-secondaire`.
  « Vendredi 18 décembre 2026 » via `Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long",
  year: "numeric", timeZone: "UTC" })` on `new Date(today + "T00:00:00Z")` (`today` is a calendar date; formatting it in
  the system zone shows the previous day west of UTC), then the first letter upper-cased: `Intl` gives « vendredi 18
  décembre 2026 » (same for the Agenda day headings, 5.3). Absent while there is no data (never the system date). Wraps
  under the `h1` (4 px gap, left) when the row cannot hold both. Not a live region.
- **Status chips row** directly under it (section 7), 12 px below the header row. Absent when no status section is
  present (no empty row).

### 1.3 Spacing

| Part | Value |
|------|-------|
| Page padding | **24 px** all sides (the dashboard box is the content area minus this padding) |
| Header row → chips row | 12 px |
| Between regions | **24 px** (`space.6`): one step more than the gap inside a region, so regions read as groups |
| Gap inside a region (tiles, cards, both ways) | **12 px** |
| Card padding | 16 px; header → body 12; body → footer 12 |
| KPI tile padding | 12 px × 16 px (vertical × horizontal) |
| Time strip cell padding | 12 px × 16 px |
| Max width | 1 320 px, centred; header and chips align to the same box |

In code every size is rem (24 px = 1.5 rem) so it follows larger text.

### 1.4 Layouts and breakpoints

The container is the **dashboard box**: the element inside the page padding, with `container-type: inline-size`
(the sidebar collapses, so the window width is the wrong measure). Breakpoints in rem so larger text drops a layout
before anything squeezes.

| Layout | Box width | 100 % text | `kpis` tiles per row | `time` | `cards` columns |
|--------|-----------|------------|----------------------|--------|-----------------|
| **narrow** | < 30 rem | < 480 px | 2 (1 below 20 rem) | 3 stacked rows | 1 |
| **regular** | 30 – 67.99 rem | 480 – 1 087 px | 3 | one row of 3 cells | 2 |
| **wide** | ≥ 68 rem | ≥ 1 088 px | 6 | one row of 3 cells | 3 |

Where it lands. Shell (#40): min window 960; sidebar 240 expanded / 56 collapsed, both in rem (they grow with the
text); below a 1 100 px window the shell shows the sidebar collapsed whatever the setting, and the toggle opens it as
an overlay that does not reflow the content (shell-ux §2). So under 1 100 px the box is always the collapsed one (the
lead's « about 690 px » for 960 expanded never happens); the smallest expanded box is a 1 100 px window.

| Window | Box at 100 % text | 125 % (1 rem = 20 px) | 150 % (1 rem = 24 px) |
|--------|-------------------|-----------------------|-----------------------|
| 960, sidebar collapsed | 856 px = 53.5 rem → **regular** | 820 px = 41 rem → regular | 828 px = 34.5 rem → regular |
| 1 100, sidebar expanded (worst case) | 812 px = 50.8 rem → **regular** | 752 px = 37.6 rem → regular | 692 px = 28.8 rem → **narrow** (stacks) |
| 1 200 (default), expanded | 912 px = 57 rem → regular | 852 px → regular | 792 px = 33 rem → regular |
| 1 400, expanded | 1 112 px = 69.5 rem → **wide** | 1 052 px = 52.6 rem → regular | regular |
| 1 600, expanded | 1 312 px = 82 rem → wide | 1 252 px = 62.6 rem → regular | 1 192 px = 49.7 rem → regular |

So at 100 %, 125 % and 150 % text every 960 px window keeps Agenda | Rappels and the three time cells on one row;
only a box under 30 rem stacks: 150 % text in a 1 100 – 1 127 px window with the sidebar expanded, or 200 % text.
This **replaces** the round 1 breakpoints (704 / 1 088 px measured with the padding) and the spec's « container under
44 rem » (section 11).

## 2. Target layout, every section

### 2.1 `cards` spans

| Order | Card | wide (3 cols) | regular (2 cols) | narrow |
|-------|------|---------------|------------------|--------|
| 10 | Agenda | **2** | 1 | 1 |
| 20 | Rappels | 1 | 1 | 1 |
| 30 | Factures impayées | 1 | 1 | 1 |
| 40 | Prospects actifs par statut | 1 | 1 | 1 |
| 50 | Dossiers récents | 1 | **2** | 1 |

```
wide      Agenda ............ | Rappels          regular   Agenda      | Rappels
          Factures | Prospects | Dossiers                  Factures    | Prospects
                                                           Dossiers récents ........
```

The full set packs with **no hole** in both layouts. With sections missing (M1, or a `None` card), the next card moves
up into the free cell; a card that does not fit the rest of a row starts the next row and leaves a trailing hole
(accepted, never `dense`). In M1 the only card is Prospects: one cell, the rest of the row empty (section 10).

Rows are **equal height** (grid `stretch`); bodies keep their top alignment, a footer is pinned to the bottom. No card
scrolls inside. Item caps (owners keep them): Agenda 6 events, Rappels 5, Factures 5, Dossiers 5. « Voir tout »
carries the rest. A card in its empty state keeps a 56 px body so it does not collapse.

### 2.2 Every section and where it goes

| Order | Section | Region | Element | Owner |
|-------|---------|--------|---------|-------|
| 0 | `welcome` | `banner` | Bienvenue banner (section 8) | #45 |
| 10 | `month_kpis` | `kpis` | Mois en cours: 6 tiles (section 3) | billing issue (new, reserved here) |
| 20 | `running_timer` | `time` | Chronomètre cell | #123 (#85 chip) |
| 30 | `time_totals` | `time` | Temps travaillé cell | #123 |
| 40 | `unbilled_time` | `time` | Non facturé cell | #123 |
| 50 | `agenda` | `cards` | Agenda, span 2/1 | #107 |
| 60 | `reminders` | `cards` | Rappels | #107 |
| 70 | `unpaid_invoices` | `cards` | Factures impayées | #123 |
| 80 | `prospects_by_status` | `cards` | Prospects actifs par statut (donut) | #59 |
| 90 | `recent_matters` | `cards` | Dossiers récents, span 1/2 | #74 |
| 100 | `backup` | `status` | Sauvegarde chip | #66 |
| 110 | `calendar_sync` | `status` | Synchronisation de l’agenda chip | #107 |
| 120 | `mcp_approvals` | `status` | Validations Claude chip | #127 |

Region order is fixed by the framework (`status`, `banner`, `kpis`, `time`, `cards`); `order` sorts sections inside
their region (ties by `id`). The orders above are also globally increasing in reading order, except `status`, which
renders first.

## 3. `kpis`: Mois en cours (section `month_kpis`)

### 3.1 Band anatomy

- Region heading row: `h2` « Mois en cours » (`titre-carte` 15 / 20, 600) + the month « décembre 2026 » in `corps`
  `--texte-secondaire` (same line, 8 px gap, derived from `today`); right end: link « Facturation » + `chevron-right`
  → `/facturation` (same style as « Voir tout »; accessible name « Voir la facturation »). 8 px below: the tiles.
- The band has **no card frame of its own**: the tiles are the frames. It is `role="group"` labelled by the `h2`.
- Tiles: `ul` of `li`, laid out 6 / 3 / 2 / 1 per row (section 1.4), equal widths, equal height per row.

### 3.2 Tile anatomy

```
┌─────────────────────────────┐  --surface, 1 px --bordure, radius `moyen`, padding 12 × 16
│ Facturé                      │  label: `corps` 13 / 18, --texte-secondaire (1 line, wraps at large text)
│ 7 450 €                      │  figure: `chiffre` 24 / 32, 600, tabular, --texte-principal
│ ▓▓▓▓▓▓▓▓░░░░  62 % de 12 000 €│  context: progress bar (4 px) or one `corps` 13 / 18 line, --texte-secondaire
└─────────────────────────────┘  ≈ 96 px high at 100 %
```

- Type: the brand text styles only (`globals.css` resets `text-*` sizes). No 24 / 32 style exists yet: `ui` adds
  `chiffre` (Inter 24 / 32, 600) to the `Harvey.figcraft` text styles and `brand/tokens.json`. `legende` is not used
  on the dashboard (11 / 14, uppercase).
- DOM order = label, figure, context, so VoiceOver reads « Facturé, 7 450 €, 62 % de l’objectif de 12 000 € ».
- No icon except the warning accent's. No link per tile (the band's « Facturation » link and the objective link are
  enough). No tooltip needed: the context line says it in words.
- **Progress bar** (tile 1 only): track 4 px, radius 2, `--separateur`; fill `--primaire`; at ≥ 100 % the bar is full
  and the context reads « Objectif atteint · 108 % » with `check` 12 px `--statut-succes` before it. `role="meter"`
  is **not** used (VoiceOver reads it poorly in WKWebView): the bar is `aria-hidden`, the context text carries the value.
- **Warning accent** (tile 3 when > 0): 1 px `--statut-attention` border, `--statut-attention-fond` fill,
  `triangle-alert` 14 px `--statut-attention` before the **label** (`role="img"`, « Attention »). The figure stays
  `--texte-principal`.

### 3.3 The six tiles: definitions and data

All amounts are in euros. « Ce mois » is the calendar month of `today` in the system time zone (NFR-05). Drafts never
count.

| # | Label | Figure | Context line | Definition | Data needed |
|---|-------|--------|--------------|------------|-------------|
| 1 | **Facturé** | billed HT this month | progress against the **monthly billing target**: bar + « 62 % de 12 000 € »; no target → link « Définir un objectif » (3.5) | Σ HT of invoices issued (date of issue) this month − Σ HT of credit notes issued this month | invoices (issue date, total HT, status), credit notes, setting `objectif_facturation_mensuel_ht` (**new**) |
| 2 | **Encaissé** | collected TTC this month | « Reste dû 8 450 € » | Σ payments dated this month. Reste dû: Σ TTC still unpaid on all issued invoices, any month | payments (date, amount), invoice balances |
| 3 | **En retard** | overdue TTC | « 3 factures · la plus ancienne 32 j » ; 0 → « Aucune facture en retard », no accent | Σ TTC unpaid on issued invoices whose due date < `today` | invoice balances, due dates |
| 4 | **Heures** | hours worked this month | « dont 78 h facturables » | Σ durations of time entries dated this month; facturables: those flagged billable | time entries (date, duration, billable) |
| 5 | **Taux horaire effectif** | « 78 €/h » | « sur 96 h travaillées » ; 0 h → figure « — », context « Aucune heure ce mois » | tile 1 ÷ tile 4 (all hours, billable or not): what an hour of work brought this month. An approximation (this month's invoices may bill last month's work); the owner's help text says so | tiles 1 and 4 |
| 6 | **Nouveaux dossiers** | count | « dont 2 nouveaux clients » | matters opened this month; clients created this month | matters (opened date), clients (created date) |

Unbilled work in progress (value of unbilled time) is **not** a tile: it lives in the time strip (« Non facturé »,
section 4), so the page shows it once. The Factures impayées card drops its round 1 headline figure for the same
reason (the tiles carry the totals; the card is the list).

Formatting: whole euros with a narrow no-break space thousands separator, « 7 450 € », « 78 €/h »; hours « 96 h »
(minutes dropped above 10 h, « 7 h 30 » below); percentages whole « 62 % » (U+202F before %).

### 3.4 Why no comparison with last month

On the 5th, « +12 % vs novembre » compares five days with thirty, and « same day last month » needs the owner to
compute a second period for every tile. The progress bar (tile 1) and the breakdowns (tiles 2–6) answer « où en
suis-je ? » without that trap. A later issue can add « au même jour du mois dernier » as the context line of tiles 2
and 4; the tile anatomy already has room.

### 3.5 Objective not set (empty state of tile 1)

The billed figure still shows. Instead of the bar: a link « Définir un objectif » + `chevron-right` 12, `corps-fort`
13, `--primaire`, which opens the settings window on its « Temps & facturation » section (`SettingsSection`
`time_billing`; the pane is the billing issue's). `openSettings()` takes no section today: the billing issue adds a
section argument. The setting is a monthly HT amount, optional, ≥ 0; 0 or empty = no target.

### 3.6 States of the band

| State | What shows |
|-------|------------|
| Loading (first load) | Heading row without the month, then 6 tile skeletons: a 10 px bar (50 %) + a 20 px bar (70 %) + a 10 px bar (85 %), `--separateur`, pulse as cards, static under reduced motion. `aria-busy` on the band |
| Error (`month_kpis` in `failed`, or the component throws) | Heading row, then **one** row at tile height spanning the band: `circle-alert` 16 `--texte-secondaire` + « Impossible de charger les indicateurs du mois » + secondary small « Réessayer ». Same behaviour as a card's error (section 5.2): refetch, `aria-disabled` while pending, focus to the band's `h2` on success |
| Content | Six tiles. A tile whose value the owner cannot compute shows « — » and a context line in words; tiles never disappear one by one (fixed positions) |
| Section `None` | Band not rendered (the case until the billing issue ships) |

## 4. `time`: the time strip

One surface (`--surface`, 1 px `--bordure`, radius `moyen`) split into **three equal cells** by 1 px `--separateur`
vertical rules. About **72 px** high at 100 % (round 1: two rows of cards, ≈ 400 px). Each cell is one section.

```
┌──────────────────────────────────┬──────────────────────────────┬───────────────────────────────┐
│ Chronomètre            [■ Arrêter]│ Temps travaillé            › │ Non facturé                  › │
│ 00:42:07   2024-017              │ 1 h 05   cette semaine 12 h 40│ 1 235 €   14 h 20 · 6 dossiers │
└──────────────────────────────────┴──────────────────────────────┴───────────────────────────────┘
```

Cell anatomy: label row (`corps` 13 `--texte-secondaire`, + optional trailing control at the right end) then a figure
row: figure `titre-section` 20 / 26, 600, tabular (mono for the timer) + one short secondary text after it on the
same baseline (`corps` `--texte-secondaire`), which wraps under the figure when the cell is narrow.

| Cell (label) | Figure | Secondary | Control (label row, right) | Empty state |
|--------------|--------|-----------|----------------------------|-------------|
| **Chronomètre** | elapsed `00:42:07` in mono, ticks every second (owner) | matter reference in mono `2024-017` | ghost small button `square` + « Arrêter » | « Aucun chrono en cours » (muted, at figure size `corps`); the owner may add a ghost « Démarrer » |
| **Temps travaillé** | today « 1 h 05 » | « cette semaine 12 h 40 » | `chevron-right` icon link → `/temps`, accessible name « Voir le temps » | « 0 h », secondary « rien cette semaine » |
| **Non facturé** | unbilled value « 1 235 € » | « 14 h 20 · 6 dossiers » | `chevron-right` icon link → `/facturation`, « Voir le temps non facturé » | « Tout est facturé » (muted) |

- The cell label is a heading for VoiceOver: `h3` under a visually hidden `h2` « Temps » for the strip (the strip is
  `role="group"` labelled by it).
- Icon links: 28 × 28 hit area, 16 px icon `--texte-secondaire`, hover `--texte-principal`, full `--ring` on focus.
- **Narrow**: the strip becomes three stacked rows inside the same surface, separated by horizontal rules: label left,
  figure + secondary right-aligned, control at the far right. Each row ≈ 44 px.
- States per cell: loading = label + one 20 px bar (60 %); error = label + `circle-alert` 14 + « Impossible de
  charger » + a link-styled button « Réessayer » (same behaviour as a card, 5.2). A cell whose section is `None` is
  not rendered; the remaining cells share the width. All three `None` → no strip.

## 5. The card (chrome), in region `cards`

Kept from round 1 with these changes: tighter inner gaps (12 / 12), denser rows, no warning accent on Factures
impayées (the En retard tile carries it), no footer in list cards.

### 5.1 Anatomy

- Container: `div role="group" aria-labelledby="{id}-title"`, `--surface`, 1 px `--bordure`, radius `moyen`, padding
  16. No shadow, no hover or pressed state. Not clickable, not focusable (except its `h2` as a programmatic target).
- Title `h2`, `titre-carte` 15 / 20, 600, `--texte-principal`, no icon (except the warning icon), wraps, never truncated.
- « Voir tout »: right end of the header row, a link, `corps-fort` 13 `--primaire` + `chevron-right` 14
  (`aria-hidden`), hit ≥ 28 px; hover underline; focus-visible full `--ring`; pressed `--primaire-teinte-texte`.
  Accessible name « Voir tout : {title} ». Wraps under the title when needed. Hidden in loading and error.
- Body: `corps`. **List rows** (Agenda, Rappels, Factures, Dossiers): one line per item, 32 px min height, 1 px
  `--separateur` between rows *(proposal for ui: rules or 4 px gaps, one choice for every list)*; a second line only
  where named below. Tabular figures, mono for references, right-aligned amounts and dates.
- Footer (optional): buttons in a row, 8 px gap, secondary or ghost small. No primary on the dashboard except the
  banner's.

### 5.2 States (compact and wide, light and dark)

| State | What shows |
|-------|------------|
| **Loading** | Real title, no « Voir tout », bars 12 px, radius `petit`, `--separateur`, 8 px gap: span 1 → 3 bars (100 / 80 / 60 %), span 2 → 4 bars (100 / 92 / 80 / 56 %). Pulse opacity 1 ↔ 0.55, 1.4 s; static under reduced motion. `aria-busy="true"`, no text |
| **Empty** | Title, « Voir tout » kept when defined, one muted `corps` line (the card's `emptyKey`), 56 px min body |
| **Content** | As drawn by the owner |
| **Warning accent** | Content + 1 px `--statut-attention` border, `--statut-attention-fond` fill, `triangle-alert` 16 `--statut-attention` inside the `h2` before the text (`role="img"`, « Attention »); the body states the reason in words (NFR-07). Content state only. In the target set no card uses it any more (the warnings moved to the En retard tile and the chips); the framework keeps it for later cards |
| **Error** | Title, `circle-alert` 16 `--texte-secondaire` + « Impossible de charger » (`corps-fort`) + secondary small « Réessayer » (under it in span 1, beside it from 480 px). Neutral tint. No « Voir tout ». « Réessayer » refetches `["dashboard"]` and, when the card's component threw, resets that card's error boundary once the refetch settles. While pending the card stays in Error and the button is `aria-disabled="true"` with a no-op click (never `disabled`: focus would drop to `body`). Failure again: nothing changes, focus stays. Success: focus moves to the card's `h2` (`tabindex="-1"`) |

Triggers: a section in `failed`, or a component that throws (per-element error boundary), → Error. A section absent
and not in `failed` is `None`: not rendered. Precedence: Error > Loading > Empty > Content (+ accent). These rules hold
for **every** element kind (card, tile band, strip cell, chip); each kind draws them in its own size (sections 3.6, 4,
7.3).

### 5.3 Card bodies (plausible content, owners refine)

- **Agenda** (span 2 wide / 1 regular): day sub-headings « Aujourd’hui », « Demain », « Lundi 21 décembre »
  (`corps-fort` `--texte-secondaire`); rows `09:30` (mono) · title; the matter reference (mono, right) only when the
  card is ≥ 480 px wide (wide layout), otherwise dropped. 6 events max.
- **Rappels**: checkbox · label · due date right (« 18 déc. »); an overdue row shows `circle-alert` 14 + « En retard »
  in `--statut-erreur` instead of the date. 5 max.
- **Factures impayées** (span 1): rows on **two lines**: client (`corps`) · amount TTC right (tabular); second line
  invoice number (`mono-petit` 11 / 14, secondary) · state right: « échue le 18 janv. » secondary, or `circle-alert` 12 +
  « 32 j de retard » in `--statut-erreur`. Overdue first, then by due date. 5 max. No headline figure, no accent.
- **Prospects actifs par statut**: donut (section 6).
- **Dossiers récents** (span 1 wide / 2 regular): in span 1, two lines: reference (mono) · title / client ·
  last activity right (« Hier »); in span 2, one line: reference · title · client · last activity. 5 max.

Money in lists « 1 234,56 € », durations « 1 h 05 », dates « 18 déc. », per the app formatters; no-break spaces
before `€`, `:`, `%`, inside « ».

## 6. Prospects actifs par statut: the donut

The user asked for a donut. It is fit for this job when it shows one whole split into few parts **at a glance** and
the legend carries the exact figures; the rules below keep it honest.

### 6.1 Anatomy (card span 1)

```
┌ Prospects actifs par statut                 Voir tout › ┐
│   ╭───╮      ● Premier contact        4   33 %          │
│  │ 12  │     ● Rendez-vous fixé       2   17 %          │
│  │actifs│    ● Proposition envoyée    3   25 %          │
│   ╰───╯      ● En négociation         1    8 %          │
│              ● Relance prévue         2   17 %          │
└─────────────────────────────────────────────────────────┘
```

- **Donut**: 112 px diameter, ring 16 px *(proposal for ui)*. Segments start at 12 o’clock and run clockwise **in the
  reference-list order** of the statuses (the pipeline order the lawyer set, not sorted by size), the same order as
  the legend. A **2 px `--surface` gap** between segments (stroke in the surface colour), so adjacent segments of
  close colours stay apart. Segment colour = the status's `liste/<couleur>` **fg** value for the theme.
- **Centre**: the total « 12 » (`titre-section` 20 / 26, 600, tabular, `--texte-principal`) over « actifs » (`corps`,
  secondary).
- **Legend** to the right of the donut (16 px gap), one row per segment, 24 px min height: 8 px colour dot · status
  name (`corps`, `--texte-principal`) · count (tabular, right) · share (tabular, `--texte-secondaire`, right, whole
  %, shares rounded so they sum to 100 % by largest remainder). **Text never takes the status colour**; only the dot
  and the segment do. When the card is narrower than 320 px (larger text, narrow layout) the legend goes **under** the
  donut, full width.
- **Segments**: at most 6. Statuses with 0 active prospects are left out (donut and legend). With more than 6
  non-zero statuses: the 5 largest keep their own segment (still in list order) and the rest fold into « Autres »
  (one segment, `--bordure-controle` grey, last, legend row « Autres » with its count and share).
- One status only: a full ring in its colour (no gap), legend of one row. That is data, not a design choice.

### 6.2 Never colour alone (NFR-07)

The reference-list colours are **user-pickable** (FR-11): two statuses may share a colour, and the palette is muted by
design. Checked with the dataviz validator: the round 1 statuses (ardoise, indigo, ocre, rouille, taupe) **fail**
colour-vision separation (rouille ↔ ocre ΔE 0.3 deutan) and normal-vision separation (taupe ↔ rouille 6.4). So identity
rests on text, never on colour:

- the legend names each status with its count and share in text, in the same order as the segments;
- the 2 px gaps and the fixed clockwise order separate segments without colour;
- the SVG is `aria-hidden="true"`; the accessible content is the centre text and the legend: the card reads « Prospects
  actifs par statut, titre de niveau 2 · 12 prospects actifs · liste 5 éléments · Premier contact, 4, 33 % … ».
  The legend is a `ul` (a table view in list form); the centre text is « 12 » + « actifs » with a visually hidden
  « prospects » so it reads as a sentence;
- forced colours: segments render in `CanvasText` with `Canvas` gaps; the legend still names them.

**Recommended default colours for the seeded prospect statuses (#59)**, in list order: **ardoise, rouille, pin, prune,
ocre**. Validated in this order with the wrap-around pair (the donut is a circle): light on `--surface` worst adjacent
CVD ΔE 8.3, normal ≥ 15; dark worst CVD 12.8, normal 16.8. Pass. (Chroma-floor warnings are expected from a muted
palette; the text legend covers them.)

### 6.3 Interaction

- Hover a segment or a legend row: that segment and row stay at full opacity, the others go to 40 %; no tooltip (the
  legend already shows the values). Pointer leaves: back to normal.
- Each legend row is a **link** to `/prospects?statut={id}` when #59's list supports that filter (owner's choice;
  otherwise plain text). Keyboard focus on a row highlights its segment as hover does, plus the full `--ring` on the
  row. Accessible name « Premier contact, 4 prospects, 33 % ».
- Reduced motion: no transition on the highlight (instant). Otherwise 120 ms opacity.
- Empty state: no donut, the line « Aucun prospect actif. » (56 px body). Loading: a 112 px ring in `--separateur`
  (static under reduced motion) + 3 legend bars.

## 7. `status`: the chips

### 7.1 Anatomy

A row of chips under the header, left-aligned, 8 px gap, wraps to a second line. Visually hidden `h2` « État » so the
heading rotor finds it; the row is `role="group"` labelled by it.

```
( ✓ Sauvegarde · aujourd’hui 08:12 )   ( ⚠ Agenda · 2 événements non synchronisés › )   ( Validations Claude · 3 en attente › )
```

- Chip: 24 px min high, fully rounded (pill, `rounded-full`), padding 0 8, text 13 / 18: **label** in `corps-fort` +
  « · » + **value** in `corps`. Leading icon 14 px. No border when OK: fill `--surface`, 1 px `--bordure`.
- Interactive chip (when it has a destination): the whole chip is **one** link or button, `--texte-principal`,
  trailing `chevron-right` 12; hover fill `--survol`; focus-visible full `--ring`.
  Not interactive: plain text, no chevron.
- **Warning**: fill `--statut-attention-fond`, 1 px `--statut-attention` border, icon `triangle-alert` 14
  `--statut-attention` (`role="img"` « Attention »), and the value says the problem **in words**. Text stays
  `--texte-principal`.

### 7.2 The three chips

| Section | OK | Warning | Destination | `None` when |
|---------|----|---------|-------------|-------------|
| `backup` | `check` (`--statut-succes`) « Sauvegarde · aujourd’hui 08:12 » / « · hier 08:12 » / « · 12 déc. » | « Sauvegarde · échec il y a 9 jours » or « · aucune depuis 9 jours » (failed, or older than the owner's threshold) | button → settings window, `backup` section (where « Sauvegarder maintenant » lives; needs the section argument of `openSettings`, 3.5) | never once #66 ships |
| `calendar_sync` | `refresh-cw` (`--texte-secondaire`) « Agenda · synchronisé 08:10 » | « Agenda · 2 événements non synchronisés » | link → the sync detail (#107) | no calendar account connected. **Change for #107**: return `Some` (OK state) whenever an account is connected, so the chip keeps its place; round 1 had it only on errors |
| `mcp_approvals` | `bot` (`--texte-secondaire`) « Validations Claude · 3 en attente » (neutral, never warning: the toolbar badge carries urgency) | — | link → `/validations` | 0 pending (owner's choice; allowed) |

Order is fixed (backup, calendar_sync, mcp_approvals), whatever the state: a warning does not jump to the front, the
colour, icon and words make it stand out.

### 7.3 States

- Loading: one 24 × 112 px pill skeleton per registered status section.
- Error: chip with `circle-alert` 14 `--texte-secondaire` + « Sauvegarde · impossible de charger » + a trailing
  `rotate-cw` 12 icon; the whole chip is then a **button** « Réessayer : Sauvegarde » (refetch, same rules as 5.2;
  on success focus goes to the `h1`, the chip having changed).
- Empty does not exist for chips (a status always has a value, or is `None`).

## 8. `banner`: welcome (M1)

Shown while `cards.welcome` is `Some` (no client or prospect row). **One line** plus actions, about **56 px** high.

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Bienvenue dans Harvey. Ajoutez un premier client ou un prospect, le tableau de bord se remplira.   │
│                                         [Voir les clients] [Voir les prospects] [Ouvrir les réglages] │ ← same row when it fits
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- Surface: `--primaire-teinte` fill, no border, radius `moyen`, padding 12 × 16 *(proposal for ui: or `--surface` +
  border if the tint competes with the KPI band)*.
- Text: an `h2` « Bienvenue dans Harvey. » styled inline `corps-fort` 13 + the sentence in `corps`, both
  `--primaire-teinte-texte` (or `--texte-principal` on `--surface`). One line at regular and wide; wraps at narrow.
- Actions at the right end, small (28 px): « Voir les clients » primary button-link → `/clients`; « Voir les
  prospects » secondary → `/prospects`; « Ouvrir les réglages » ghost → `openSettings()`. When text and actions do not
  fit one row, the actions wrap under the text, left-aligned. (#59 later replaces the first two with « Nouveau
  client », « Nouveau prospect ».)
- `role="group"` labelled by its `h2`. No illustration, not dismissible: it leaves when the first client or prospect
  exists (`entity_changed` refetch). Focus inside it at that moment → the `h1`. Not announced.
- Loading: a 56 px block with 2 bars (60 % and 30 %) in `--separateur`.

## 9. Page-level states (unchanged rules, new shapes)

| State | What shows |
|-------|------------|
| **First load** | `h1` without date; skeletons of every **registered** element in its region and size: status pills, banner block, KPI tiles, strip cells, cards. Elements that turn out `None` disappear when data lands (accepted). `aria-busy="true"` on the dashboard box |
| **Loaded** | Real regions. A section in `failed` → that element in Error |
| **Refetch with data** (focus, midnight, `entity_changed`, « Réessayer ») | Nothing visible, nothing announced; data replaced in place |
| **Refetch fails with data** | Nothing visible, data stays |
| **`dashboard_get` fails, no data** | One page-level error block under the header (no regions): `circle-alert` 40 px in a 72 px circle (1.5 px `--texte-secondaire` line), `h2` « Impossible de charger le tableau de bord » (`titre-section`), one sentence, secondary « Réessayer ». `role="alert"`, announced once. After « Réessayer »: first-load skeletons, focus to the `h1` |

Sentences: `Storage`, `Maintenance`: « Harvey ne parvient pas à lire ses données. Réessayez dans un instant. » ·
`Internal` and others: « Une erreur inattendue est survenue. Réessayez dans un instant. »

## 10. M1: what the page is today and at the end of M1

- **Today** (fresh database, only `welcome`): header + banner. Nothing below; a short, calm page.
- **End of M1** (`welcome`, `prospects_by_status` #59, `backup` #66): header, chip « Sauvegarde », banner, then the
  Prospects card alone in the `cards` grid (one cell of 2 at 1 200, of 3 at 1 600; trailing cells empty). On a fresh
  base Prospects shows its empty line; draw also the 5-status donut.

## 11. Framework impact (for `lead`: spec decisions 6–7 and `api-contract.md`)

Still a registry, one registration per section. What changes:

1. **`size` is replaced by `region` + `span`.**
   ```ts
   registerDashboardCard({
     id: "agenda",                       // a DashboardSection
     order: DASHBOARD_ORDER.agenda,      // sorts inside the region
     region: "cards",                    // "status" | "banner" | "kpis" | "time" | "cards"
     span: { wide: 2, regular: 1 },      // region "cards" only; narrow is always 1; default { wide: 1, regular: 1 }
     titleKey: "dashboard.agenda.title", // card h2, tile-band h2, strip-cell label or chip label
     seeAll?, select, isEmpty?, emptyKey?, accent?, component,
   });
   ```
   `"full"` disappears (the banner region is full width by nature). `accent` stays (cards, chips, and the band's tile
   3 sets its own accent inside the component).
2. **Region chromes** the framework provides, each with the same states (loading, empty, error, content, accent,
   error boundary, « Réessayer » rules):
   - `cards` → `DashboardCard` (section 5), CSS grid 3 / 2 / 1 columns with per-card `span`.
   - `kpis` → `KpiBand` (heading row + error/loading shapes) and a `KpiTile` primitive (label, figure, context,
     optional progress, optional accent) that the `month_kpis` component renders 6 times. One section, one
     registration; the band is the element.
   - `time` → `TimeStrip` (one surface, cells share the width, stacks at narrow) and a `StripCell` chrome per section
     (label, optional control, figure, secondary).
   - `status` → `StatusChips` row and a `StatusChip` chrome per section (`tone: "ok" | "warning" | "neutral"`,
     icon, label, value, optional `to` / `onPress`).
   - `banner` → `DashboardBanner` (one slot, full width).
3. **Region order** is fixed in the framework: `status`, `banner`, `kpis`, `time`, `cards`. A region with no present
   section renders nothing (no gap).
4. **`DASHBOARD_ORDER`** (gaps of 10, ties by `id`): `welcome` 0, `month_kpis` 10, `running_timer` 20, `time_totals`
   30, `unbilled_time` 40, `agenda` 50, `reminders` 60, `unpaid_invoices` 70, `prospects_by_status` 80,
   `recent_matters` 90, `backup` 100, `calendar_sync` 110, `mcp_approvals` 120. Region and span per section: table
   2.2 and 2.1.
5. **New reserved section `month_kpis`** (`Option<MonthKpis>`, owner: the billing issue; data and the setting
   `objectif_facturation_mensuel_ht` come with it). #45 reserves the name, the order and the copy keys only.
6. **Breakpoints**: container = the dashboard box inside the 24 px padding; narrow < 30 rem, regular 30–67.99 rem,
   wide ≥ 68 rem (section 1.4 table). Replaces round 1 (704 / 1 088 px) and the spec's « under 44 rem ». `front` still verifies that rem
   in a container query follows the app's root font size in WKWebView; fallback, a CSS variable.
7. **Owner changes** to note in the reserved table: `unpaid_invoices` loses its accent (the En retard tile has it);
   `calendar_sync` returns `Some` whenever a calendar account is connected (OK chip), not only on errors.

## 12. Windows and variants

| Variant | Rule |
|---------|------|
| **Narrow** | 1 100 × 700, sidebar expanded, 150 % text (box 692 px = 28.8 rem): tiles 2 per row, strip stacked, cards 1 column, chips wrap, date under the `h1`, banner actions wrap |
| **Regular** | 960 × 800 (sidebar collapsed, the only inline state under 1 100 px) and 1 200 × 800 at 100 %: tiles 3 per row, strip one row, Agenda \| Rappels, Factures \| Prospects, Dossiers full row |
| **Wide** | 1 600 × 900: tiles 6 in a row, Agenda (2) \| Rappels, then three list cards |
| **Light / dark** | Every frame in both, tokens only |
| **Larger text** | rem everywhere; nothing truncates (titles, labels and chips wrap); 125 % and 150 % keep regular at 960 (sidebar collapsed); 150 % in a 1 100 – 1 127 px window with the sidebar expanded is narrow |
| **Reduced motion** | Skeleton pulse off, donut highlight instant, timer still ticks (it is content) |

## 13. Keyboard, landmarks, VoiceOver

- After navigating to `/`: focus on the `h1` (not on the very first load).
- **Tab order = visual order = DOM order**: chips → banner actions → « Facturation » and « Définir un objectif » →
  strip controls (Arrêter, icon links) → cards (« Voir tout », then body controls, then footer). Skeletons take no tab
  stop. No roving tabindex, no arrow handling.
- **Headings** are the structure (no extra landmarks): `h1`; `h2` « État » (hidden), « Bienvenue dans Harvey. »,
  « Mois en cours », « Temps » (hidden) with `h3` per cell, then one `h2` per card.
- Names: « Voir tout : Agenda », « Voir la facturation », « Voir le temps », warning icons « Attention », chip errors
  « Réessayer : Sauvegarde ».
- Announcements: none for refetches. Exceptions as round 1: the page error block (`role="alert"`); an element entering
  Error while focus is inside it → focus to its « Réessayer »; a focused element that disappears (banner, `None`
  section) → the `h1`; « Réessayer » succeeded → the element's heading (card or band `h2`; chips → the `h1`).
- Loading: `aria-busy` on the box and on skeletons, no text read.
- Focus ring: full `--ring` everywhere, keyboard only.

## 14. Copy table (`ui/src/i18n/fr.json`)

Vouvoiement, no exclamation marks, `’`, `…`, no-break spaces before `:`, `?`, `!`, `€`, `%` and inside « ».

| Key | French |
|-----|--------|
| `dashboard.title` | Tableau de bord |
| `dashboard.see_all` / `.label` | Voir tout / Voir tout : {title} |
| `dashboard.card.warning` | Attention |
| `dashboard.card.error` | Impossible de charger |
| `dashboard.card.retry` | Réessayer |
| `dashboard.card.retry.label` | Réessayer : {title} |
| `dashboard.error.title` | Impossible de charger le tableau de bord |
| `dashboard.error.storage` | Harvey ne parvient pas à lire ses données. Réessayez dans un instant. |
| `dashboard.error.internal` | Une erreur inattendue est survenue. Réessayez dans un instant. |
| `dashboard.status.title` | État |
| `dashboard.time.title` | Temps |
| `dashboard.welcome.title` | Bienvenue dans Harvey. |
| `dashboard.welcome.body` | Ajoutez un premier client ou un prospect, le tableau de bord se remplira au fil de votre travail. |
| `dashboard.welcome.clients` | Voir les clients |
| `dashboard.welcome.prospects` | Voir les prospects |
| `dashboard.welcome.settings` | Ouvrir les réglages |
| `dashboard.month_kpis.title` | Mois en cours |
| `dashboard.month_kpis.link` / `.link.label` | Facturation / Voir la facturation |
| `dashboard.month_kpis.error` | Impossible de charger les indicateurs du mois |
| `dashboard.month_kpis.billed` | Facturé |
| `dashboard.month_kpis.billed.progress` | {percent} de {target} |
| `dashboard.month_kpis.billed.reached` | Objectif atteint · {percent} |
| `dashboard.month_kpis.billed.set_target` | Définir un objectif |
| `dashboard.month_kpis.collected` / `.due` | Encaissé / Reste dû {amount} |
| `dashboard.month_kpis.overdue` / `.detail` / `.none` | En retard / {count, plural, one {# facture} other {# factures}} · la plus ancienne {days} j / Aucune facture en retard |
| `dashboard.month_kpis.hours` / `.billable` | Heures / dont {hours} facturables |
| `dashboard.month_kpis.rate` / `.detail` / `.none` | Taux horaire effectif / sur {hours} travaillées / Aucune heure ce mois |
| `dashboard.month_kpis.new_matters` / `.clients` | Nouveaux dossiers / dont {count, plural, one {# nouveau client} other {# nouveaux clients}} |
| `dashboard.running_timer.title` / `.empty` / `.stop` | Chronomètre / Aucun chrono en cours / Arrêter |
| `dashboard.time_totals.title` / `.week` / `.link` | Temps travaillé / cette semaine {duration} / Voir le temps |
| `dashboard.unbilled_time.title` / `.empty` / `.link` | Non facturé / Tout est facturé / Voir le temps non facturé |
| `dashboard.agenda.title` / `.empty` | Agenda / Rien de prévu dans les sept prochains jours. |
| `dashboard.reminders.title` / `.empty` / `.overdue` | Rappels / Aucun rappel à traiter. / En retard |
| `dashboard.unpaid_invoices.title` / `.empty` | Factures impayées / Aucune facture en attente de paiement. |
| `dashboard.prospects_by_status.title` / `.empty` / `.total` / `.other` | Prospects actifs par statut / Aucun prospect actif. / actifs / Autres |
| `dashboard.recent_matters.title` / `.empty` | Dossiers récents / Aucun dossier pour le moment. |
| `dashboard.backup.title` | Sauvegarde |
| `dashboard.calendar_sync.title` | Agenda |
| `dashboard.mcp_approvals.title` / `.pending` | Validations Claude / {count} en attente |

#45 needs only the chrome, page, region-heading and `welcome` keys; the others are for the owning issues, listed so
labels stay consistent.

## 15. Frames for `ui` to redraw (page « Dashboard » in Harvey.figcraft, each light + dark)

Name pattern `Dashboard / {name} / {light|dark}`; window frames include the #40 shell. Round 1 exports in `design/`
are superseded: replace them, keep the file names below.

| # | Frame | Size | What |
|---|-------|------|------|
| D1 | `Full set / wide 1600` | 1 600 × auto | Wide layout, every section: chips (backup OK, calendar_sync warning, approvals 3), banner, 6 tiles (En retard accented, Facturé at 62 %), strip with a running timer, Agenda \| Rappels (one overdue), Factures \| Prospects \| Dossiers |
| D2 | `Full set / regular 1200` | 1 200 × auto | Regular, same content |
| D2b | `Full set / regular 960` | 960 × auto, sidebar collapsed | **The acceptance case**: 856 px box, Agenda \| Rappels and the three time cells each on one row |
| D3 | `Full set / narrow 150%` | 1 100 × auto, 150 % text, sidebar expanded (box 692 px) | Narrow: tiles 2 per row, strip stacked, cards stacked, chips wrapped |
| D4 | `Card / states / span 1` | 360 strip | loading, empty, error, content, warning, focus on « Voir tout » and « Réessayer » (redraw with the 12 / 12 gaps and list rows) |
| D5 | `Card / states / span 2` | 720 strip | Same, span 2 |
| D6 | `M1 / welcome alone` | 1 200 × 800 | Header + banner (today's real screen) |
| D7 | `M1 / welcome + prospects + backup` | 1 200 × 800 | Chip Sauvegarde OK, banner, Prospects donut (5 statuses) + a variant with its empty line |
| D8 | `M1 / welcome + prospects + backup / 1600` | 1 600 × 900 | Same, wide, trailing cells empty |
| D9 | `M1 / narrow 150%` | 1 100 × 700, 150 % text, sidebar expanded | Banner actions wrapped, Prospects full width |
| D10 | `Page / first load` | 1 200 × 800 | Skeletons of every region (full set) |
| D11 | `Page / error` | 1 200 × 800 | Page-level error block (unchanged) |
| D12 | `Tokens` | strip | Skeleton, accent, link states, chip tones, tile progress, donut gap; for the README token map |
| D13 | `KPI band / states` | 1 312 strip + 672 strip | Content (target set, 62 %), objective not set (« Définir un objectif »), objective reached (108 %), En retard accented and at 0, rate « — », loading, error row |
| D14 | `Time strip / states` | 1 312 + 672 + narrow stacked | Running timer, no timer, unbilled 0 (« Tout est facturé »), a cell loading, a cell in error, focus on « Arrêter » and an icon link |
| D15 | `Status chips / states` | strip | Backup OK / warning / error / loading; sync OK / warning; approvals; focus-visible; wrapped on two lines |
| D16 | `Prospects donut` | span 1 at 429 (legend right) and at 300 (legend under, < 320) | 5 statuses (recommended colours), 1 status, 7 statuses folded into « Autres », hover / focus highlight on a legend row, empty, loading |

`ui` adds the `chiffre` text style (24 / 32, 600, section 3.2) to the Brand guide and `brand/tokens.json`, and updates
`design/README.md`: token map (padding 24, region gap 24, inner gap 12, tile and cell paddings, chip
height 24, donut sizes) and the WCAG table, adding: chip text on `--statut-attention-fond`; progress fill
`--primaire` against `--separateur` track (≥ 3 : 1 non-text, or the context text carries the value: it does);
legend dots for the recommended statuses on `--surface`; `--primaire-teinte-texte` on `--primaire-teinte` (banner);
icon links `--texte-secondaire` on `--surface` (≥ 3 : 1).

## 16. Open points

1. `lead`: section 11 (regions, spans, order, breakpoints, `month_kpis`) into decisions 6–7 and `api-contract.md`.
2. `lead`: the dataviz rules rate a donut below a segmented bar for part-to-whole; the user asked for a donut, so it
   is a donut with the safeguards of 6.2. No action unless the user wants to revisit.
3. `front`: rem in container queries in WKWebView (fallback: CSS variable).
4. Owners: #107 `calendar_sync` always `Some` when connected; #59 default status colours (6.2) and the optional
   `?statut=` filter; the billing issue: `month_kpis`, the target setting and its settings pane.
