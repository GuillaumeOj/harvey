# Dashboard UX: page, grid, card chrome, states, welcome (#45)

Input to `ui` (frames) and `front` (behaviour). Sources: `ux-brief.md`, `spec.md` (decisions 6–8), `api-contract.md`,
the #40 shell design (focus ring, page title, placeholder style, copy tone) and the settings design (skeleton, banner
tints, read-error wording). Everything here is a decision unless marked *proposal for ui* (a size `ui` may adjust once
drawn). Tokens are the `brand/tokens.json` names; no new token is needed.

## 0. Decisions at a glance

| Question | Decision |
|----------|----------|
| Date under the title | **Yes**, « Vendredi 18 décembre 2026 », from the payload's `today` (not the clock), muted, same row as the `h1` |
| Columns | 1 / 2 / 3 by **content** width (container query), breakpoints **704** and **1 088 px** at 100 % text |
| Max width | **1 320 px** grid, centred |
| Row height | **Equal per row** (CSS grid `stretch`), cards never scroll inside |
| Packing | `grid-auto-flow: row`, **no `dense`** (visual order = DOM order = tab order); a hole is accepted over a reorder |
| Sizes | `compact` = 1 column, `wide` = 2 columns (full row when the grid has 2 columns, 1 column when it has 1), **new `full`** = every column (welcome only, see 1.4) |
| Cards clickable | **No.** Only their links and buttons |
| Title icon | **None** (calm, dense). The warning accent is the only icon in a card header |
| Landmarks | **No `region` per card.** `role="group"` labelled by the `h2`; the `h2`s are the VoiceOver structure |
| Refetch with data | Invisible, silent |
| Illustration on welcome | **No** (nothing to export under `brand/`) |

## 1. The page

### 1.1 Header

- `h1` « Tableau de bord », `titre-page` (28 / 34, 600, −0.01 em), `--texte-principal`. The focus target after
  navigating to `/` (#40 §5.2): `tabindex="-1"`, no outline on programmatic focus. `document.title` « Tableau de bord · Harvey ».
- Date: a `<time datetime="2026-12-18">` on the **same row**, right-aligned and baseline-aligned with the `h1`,
  `corps` 13 / 18, `--texte-secondaire`. French long date, first letter capitalised: « Vendredi 18 décembre 2026 »
  (`Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })`
  on `new Date(today + "T00:00:00Z")`: `today` is a calendar date, so parsing it as local time or formatting it in the
  system zone would show the previous day west of UTC; no year-less variant). No greeting, no name. It is worth the
  18 px: it tells the lawyer which day the cards describe, which is the failure mode decision 8 guards against. When
  there is no data yet (first load, page error) the date is **absent** (never the system date, it could disagree with
  the payload). When the row cannot hold both (content < 704 px, or larger text) the date wraps **under** the `h1`,
  left-aligned, 4 px gap.
- Not a live region: the date changing at midnight is silent.

### 1.2 Spacing

| Part | Value |
|------|-------|
| Content padding (all sides) | **24 px** (as the settings content inset) |
| Header → grid | 24 px |
| Grid gap | **16 px** both ways |
| Card padding | **16 px** |
| Card inner gaps | header → body **12 px**; body → footer **16 px** |
| Grid max width | **1 320 px**, centred in the content area (the page caps itself, the shell stays full bleed, #40 §2). The header aligns to the same 1 320 px box |

Sizes are written in rem in code (24 px = 1.5 rem …) so they follow larger text; px here is at 100 %.

### 1.3 Columns (container queries on the content area, not the window)

The content area is the container (`container-type: inline-size`), so a collapsed or expanded sidebar both work.
Widths below are **content-box widths including the 24 px side padding**, in rem so they scale with the text size.

| Content width (100 % text) | rem | Columns | Column width (min) |
|----------------------------|-----|---------|--------------------|
| < 704 px | < 44 | **1** | 100 % |
| 704 – 1 087 px | 44 – 67.9 | **2** | 320 px |
| ≥ 1 088 px | ≥ 68 | **3** | 336 px |

Never more than 3 columns (a 4th makes cards too narrow to read). Where this lands in the app (shell min 960, sidebar
56 collapsed / 240 expanded, collapse forced < 1 100):

| Window | Content width | Columns |
|--------|---------------|---------|
| 960 (min), sidebar collapsed | 904 | 2 |
| 1 100, expanded | 860 | 2 |
| 1 200 (default), expanded | 960 | 2 |
| ≥ 1 328, expanded | ≥ 1 088 | 3 |
| 1 600 | 1 360 → grid 1 312 (the 1 320 cap is only reached from a 1 608 window) | 3 |
| Any of the above at **150 %** text | breakpoints ×1.5 (1 056 / 1 632 px) | one step fewer: 960 → **1**, 1 200 → **1**, 1 600 → **2** |

So a single column is reached by **larger text** (the brief's "drops to fewer columns rather than squeezing") or by a
future narrower window; at 100 % the minimum window already gives two comfortable 420 px columns. Consequently the
"narrow, single column" frame is drawn at 960 px with 150 % text.

### 1.4 Spans, order, holes

- `compact`: 1 column. `wide`: 2 columns in the 3-column grid, a full row in the 2-column grid, 1 column in the 1-column
  grid (`front`: reset the span to 1 there, a `span 2` in a one-column grid creates an implicit second column).
  **`full`**: every column at every count. `full` is a **new third value** of `DashboardCardDef.size`
  (`"compact" | "wide" | "full"`), used by `welcome` only: in a 3-column grid a 2-column welcome would leave a
  one-column hole next to it every time, and the welcome is a banner. *(Contract delta for `front`, one line; the
  `api-contract.md` table lists `size: "compact" | "wide"`: add `"full"`.)*
- Order = `DASHBOARD_ORDER`, row by row, left to right. A card whose section is `None` is **not rendered**: the next
  ones move up, no placeholder, no hole of its own.
- A `wide` card that does not fit in the rest of the row starts the next row and leaves the trailing cell(s) of the
  previous row empty. This is accepted, never repaired with `dense` (it would break reading and tab order). The
  sizes below are chosen so the **full set packs with no hole inside the grid** in the 3-column layout (section 2); only
  the last row may be short (one free cell).
- **Equal height per row**: cards in a row stretch to the tallest, the body keeps its natural top alignment, extra
  space stays at the bottom, the footer (if any) is pinned to the card's bottom edge. No card scrolls inside; owners
  cap their item counts (agenda 6 events, rappels 5, factures 3 lines, dossiers 5, validations 3) and « Voir tout »
  carries the rest.
- Masonry is out. Card **minimum height** none; a card in its empty state still has 72 px of body so it does not collapse.

## 2. Target layout, all FR-120 cards (3 columns, 1 320 px)

Row packing with the sizes below (C = compact, W = wide, F = full):

```
F  Bienvenue (only while no client / prospect)
W  Agenda ........................ | C  Rappels
C  Chronomètre | C  Temps travaillé | C  Temps non facturé
W  Factures impayées ............. | C  Prospects actifs par statut
W  Dossiers récents .............. | C  Sauvegarde
C  Validations Claude | C  Synchronisation de l’agenda | (hole: acceptable, last row)
```

2 columns: each W takes a row, each C pairs with the next C; a lone C before a W (Prospects, Sauvegarde) sits alone
in its row. 1 column: stack.

| # | Card (`h2`) | Size | « Voir tout » | Default warning accent | Empty state (muted, one line) |
|---|-------------|------|---------------|-------------------------|-------------------------------|
| 0 | Bienvenue dans Harvey | **full** | none | no | none (never empty: absent once a client exists) |
| 10 | Agenda | wide | → `/agenda` | no | « Rien de prévu dans les sept prochains jours. » |
| 20 | Rappels | compact | none (no route yet) | no (an overdue row is highlighted by the card itself, with an icon and the word « En retard ») | « Aucun rappel à traiter. » |
| 30 | Chronomètre | compact | none | no | « Aucun chrono en cours. » |
| 40 | Temps travaillé | compact | → `/temps` | no | « Aucun temps saisi cette semaine. » |
| 50 | Temps non facturé | compact | → `/facturation` | no | « Tout votre temps est facturé. » |
| 60 | Factures impayées | wide | → `/facturation` | **yes, when at least one invoice is overdue** | « Aucune facture en attente de paiement. » |
| 70 | Prospects actifs par statut | compact | → `/prospects` | no | « Aucun prospect actif. » |
| 80 | Dossiers récents | wide | → `/dossiers` | no | « Aucun dossier pour le moment. » |
| 90 | Sauvegarde | compact | none (footer owner decides) | **yes, when the last backup failed or is older than the owner's threshold** | « Aucune sauvegarde pour le moment. » |
| 100 | Validations Claude | compact | → `/validations` | no (neutral; the toolbar badge already carries urgency) | « Aucune validation en attente. » (the owner may return `None` at 0 and hide the card: allowed) |
| 110 | Synchronisation de l’agenda | compact | none | **always** (the card only exists to warn; `None` when all is fine) | none (never empty: absent when fine) |

Body sketches `ui` draws (plausible content, owners refine):

- **Agenda** (wide): day sub-headings « Aujourd’hui », « Demain », « Lundi 21 décembre » (`texte-secondaire`,
  `legende` style off, plain `corps-fort`), rows = time in mono `09:30` · title · matter reference in mono, 4–6 rows.
- **Rappels**: checkbox + label + due date; one overdue row with `circle-alert` + « En retard ».
- **Chronomètre**: reference `2024-017` in mono, elapsed `00:42:07` in mono 20 px, « Arrêter » secondary button in the footer.
- **Temps travaillé**: two figures « Aujourd’hui 1 h 05 » and « Cette semaine 12 h 40 » (`titre-section` numbers, `corps` labels).
- **Temps non facturé**: one figure « 1 234,56 € », sub-line « 14 h 20 sur 6 dossiers ».
- **Factures impayées** (wide, warning): figure « 8 450,00 € TTC à encaisser », sub-line « dont 3 en retard »,
  then 3 lines (client · n° · montant · « 32 jours de retard »).
- **Prospects actifs par statut**: one row per status: list colour dot + status name + count, 5 rows.
- **Dossiers récents** (wide): 5 rows, reference in mono · title · client · last activity (« Hier »).
- **Sauvegarde**: `check` + « Sauvegarde à jour », « Dernière : aujourd’hui à 08:12 », « Chiffrée » chip; warning variant:
  `triangle-alert` accent + « Dernière sauvegarde il y a 9 jours ».
- **Validations Claude**: « 3 en attente » and the latest three one-line summaries.
- **Synchronisation de l’agenda** (warning): « 2 événements n’ont pas pu être synchronisés. » + footer « Voir le détail ».

Money `1 234,56 €`, durations `1 h 05`, dates `18 déc.` follow the app formatters; non-breaking spaces before `€`, `:`, `»`.

## 3. The generic card (the chrome)

### 3.1 Anatomy

```
┌──────────────────────────────────────────────┐  --surface, 1 px --bordure, radius `moyen` 10, padding 16
│ Titre de la carte                  Voir tout ›│  header row (min-height 24)
│                                              │  12
│ corps                                        │  body
│                                              │  16
│ [Action]  [Action]                           │  footer (optional)
└──────────────────────────────────────────────┘
```

- **Container**: `div role="group" aria-labelledby="{id}-title"`, fill `--surface`, 1 px `--bordure`, radius `moyen`.
  No shadow, no hover or pressed state on the card itself. Dark: same tokens, their dark values.
- **Title**: `h2`, `titre-carte` (15 / 20, 600), `--texte-principal`, left. No icon. May wrap to two lines (never
  truncated: « Prospects actifs par statut » wraps in a 336 px column at 150 %).
- **« Voir tout »**: right end of the header row, a **link** (`<a>` to the route, so Enter works, ⌘-click is harmless),
  `corps-fort` 13, `--primaire`, trailing `chevron-right` 14 px (`aria-hidden`), hit area ≥ 28 px high. Rest: no
  underline; hover: underline; **focus-visible: full `--ring`** (2 px, 2 px offset, keyboard only), pressed: `--primaire-teinte-texte`.
  Accessible name « Voir tout : {title} » (starts with the visible text). When the title wraps or the card is very
  narrow (larger text), the link wraps **under** the title, left-aligned. Hidden in the skeleton and in the error state.
- **Body**: free, `corps`. Cards never scroll inside. Owners keep tabular figures and mono for references, as the brand guide.
- **Footer** (optional): buttons in a row, 8 px gap, left-aligned, wraps; **secondary** or **ghost**, small (28 px
  high, 32 px hit area, as the toolbar buttons). At most one **primary** (`--primaire`) per card, only for the card's
  one main action (none on the dashboard in M1 except the welcome card). The footer sits at the card's bottom edge
  (equal-height rows).

### 3.2 States (each exists compact and wide, light and dark)

| State | What shows | Details |
|-------|------------|---------|
| **Loading** (skeleton) | Real title (known from the registry), no « Voir tout », body = bars | Bars 12 px high, radius `petit`, fill `--separateur`, 8 px gap. Compact: 3 bars (100 %, 80 %, 60 %). Wide: 4 bars (100 %, 92 %, 80 %, 56 %). Full (welcome): 2 bars (100 %, 70 %), section 5. Plus, on cards with a footer, nothing (no fake buttons). Pulse: opacity 1 ↔ 0.55, 1.4 s ease-in-out; **static under reduced motion**. `aria-busy="true"` on the card, no text, no spinner. The height is a typical body so the layout does not jump much when content lands |
| **Empty** | Title, « Voir tout » **kept** (the destination still makes sense) when the card defines one, one muted line | `corps`, `--texte-secondaire`, left-aligned, in a 72 px-min body, no icon, no button. The line is the card's `emptyKey`, in the card's own words (section 2) |
| **With content** | Title, optional « Voir tout », body, optional footer | As the owner draws it |
| **Warning accent** | Content state plus: 1 px border `--statut-attention`, fill `--statut-attention-fond`, `triangle-alert` 16 px in `--statut-attention` **before the title** (inside the `h2`, 8 px gap) | **Never colour alone** (NFR-07): the icon is in the `h2` with an `sr`-readable name « Attention » (`role="img"`, `aria-label`), so VoiceOver reads « Attention, Factures impayées, titre de niveau 2 »; and the owner's body must state the reason **in words** (« dont 3 en retard »). Title text stays `--texte-principal` (contrast), only the icon takes the accent colour. One accent only (no red variant): inner elements that are *failures* (an overdue line) use `--statut-erreur` plus icon plus word on their own. The accent applies to **content state only**: an error or loading card is neutral |
| **Error** | Title, then `circle-alert` 16 px `--texte-secondaire` + « Impossible de charger » (`corps-fort`) + a secondary small button « Réessayer » | Neutral tint (not red, not warning): a failed read is not an alarm. No « Voir tout ». Layout: icon + text on one row, button under it (compact) or beside it (wide ≥ 480 px). The button refetches `["dashboard"]` (the whole payload, one request) and, when the card is in Error because its component threw, also resets that card's error boundary once the refetch settles (a refetch alone does not: structural sharing hands the card the same section object, so nothing would re-render). While it refetches, **the card stays in Error** (precedence below, and spec decision 7: a refetch with data never shows a skeleton); the button ignores further clicks until the request ends: `aria-disabled="true"` with a no-op click, **not** the `disabled` attribute, which would drop keyboard focus to `body`. If the retry fails again nothing changes and focus stays on the button. If it succeeds the button disappears with the error: focus moves to that card's `h2` (`tabindex="-1"`, programmatic only), so it is not lost |

Triggers (spec decisions 4, 7): a section listed in `failed`, or a card component that throws (per-card error
boundary), shows **Error**. A section absent from the payload without being in `failed` is `None`: card not rendered.

Order of precedence in one card: Error > Loading > Empty > Content (+ accent).

### 3.3 Interaction

- Cards are **not clickable** (confirmed): a whole-card link would hide several targets inside it (rows, checkbox,
  « Voir tout ») and turn every card into a link soup for VoiceOver. Hover does nothing to the card; the pointer
  stays default on empty areas.
- Focus is drawn on the control (full `--ring`); the card has no ring and is not focusable (except the `h2` target
  after « Réessayer », programmatic only).

## 4. Page-level states

| State | What shows |
|-------|------------|
| **First load** (no data yet, request pending) | Header with the `h1` **without date**; every **registered** card in its skeleton, in registry order, with its own size, so the grid shape is stable (in M1: the welcome skeleton alone, `full`). Cards that turn out `None` disappear when the data lands (accepted: no way to know before). The page has `aria-busy="true"` on the grid |
| **Loaded** | Real cards. A section in `failed` → that card in **Error** |
| **Refetch with data** (focus, midnight, `entity_changed`, « Réessayer ») | **Nothing visible**: no spinner, no skeleton, no dimming; the previous payload stays until the new one replaces it. Confirmed. Date and cards update in place. Nothing announced |
| **Refetch fails with data on screen** | Nothing visible, data stays (spec decision 7) |
| **`dashboard_get` fails, no data yet** | One **page-level error block** below the header (no cards, no skeletons), centred in the grid area like the #40 placeholder / settings error: `circle-alert` 40 px in a 72 px circle (1.5 px line `--texte-secondaire`, no fill), `h2` « Impossible de charger le tableau de bord » (`titre-section`), one sentence (below), a **secondary** button « Réessayer » (refetches). `role="alert"` on the block, announced once when it appears. After pressing « Réessayer »: the block is replaced by the first-load skeletons; focus moves to the `h1` |

Page-level error sentences (same wording as the settings read errors): `Storage` and `Maintenance`: « Harvey ne
parvient pas à lire ses données. Réessayez dans un instant. » · `Internal` and others: « Une erreur inattendue est
survenue. Réessayez dans un instant. »

## 5. The welcome card (M1)

Shown while `cards.welcome` is `Some` (no client or prospect row). In M1 it is the **whole page**.

- Size `full`, order 0, no « Voir tout », no empty state, **no illustration** (the page is otherwise empty: a
  line-art would shout; the card is plain text and three actions, in the sober voice of the app).
- Title (`h2`): **« Bienvenue dans Harvey »**.
- Body (`corps`, `--texte-principal`, max line length **560 px**, left-aligned):
  - « Harvey réunit vos clients, vos dossiers, votre agenda et votre temps, et vos données restent sur cet ordinateur. »
  - « Commencez par ajouter un premier client ou un prospect. Cette carte disparaîtra dès qu’il existera, et votre
    tableau de bord se remplira au fil de votre travail. »
- Footer actions, in this order (all exist in M1):
  1. **« Voir les clients »**: **primary** button-link (`<a>`) → `/clients`.
  2. **« Voir les prospects »**: secondary button-link → `/prospects`.
  3. **« Ouvrir les réglages »**: ghost button → `openSettings()` (settings window, #42).
  Until #57 / #59 the first two land on the « Bientôt disponible » placeholder: acceptable, the copy does not promise
  a form. The quick-create entries replace the first two with #59 (« Nouveau client », « Nouveau prospect »); the
  card's copy then changes in that issue.
- Disappears the moment `welcome` becomes `None` (a client created, `entity_changed` refetch). If keyboard focus was
  inside it, focus moves to the `h1`. Not announced.
- Skeleton: title + 2 bars (100 %, 70 %) + nothing for the footer.

## 6. M1 frames

- **A. Welcome alone** (today's real screen): header + `full` welcome card; 1 200 × 800, sidebar expanded, content
  960 → grid 2 columns, the card spans both. Below the card nothing (no empty hint); the page may leave the lower
  part blank: a calm, deliberately short page.
- **B. Welcome + « Prospects actifs par statut » + « Sauvegarde »** (what M1 ends with): row 1 welcome (`full`);
  row 2 Prospects (statuses with counts, **or** its empty line on a fresh base: draw it with its empty state, plus a
  second variant with 5 statuses) and Sauvegarde (« Sauvegarde à jour »). At 1 200 × 800 (2 columns) the two sit
  side by side; at 1 600 (3 columns) they take two of three cells, trailing cell empty.

## 7. Windows and variants

| Variant | Rule |
|---------|------|
| **Narrow** | 960 × 640, sidebar collapsed, **150 % text**: 1 column, header date under the `h1`, cards stacked full width, footer buttons wrap. Draw it with the full set and with M1-B |
| **Default** | 1 200 × 800, expanded sidebar: 2 columns |
| **Wide** | 1 600 × 900, expanded: 3 columns, grid capped at 1 320 px and centred; M1-B and the full set |
| **Light / dark** | Every frame in both; tokens only |
| **Larger text (150 %)** | Breakpoints in rem so the grid drops a column before cards squeeze; titles and links wrap, nothing truncates; padding and gaps scale (rem); skeleton bars and 72 px empty body scale. At 200 % the same rules (a 1-column grid stays 1 column). *(Verify that `rem` in a container query resolves from the app's root font size in WKWebView; if it resolves from the browser default, `front` sets the breakpoints from a CSS variable.)* |
| **Reduced motion** | Skeleton pulse off (static bars). Nothing else on the page animates |
| **Reduced transparency** | No effect (the page is opaque) |

## 8. Keyboard, landmarks, VoiceOver

- **Focus after navigating to `/`** (sidebar, `⌘1`, « Retour au tableau de bord »): the `h1` (#40 §5.2). Not on the very first load.
- **Tab order = visual order = DOM order**: card by card in registry order; inside a card: « Voir tout » (header) →
  body controls (rows, checkboxes, row links, in reading order) → footer buttons. Skeletons and the `h1` take no tab stop. No roving tabindex, no custom arrow handling (VoiceOver needs the arrows).
- **Landmarks**: only the shell's (`nav`, `main`, toolbar). Each card is `role="group"` labelled by its `h2`
  (not `section`/`region`: eleven unnamed-purpose regions in the rotor are noise). Navigation inside the page is by
  **headings** (`h1` then one `h2` per card), which is what VoiceOver users use.
- **Names**: « Voir tout : Agenda »; warning icon « Attention » inside the `h2`; the error control « Réessayer »
  preceded by the error text in the same group (« Rappels, Impossible de charger, bouton Réessayer »).
- **Announcements**: **none for refetches** (data updating in place is not announced, as the shell has no live
  region). Exceptions: (1) the **page-level error block** is `role="alert"` (once, when it appears); (2) a card
  entering **Error** while keyboard focus is inside it (its focused link or button just disappeared): focus moves to that card's **« Réessayer »** button, which VoiceOver then reads with its context; if focus is elsewhere, silent.
  (3) a focused control inside a card that disappears with the card (the welcome card, a `None` section): focus moves to the `h1`. (4) « Réessayer » succeeded and its card left the Error state: focus moves to that card's `h2` (section 3.2), not the `h1`.
- **Loading**: `aria-busy="true"` on the grid and on skeleton cards, no text read.
- **Focus ring**: the full `--ring` everywhere (never `ring-ring/50`), keyboard only.
- **Language and dates**: `<time>` with `datetime`; the `<html lang="fr">` of the app.

## 9. Copy table (catalog-ready, `ui/src/i18n/fr.json`)

Vouvoiement, no exclamation marks, `’` U+2019, `…` U+2026, non-breaking space (U+00A0) before `:`, `?`, `!`, `€`, and
inside « ». Keys are flat and sorted.

| Key | French |
|-----|--------|
| `dashboard.title` | Tableau de bord |
| `dashboard.see_all` | Voir tout |
| `dashboard.see_all.label` | Voir tout : {title} |
| `dashboard.card.warning` | Attention |
| `dashboard.card.error` | Impossible de charger |
| `dashboard.card.retry` | Réessayer |
| `dashboard.error.title` | Impossible de charger le tableau de bord |
| `dashboard.error.storage` | Harvey ne parvient pas à lire ses données. Réessayez dans un instant. |
| `dashboard.error.internal` | Une erreur inattendue est survenue. Réessayez dans un instant. |
| `dashboard.welcome.title` | Bienvenue dans Harvey |
| `dashboard.welcome.body1` | Harvey réunit vos clients, vos dossiers, votre agenda et votre temps, et vos données restent sur cet ordinateur. |
| `dashboard.welcome.body2` | Commencez par ajouter un premier client ou un prospect. Cette carte disparaîtra dès qu’il existera, et votre tableau de bord se remplira au fil de votre travail. |
| `dashboard.welcome.clients` | Voir les clients |
| `dashboard.welcome.prospects` | Voir les prospects |
| `dashboard.welcome.settings` | Ouvrir les réglages |
| `dashboard.agenda.title` / `.empty` | Agenda / Rien de prévu dans les sept prochains jours. |
| `dashboard.reminders.title` / `.empty` | Rappels / Aucun rappel à traiter. |
| `dashboard.running_timer.title` / `.empty` | Chronomètre / Aucun chrono en cours. |
| `dashboard.time_totals.title` / `.empty` | Temps travaillé / Aucun temps saisi cette semaine. |
| `dashboard.unbilled_time.title` / `.empty` | Temps non facturé / Tout votre temps est facturé. |
| `dashboard.unpaid_invoices.title` / `.empty` | Factures impayées / Aucune facture en attente de paiement. |
| `dashboard.prospects_by_status.title` / `.empty` | Prospects actifs par statut / Aucun prospect actif. |
| `dashboard.recent_matters.title` / `.empty` | Dossiers récents / Aucun dossier pour le moment. |
| `dashboard.backup.title` / `.empty` | Sauvegarde / Aucune sauvegarde pour le moment. |
| `dashboard.mcp_approvals.title` / `.empty` | Validations Claude / Aucune validation en attente. |
| `dashboard.calendar_sync.title` | Synchronisation de l’agenda |

Only `dashboard.title`, the chrome keys and the `welcome` keys are needed by this issue; the per-card keys are for
the owning issues and are listed so titles and empty lines stay consistent.

## 10. Frames for `ui` (page « Dashboard » in Harvey.figcraft; each in **light + dark**)

Name pattern `Dashboard / {name} / {light|dark}`. Window frames include the real shell (sidebar, toolbar) from the #40 frames.

| # | Frame | Size | What |
|---|-------|------|------|
| D1 | `Full set / 1600` | 1 600 × auto (≈ 1 300) | Sidebar expanded, **3 columns**, all 11 cards + welcome (draw welcome in this frame too, so the `full` row is visible); sizes and packing of section 2; Factures and Sauvegarde and Synchronisation in warning accent; Rappels with one overdue row |
| D2 | `Full set / 1200` | 1 200 × auto | **2 columns**, same content (shows the lone compact before a wide) |
| D3 | `Full set / narrow 150%` | 960 × auto | Sidebar collapsed, **1 column**, text at 150 %, date under the `h1` |
| D4 | `Card / states / compact` | 360 wide strip | One compact card in: loading, empty, error, content, warning, + focus-visible on « Voir tout » and on « Réessayer » |
| D5 | `Card / states / wide` | 720 wide strip | Same states, wide |
| D6 | `M1 / welcome alone` | 1 200 × 800 | Today's real screen |
| D7 | `M1 / welcome + prospects + backup` | 1 200 × 800 | Prospects with 5 statuses and Sauvegarde OK (plus a variant with the Prospects empty line) |
| D8 | `M1 / welcome + prospects + backup / 1600` | 1 600 × 900 | 3 columns, trailing cell empty |
| D9 | `M1 / welcome / narrow 150%` | 960 × 640 | 1 column, 150 % text, welcome actions wrapped |
| D10 | `Page / first load` | 1 200 × 800 | Header without date, welcome skeleton (`full`) |
| D11 | `Page / error` | 1 200 × 800 | Page-level error block, « Réessayer » focus-visible |
| D12 | `Card / tokens` | strip | Skeleton bars, accent border/fill/icon, link states (rest / hover / focus / pressed) with their token names, for the README map |

`ui` adds to `design/README.md` the token map (spacing 24 / 16 / 16, radius `moyen`, skeleton `--separateur`, accent
`--statut-attention` + `--statut-attention-fond`) and the WCAG AA table: `--statut-attention` icon on
`--statut-attention-fond` ≥ 3 : 1 (graphic), `--texte-secondaire` on `--surface` ≥ 4.5 : 1, `--primaire` link on
`--surface` and on `--statut-attention-fond`, `--ring` against both fills, in both themes. Mind that « Voir tout »
in `--primaire` sits on the warning tint in the accent state.

## 11. Open points for `lead` / `front`

1. New card size `full` (welcome only): one line in `DashboardCardDef`, `api-contract.md` and the registry's grid code.
2. `rem` in container queries (section 7): `front` verifies in WKWebView; the fallback is a CSS variable.
3. The focus rules in section 8 (move to « Réessayer » / the `h1` when a focused card changes under the user) are
   behaviours `front` implements in the chrome, not per card.
