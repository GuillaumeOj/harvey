# Kit UX: states, behaviour, keyboard, VoiceOver, copy (#41)

Input to `ui` (frames) and `front` (behaviour). Sources: `ux-brief.md`, `spec.md` (decisions 3, 6, 7, 8, 9, 10, 12, 14),
`api-contract.md`, `shell-ux.md` (#40, same conventions), SPEC §8.1, §9.2, §9.3, NFR-05, NFR-07. Everything is a decision
unless marked *proposal for ui* (a size or token `ui` may adjust once drawn). No spec decision is changed, except one
refinement of decision 6: `Échap` in the search field first clears its text and only then leaves the field (§1.9); the
only choice the spec left to `ux` and that moves is the toast hotkey (§3.4). A few **optional props** are added to the
contract (§9), all backward compatible.

## 0. Answers to the brief's open questions

| Question | Decision |
|----------|----------|
| Sort cycle | Click or `↩`/`Espace` on a sortable header: **not sorted → croissant → décroissant → back to the view's default sort**, then again. One sorted column at a time. Indicator: chevron up/down after the label, `aria-sort`; unsorted sortable columns show a faint chevron on hover and keyboard focus only. «Default» is `defaultSort` (or no explicit sort); returning to it deletes the persisted entry. §1.2. |
| Checkbox column | Present only when `selectable`. Column space (2.5 rem) is always reserved, so nothing shifts. Checkboxes are **hidden at rest** (Mac list feel) and shown on row hover, on the focused row, and **on every row as soon as one row is selected**. The header checkbox shows on header hover, on keyboard focus, and while a selection exists. Always in the accessibility tree and operable by `Espace`. §1.4. |
| Bulk bar | **Replaces the toolbar row in place** (same height, no layout shift, cross-fade 150 ms): « 3 sélectionnés », the page's actions, « Désélectionner ». Search and filters are hidden while it shows, their state is kept. Focus stays where it was. §1.5. |
| Toast access key | **`⌥⌘T`** (replaces Radix's `F8`: on a Mac `F8` is a media key unless `fn` is held, and `⌃⌥` collides with the VoiceOver modifier). One chord focuses the newest toast's *Annuler* directly. Listed in the shortcut help sheet. §3.4. |
| Dirty-modal close | **Ask only when the form is dirty.** A clean quick-create closes at once. A dirty one (`formState.isDirty`) asks « Abandonner la saisie ? » on `Échap`, « Annuler », the close button and a click outside. Never while submitting (close is ignored). §2.4. |
| Typed confirmation | **Case-insensitive, accent-insensitive**, leading/trailing spaces ignored, inner runs of spaces collapsed (same fold as the table search: `NFD`, marks removed, `fr` lower-case). Live: the button enables the moment it matches; no error text while typing. §4.3. |
| Required / optional | **Optional fields are marked « (facultatif) »** after the label; required fields carry no marker (and `aria-required`). If a form has no required field, every label says « (facultatif) ». §8.1. |
| Result count | **Shown**, right end of the toolbar: « 12 clients », « 1 client »; with a search or filter active: « 3 sur 12 clients ». Announced politely (debounced). §1.1. |

Also settled: row click opens the record (§1.4); row height is one fixed value, 2.75 rem (§1.3); truncated cells get a
tooltip after 600 ms (§1.8); nested modal confirm for a dirty form uses « Continuer la saisie » / « Abandonner » (never a
second « Annuler », which would be ambiguous).

Conventions as in #40: vouvoiement, plain, no exclamation marks, French typographic spacing (a non-breaking space,
U+00A0, before `:`, `?`, `!`, `;` and inside « »; the tables below show plain spaces, `front` writes U+00A0), `…` is
U+2026, apostrophe is `’`. Keys are flat and sorted in `fr.json`; plural pairs are `<key>.one` / `<key>.other`
(`tn`). `{chord}` is always filled with `formatChord` from the shortcut registry, never typed in a string. Frame sample
data is invented (no real person).

---

## 1. Data table

### 1.1 Anatomy and toolbar

Vertical stack, in DOM and visual order:

1. **Toolbar row** (or the bulk bar, §1.5): `search field` · `Filtrer` button · `Afficher les archivés` switch (only
   when `isArchived` is given) · flexible space · `result count`.
2. **Chips row**: only when at least one filter is active (§1.6). Wraps on several lines; never scrolls sideways.
3. **Grid**: sticky header row, then rows (virtual, native scroll). The header sticks to the top of the scroll area and
   has a bottom hairline; a soft shadow appears under it only once the list has scrolled.

Toolbar details:

- **Search field**: leading magnifier (decorative), placeholder `searchPlaceholder` or the default (« Rechercher dans la
  liste »), a `⌘F` keycap at the trailing edge while the field is empty and unfocused (hint, `aria-hidden`; real chord
  from `usePageFilter`'s registration), a clear button (×) while it holds text. Field flexes from 16 rem to 24 rem.
  Client mode filters as you type after 150 ms; server mode reports after 250 ms. Search is case- and accent-insensitive
  (spec decision 4).
- **Filtrer** button: icon + label. With *n* active filters: a count pill on the button; its accessible name says so
  (`table.filter.button.active.*`). Opens the filter popover (§1.6). Hidden when no `filters` are given.
- **Archived switch**: label on its right, off by default, not persisted.
- **Result count**: muted, tabular figures, `aria-live` is *not* on the element itself (it would chatter); the count is
  also written to the table's visually-hidden live region, debounced 400 ms, only after a user-caused change (search,
  filter, archived switch), never on mount. Wording: `itemNoun` if the page gives one (« client(s) »), else « résultat(s) ».
  Counts rows the user can see (after search, filters and the archived rule); the filtered form shows the total of rows
  *before* search and filters but *after* the archived rule: « 3 sur 12 clients ». In `server` mode the total is not
  known unless the page passes it: then only « 3 clients » is shown (no « sur »).
- Below 960 px of window width nothing reflows differently: the toolbar wraps its right group under the search field.

### 1.2 Header and sort

- Header cells are `columnheader`; a sortable one contains a single `<button>` (label + chevron). Not sortable: plain
  text. Header height 2.25 rem. Alignment follows the column (`end` for amounts, chevron on the label's inside edge).
- Cycle (client and server): `unsorted` → `asc` → `desc` → `default`. If the column *is* the default sort column, its
  cycle is `asc` ↔ `desc` only (default state = its default direction, a third click does nothing new, cycle is
  asc → desc → asc).
- Indicator: ▲/▼ chevron (`chevron-up`/`chevron-down` 14 px), header label in `foreground` when sorted, `muted-foreground`
  otherwise. `aria-sort="ascending"`/`"descending"` on the sorted `columnheader` only.
- Persisted per `viewId` (device-local, `ui.table_sorts`); filters, search and archived switch are not. The table does
  not paint its rows until the stored sort is read (it is in the settings cache from startup), so there is no visible
  flash from default order to stored order. `ui.table_sorts` holds the sorts of all views in one map, so a change
  re-reads the latest cached map at write time and replaces only its own `viewId` entry (never writes back a map read
  at mount, or two tables would overwrite each other).
- Strings are the page's `header` keys; the table adds only the live announcement (§1.9).

### 1.3 Rows

- **One fixed height: 2.75 rem** (44 px at 100 %) *(proposal for ui)*, single line, in rem so it grows with the root
  font size up to 200 %; content truncates with an ellipsis, never wraps (virtual rows need a stable height). Header
  2.25 rem. Cell padding 12 px horizontal.
- States (draw all): **rest**; **hover** (subtle tint); **selected** (accent tint, checkbox checked and visible);
  **keyboard-focused** (2 px inset ring, token `ring`, never removed; the ring is on the row, not the cell);
  **selected + focused** (tint + ring); **archived** (cells in `muted-foreground`, plus an « Archivé » pill after the
  first cell's content, outline only, never truncated and never colour-coded); **archived + selected / focused** combine;
  **disabled/locked** does not exist at row level (a page that cannot open a row simply omits `onOpenRow`).
- Hover over a row shows the pointer cursor only when `onOpenRow` is given.
- Zebra striping: none (hairline separators between rows instead).

### 1.4 Selection, opening and the checkbox column

- **A single click on a row opens it** (`onOpenRow`, called once: no `dblclick` handler, so a double-click does not
  open twice). A click that lands on an interactive element inside a cell (button, link, checkbox, input) does not open
  the row. Rationale: bulk selection is the exception, opening a client is the rule; a bulk bar that pops up on every
  click is noise. With no `onOpenRow`, a click only focuses the row.
- Selection is by the **checkbox** (click), by `Espace` on the focused row, by `⇧↑`/`⇧↓`, by `⌘A`, and by
  **modified clicks on the row body**: `⌘`-click toggles that row, `⇧`-click selects the range from the anchor row.
  Modified clicks never open the row. `⇧`-click on a checkbox also does the range.
- Header checkbox is **tri-state** (`aria-checked="mixed"` when some visible rows are selected); click or `Espace`:
  none/some → all visible rows, all → none. « Visible » means after search, filters and archived rule, in server mode
  all rows currently loaded. **Rows that a search, filter or the archived switch hides are removed from the
  selection** at that moment (`onSelectionChange` is called with the visible ids only), so the selection a page reads,
  the count in the bulk bar and what `bulkActions` receives are always the same set and a bulk action can never hit a
  row the user cannot see. If that empties the selection, the bulk bar leaves as in §1.5. In server mode the same rule
  applies when a new `rows` array no longer contains a selected id.
- Row checkboxes are not tab stops (`tabIndex=-1`); `Espace` on the row is the keyboard path.
- A table that is not `selectable` has no checkbox column, no `⌘A`, no `Espace`, no `⇧`-arrows.

### 1.5 Bulk action bar

- Enters when the selection goes from 0 to ≥ 1: **replaces the toolbar row** with a cross-fade (150 ms; reduced motion:
  instant). Leaves when the selection is emptied: toolbar returns, focus unchanged.
- Content, left to right: `table.selected.*` (« 3 sélectionnés », bold), the page's `bulkActions(ids)` (secondary
  small buttons; destructive ones are the page's responsibility and must confirm), flexible space, `Désélectionner`
  (ghost button). Also a region: `role="region"`, name « Actions sur la sélection ».
- The search field is not mounted while the bar shows, so `⌘F` (and `usePageFilter`) first **clears the selection**,
  then focuses the search field once the toolbar is back (the bar never leaves the user without a way to search).
- Focus is not moved when the bar appears (the user is in the list); `Tab` from the grid reaches the bar's buttons
  (it is placed before the grid in DOM order, so `⇧Tab` from the first row reaches it). `Échap` anywhere in the grid
  clears the selection.
- At most 4 actions fit; the page decides (overflow menu is the page's).

### 1.6 Filters, popover and chips

- **Popover** (anchored under « Filtrer », width 20 rem, max-height 24 rem, scrolls inside): title « Filtres » with a
  « Tout effacer » text button at its trailing edge (disabled when no filter is active); then **one section per filter,
  stacked**, in the order of `filters`. Each section has a legend (the filter's label) and a per-section « Effacer »
  link, shown when that filter is set. Filters apply **immediately** (no « Appliquer » button); the popover stays open
  until `Échap`, outside click, or the button is activated again.
  - `select`: radio group, first option « Tous » (= cleared), then the options. Options with a `color` show the
    colour chip like `StatusBadge` does.
  - `multi_select`: checkbox list, nothing checked = cleared.
  - `date_range`: two text fields « Du » and « Au » (`jj/mm/aaaa`, the date parser of the form kit, parsed on blur;
    empty = open-ended), then **five quick ranges** as small buttons: « Aujourd’hui », « 7 derniers jours »,
    « 30 derniers jours », « Ce mois-ci », « Cette année » (week and month rules from `format.ts`, today = local date).
    Inverted range (from after to): the filter is not applied and `table.filter.range_inverted` shows under the fields.
  - `boolean`: radio group « Tous » / « Oui » / « Non » (`Tous` = cleared; `false` is a real value).
- **Chips row** (below the toolbar, only with active filters). One chip per active filter, in `filters` order. A chip is
  a button group: body (opens the popover scrolled to that section, focus on its first control) + « × » (removes it).
  Reading:
  - values: « Statut : Actif, Inactif »; more than 2 values: « Statut : Actif, Inactif +2 » (all values in the tooltip
    and in the accessible name);
  - date range: « Créé : 01/01/2026 → 31/03/2026 »; open-ended: « Créé : depuis le 01/01/2026 », « Créé : jusqu’au
    31/03/2026 »;
  - boolean: « Étiquette : Oui ».
  - A « Tout effacer » text button ends the row when there are **two or more** chips. It clears filters, not search
    and not the archived switch.
- A removed chip returns focus to the « Filtrer » button; `Tout effacer` likewise.

### 1.7 Slots and body states

| State | What shows |
|-------|-----------|
| `loading` | Toolbar visible but search, filter and switch are `aria-disabled` and dimmed; header visible (not sortable); **skeleton rows** filling the viewport (up to 10, same row height, cell-shaped bars of varying width, a slow 1.2 s shimmer; reduced motion: static). Grid gets `aria-busy="true"`; a visually hidden « Chargement… » is announced once. |
| `ready`, rows | The grid. |
| `ready`, no `empty` given | The compact « Aucun résultat » block is not used for « no data at all »: the table shows the grid header with a muted « Aucun élément » body line (`table.empty.none`), so a page that forgot `empty` never renders a blank area. In `server` mode with no row, no search and no filter, but `showArchived` off, a page that knows archived rows exist passes `empty` itself (the table cannot tell). |
| `ready`, **no data at all** (`rows` empty, no search/filter active, archived rule irrelevant) | The page's `empty` node (an `EmptyState`) fills the body; **toolbar, chips and header are not drawn** (no dead controls). |
| `ready`, **nothing matches** search/filters | Toolbar and header stay; body shows a compact empty block (no illustration): « Aucun résultat », a line, and the action: « Effacer la recherche » (search only) or « Effacer les filtres » (any filter; it clears the search too). Focus moves to the search field after the action. |
| `ready`, **everything is archived** and the switch is off | Same compact block: « Aucun élément actif », line, action « Afficher les archivés » (turns the switch on). |
| `error` | Toolbar disabled as in loading, body shows the error block: icon (alert), « Impossible de charger la liste », optional detail (the page can pass `formatAppError` text through `error` slot content, see §9), button « Réessayer » (calls `onRetry`; absent without `onRetry`). `role="alert"`. |

### 1.8 Long content

Cells truncate (`text-overflow: ellipsis`, one line). Only a cell that **actually overflows** (measured on hover/focus,
not always on) gets a tooltip with the full text:

- Hover: after **600 ms** (longer than #40's 400 ms because the pointer sweeps across many cells), anchored below the
  cell, same tooltip component as #40; it closes on leave or scroll.
- Keyboard: when a row takes focus and has truncated cells, a tooltip shows after 400 ms under the row's **first
  truncated cell**; if several cells are truncated it lists « Colonne : texte » lines (max 3). It closes on any arrow
  key. Screen readers always read the full text from the DOM; the tooltip is not their path (`aria-describedby` is not
  used).

### 1.9 Keyboard map (confirms spec decision 6, with three precisions)

| Key | Where | Effect |
|-----|-------|--------|
| `⌘F` | anywhere on the page | focus the table search field (via `usePageFilter`), select its text |
| `↓` | in search field | move to the first row (or the last-focused row) |
| `Échap` | in search field | clears the text if any; if already empty, moves focus to the grid (last-focused row) |
| `Tab` | page | one tab stop each: search, Filtrer, chips (body, ×), archived switch, [bulk bar buttons], each sortable header button, then **the grid as a single stop** (roving row), then whatever follows the table |
| `↑` / `↓` | grid | move focus to previous / next row (no wrap) |
| `⇧↑` / `⇧↓` | grid, `selectable` | extend the selection from the anchor |
| `Début` / `Fin` | grid | first / last row |
| `⇞` / `⇟` | grid | one visible page up / down (rows visible − 1) |
| `↩` | grid | `onOpenRow(row)` |
| `Espace` | grid, `selectable` | toggle the focused row; prevents scroll |
| `⌘A` | grid, `selectable` | select all visible rows |
| `Échap` | grid | clear the selection if any; otherwise nothing (focus stays) |
| `↩` / `Espace` | header sort button | cycle the sort |
| `→` | focused row, with interactive content in cells | move focus to the first interactive element of the row; `←` or `Échap` returns to the row *(precision 1)* |
| `Tab` | inside a row | interactive content of a cell is tabbable only **inside the focused row** (others are `tabIndex=-1`); `⇧Tab` goes back to the row *(precision 2)* |
| `⌘`-click / `⇧`-click | row body | toggle / range selection, no opening *(precision 3)* |

`Échap` order in the grid (spec): selection first, then the search field only when focus was in it. `⌘↩` is not used by
the table. While a modal is open, table chords are suspended by the `modal` scope (#40).

### 1.10 VoiceOver

Grid is `role="grid"` named by `label` (« Clients »), `aria-rowcount` = total rows + header, `aria-multiselectable` when
selectable. VoiceOver reads, on landing in the grid: « Clients, tableau, 13 lignes, 5 colonnes ». On a row (a row is
focused, cells read in order): « Ligne 3 sur 13, Cabinet Delmas, Société, Actif, Droit des sociétés, il y a 2 jours,
sélectionné ». Details:

- Selection state is `aria-selected` on the row (when selectable); VoiceOver says « sélectionné ». The checkbox, if
  reached, is named by `aria-labelledby` = its own label + the first cell: « Sélectionner Cabinet Delmas ».
- An archived row has a visually hidden « Archivé : » prefix in its first cell (the visible pill is `aria-hidden`).
- Headers: « Nom, trié par ordre croissant, bouton » (native from `aria-sort` + button).
- **Live region** (`aria-live="polite"`, visually hidden, one per table), messages in this order of importance, each
  replacing the previous: sort change « Trié par Nom, ordre croissant » / « Tri par défaut rétabli »; selection
  « 3 sélectionnés » / « Sélection effacée »; count after search/filter « 3 sur 12 clients »; loading « Chargement… ».
- Skeleton rows are `aria-hidden`. The popover is a dialog (`role="dialog"`, name « Filtres »); chip buttons have full
  accessible names (§1.11). Tooltips are never the only carrier of information.

### 1.11 Copy: table

| Key | French |
|-----|--------|
| `table.search.placeholder` | Rechercher dans la liste |
| `table.search.label` | Rechercher dans la liste |
| `table.search.clear` | Effacer la recherche |
| `table.filter.button` | Filtrer |
| `table.filter.button.active.one` | Filtrer, {count} filtre actif |
| `table.filter.button.active.other` | Filtrer, {count} filtres actifs |
| `table.filter.title` | Filtres |
| `table.filter.clear_all` | Tout effacer |
| `table.filter.clear_one` | Effacer |
| `table.filter.all` | Tous |
| `table.filter.yes` | Oui |
| `table.filter.no` | Non |
| `table.filter.from` | Du |
| `table.filter.to` | Au |
| `table.filter.range.today` | Aujourd’hui |
| `table.filter.range.last_7_days` | 7 derniers jours |
| `table.filter.range.last_30_days` | 30 derniers jours |
| `table.filter.range.this_month` | Ce mois-ci |
| `table.filter.range.this_year` | Cette année |
| `table.filter.range_inverted` | La date de début doit précéder la date de fin. |
| `table.filter.chip.values` | {label} : {values} |
| `table.filter.chip.more` | +{count} |
| `table.filter.chip.range` | {label} : {from} → {to} |
| `table.filter.chip.since` | {label} : depuis le {from} |
| `table.filter.chip.until` | {label} : jusqu’au {to} |
| `table.filter.chip.edit` | Modifier le filtre {label} |
| `table.filter.chip.remove` | Retirer le filtre {label} |
| `table.archived.show` | Afficher les archivés |
| `table.archived.badge` | Archivé |
| `table.archived.sr_prefix` | Archivé : |
| `table.count` | {count} {noun} |
| `table.count.filtered` | {count} sur {total} {noun} |
| `table.count.noun.one` | résultat |
| `table.count.noun.other` | résultats |
| `table.select.all` | Tout sélectionner |
| `table.select.none` | Tout désélectionner |
| `table.select.row` | Sélectionner |
| `table.selected.one` | {count} sélectionné |
| `table.selected.other` | {count} sélectionnés |
| `table.selected.cleared` | Sélection effacée |
| `table.selection.clear` | Désélectionner |
| `table.bulk.label` | Actions sur la sélection |
| `table.sort.asc` | Trié par {column}, ordre croissant |
| `table.sort.desc` | Trié par {column}, ordre décroissant |
| `table.sort.default` | Tri par défaut rétabli |
| `table.loading` | Chargement… |
| `table.error.title` | Impossible de charger la liste |
| `table.error.retry` | Réessayer |
| `table.empty.filtered.title` | Aucun résultat |
| `table.empty.filtered.text` | Aucun élément ne correspond à votre recherche ou à vos filtres. |
| `table.empty.filtered.clear_search` | Effacer la recherche |
| `table.empty.filtered.clear_filters` | Effacer les filtres |
| `table.empty.archived.title` | Aucun élément actif |
| `table.empty.archived.text` | Les éléments archivés sont masqués. |
| `table.empty.none` | Aucun élément |
| `table.tooltip.column_line` | {column} : {text} |

`table.count` and `table.count.filtered` take `noun` already plural-resolved with `tn`, on the **total** in the
filtered form (« 1 sur 12 clients », « 0 sur 1 client ») and on the count otherwise (`table.count.noun.*` unless
the page passes `itemNoun`, e.g. `clients.noun.one` → « client », `.other` → « clients »; the page owns those keys).

---

## 2. Quick-create modal

### 2.1 Shell and layout

- Centered dialog, **30 rem wide** (max 90 % of the window, never under 20 rem), vertical max 85 % of the window with
  the body scrolling inside (header and footer stay). Scrim dims the app. Entrance: fade + 4 px rise, 150 ms
  (`--duree`); reduced motion: instant.
- **Header**: title (`h2`, the page's `title` key, e.g. « Nouveau client »), close button (×) at the trailing edge.
- **Body**: optional server-error banner (§2.3), then the page's fields stacked, 16 px gap. Single column.
- **Footer**: hairline above. Leading side: keyboard hints (muted, `aria-hidden`): **keycap** `↩` « Créer » and `Échap`
  « Fermer »; when the focus is in a multi-line field the first hint becomes `⌘↩` « Créer ». Trailing side:
  « Annuler » (secondary) then « Créer » (primary). `submitLabel` replaces « Créer ».
- The « + » menu entry that opens it is the registry's `labelKey` (#40); the modal title is the page's.

### 2.2 States

| State | Behaviour |
|-------|-----------|
| **Empty** | Fields at their defaults (preselected default ref values count as defaults, not as edits). Focus on the first field. « Créer » enabled (the form validates on submit, never by greying the button). |
| **Filled** | As typed; dirty. |
| **Validation errors** | Validation happens on submit, then re-validates a field on change. Unparsable typed drafts (date, money…) error on blur (spec decision 9). On a failed submit: field errors shown, **focus moves to the first invalid field** (DOM order), and the live region says « 2 champs à corriger ». The modal does not shake or scroll away. |
| **Submitting** | « Créer » shows a spinner and « Création… » (`aria-busy`); the form is locked (inputs read-only and dimmed, **focus stays where it was**, nothing becomes `disabled` so focus is not lost); « Annuler » and × are `aria-disabled` (dimmed, not `disabled`, so a focused one keeps focus; activating them does nothing); **`Échap`, outside click, `↩` and `⌘↩` do nothing** (the command is in flight; closing would orphan the result, and a second submit would create the record twice). |
| **Server error** | Banner at the top of the body (`role="alert"`, error icon + text from `formatAppError`, e.g. « L’enregistrement a échoué. Réessayez. »); form unlocked with its values kept; focus returns to the « Créer » button. The banner clears at the next submit. A `validation` error mapped to a field (`mapAppErrorToForm`) shows no banner: the field error and focus are enough. |
| **Success** | Modal closes (page's `onOpenChange(false)` after `onSubmit` resolves); focus returns to the element that opened it (the « + » button or the row action), unless the page opens the new record (then focus follows its `h1`, like #40 navigation). The page shows its own success toast (« Client créé »). |

### 2.3 Focus order

Opening: focus on the first field (`autoFocus` of the first control, else the first focusable). Tab order: fields in
document order → « Annuler » → « Créer » → close (×) (× is last in DOM although it sits top-right, so Tab doesn't open
on a dismiss button). `Tab` wraps inside (trap). `⇧Tab` from the first field reaches ×. Closing returns focus to the
opener.

### 2.4 Closing with unsaved input

- **Clean form** (`!isDirty`): `Échap`, « Annuler », × and outside click close immediately.
- **Dirty form**: all four routes open a small confirm dialog **above** the modal (ConfirmDialog, neutral tone, §4):
  title « Abandonner la saisie ? », text « Les informations saisies ne seront pas enregistrées. », buttons
  « Continuer la saisie » (initial focus, returns to the form) and « Abandonner » (closes the modal, drops the values).
  `Échap` inside that dialog = « Continuer la saisie ». Rationale: nothing is autosaved until « Créer »; a stray `Échap`
  after a long note must not throw it away, but a clean quick-create stays frictionless.
- Never while `submitting` (§2.2). After a server error the form is dirty, so the same rule applies.

### 2.5 Keyboard map

| Key | Effect |
|-----|--------|
| `↩` in a single-line field | submit (does nothing while a `Select`/popover is open: it picks the option) |
| `↩` in a multi-line field / rich-text slot | newline |
| `⌘↩` anywhere in the modal | submit |
| `Échap` | close (with §2.4 rule); while a select/popover inside is open, closes that first |
| `Tab` / `⇧Tab` | next / previous, trapped |

Page shortcuts, `⌘N` and the table's chords are suspended while open (scope `modal`, `useModalOpen`, #40). Only one
quick-create at a time; `openQuickCreate` while another is open does nothing.

### 2.6 VoiceOver

Dialog `role="dialog"`, `aria-modal="true"`, named by the title: « Nouveau client, fenêtre de dialogue ». The title is
read, then focus lands on the first field: « Nom, obligatoire, champ de saisie ». Errors: after a failed submit the
live region announces « 2 champs à corriger », then focus reads the first invalid field: « Nom, obligatoire, non
valide, Erreur : ce champ est obligatoire ». Banner is `role="alert"`. Hints in the footer are `aria-hidden`; the « Créer »
button carries `aria-keyshortcuts="Meta+Enter"`.

### 2.7 Copy: quick-create

| Key | French |
|-----|--------|
| `quick_create.cancel` | Annuler |
| `quick_create.submit` | Créer |
| `quick_create.submitting` | Création… |
| `quick_create.close` | Fermer |
| `quick_create.hint.submit` | Créer |
| `quick_create.hint.close` | Fermer |
| `quick_create.discard.title` | Abandonner la saisie ? |
| `quick_create.discard.text` | Les informations saisies ne seront pas enregistrées. |
| `quick_create.discard.keep` | Continuer la saisie |
| `quick_create.discard.confirm` | Abandonner |

(`quick_create.label` « Nouveau » and `quick_create.empty` already exist from #40. The title of each real modal is the
page's key, e.g. `clients.new.title` « Nouveau client ».)

**Sample « Nouveau client » (frame content, not catalog):** Nom (required, `TextField`), Type (`RadioGroupField`
horizontal: Personne · Société), Domaine (`RefValuePicker`), Statut (`RefValuePicker`, `preselectDefault`),
Adresse e-mail (facultatif), Note (`RichTextSlot`, facultatif). Draw: empty, filled, errors (« Nom » required + invalid
e-mail), submitting, server error, discard confirm.

---

## 3. Toasts

### 3.1 Anatomy and position

- **Top-right of the content area**, 16 px from the toolbar's bottom edge and the window's right edge, so they never
  cover the sidebar or the traffic lights; stacked downward, **newest on top** (it pushes older ones down), 8 px gap.
  Width 22.5 rem (max 90 % of window). *(Mac notifications live top-right too.)*
- Parts: type icon (check / alert / info, distinct **shapes**, not colour alone), message (wraps, up to 4 lines, never
  truncated), optional **Annuler** text button (primary tone), close button (×; visible on hover and on keyboard
  focus of the toast, **always visible on errors**).
- Durations: success and info 4 s, error 8 s (then closes; an error toast can always be reopened by repeating the
  action, it is never the only copy of the message), `toastUndo` 8 s default.
- Entrance: slide 12 px from the right + fade, 150 ms; exit fade 100 ms. Reduced motion: instant in/out.

### 3.2 Countdown (only on `toastUndo`)

A **2 px bar along the toast's bottom edge**, full width at the start, shrinking right-to-left linearly over
`durationMs`. It pauses (frozen) while the toast is hovered or focused and while the window is in the background (the
remaining time is kept). **Reduced motion:** no moving bar; instead a small muted text on the Annuler's leading side,
« 5 s », updated once a second (`aria-hidden`; the number only is visual). Plain success/info/error toasts have no bar.

### 3.3 Stacking and lifetime

At most 3 visible. A fourth evicts the **oldest non-undo toast first**; if all three are undo toasts, the oldest one is
dismissed and its undo window ends silently (its action stays done). A toast whose timer ends closes in place; the
others slide up. Identical messages within 1 s are collapsed into one (counter not shown), **for `success`, `error`
and `info` toasts only**: a `toastUndo` is never collapsed, because each one carries its own `onUndo` (two archives
with the same generic message must both stay undoable).

### 3.4 Keyboard access

- **Chord `⌥⌘T`** (Radix viewport hotkey `["altKey", "metaKey", "KeyT"]`), registered in the shortcut help sheet as
  « Aller aux notifications » (group « Général »). `F8` is dropped as default because it is a media key on a Mac
  keyboard. The chord works from anywhere, **including inside a modal** (a toast raised as a modal closes is the
  typical case); toasts stay above the scrim. `front` must therefore: add a `toasts` id to `ShortcutId` /
  `SHORTCUTS` (`Alt+Mod+T`, `allowInEditable: true`, group `general`) and to `OPEN_IN_MODAL` in
  `ui/src/app/shortcuts.ts` (otherwise the registry swallows the chord while a modal is open, or in a text field),
  render the viewport outside the modal's `aria-hidden` / pointer-events lock (it is a sibling of the app root, with
  `pointer-events: auto`), and let the toast take focus even though the modal's focus trap is active (the trap must
  allow the toast viewport).
- It focuses the **newest toast's first action** (Annuler if it has one, else its close button) in one step; `Tab` /
  `⇧Tab` walk the other toasts and their buttons; `↩`/`Espace` activate; **`Échap` dismisses the focused toast** and
  returns focus to the element that had it before the chord (if still in the DOM, else the page `h1`). With no toast
  visible the chord does nothing.
- The viewport is a `region` named « Notifications (⌥⌘T pour y aller) » (`toast.region`, chord filled in).
- Hovering or focusing a toast pauses its timer for all toasts of the stack.

### 3.5 *Annuler* outcomes

- One activation (click, `↩`, `Espace`) calls `onUndo` **once**, the toast closes at once and the button can't
  fire again.
- Success: an info toast « Action annulée » (4 s), or the caller's `undoneMessage` (« Archivage annulé »). Needed
  because the restored row may be off-screen and VoiceOver users otherwise get no confirmation.
- `onUndo` rejects: error toast « L’annulation a échoué. » followed, when the rejection is an `AppError`, by its
  `formatAppError` text on the next line.
- A toast never holds the only way to do something (spec): archiving stays reachable from the record.

### 3.6 VoiceOver

Toasts live in an `aria-live="polite"` region (errors too, so they do not interrupt). The announcement is the message;
for an undo toast: « Client archivé. Pour annuler : ⌥⌘T. » (the chord from the registry). Focused on Annuler:
« Annuler, bouton ». Close: « Fermer la notification, bouton ». After Annuler: « Action annulée » / « Archivage
annulé ». The countdown (bar or seconds) is `aria-hidden`.

### 3.7 Copy: toasts

| Key | French |
|-----|--------|
| `toast.region` | Notifications ({chord} pour y aller) |
| `toast.close` | Fermer la notification |
| `toast.undo` | Annuler |
| `toast.undo.announce` | {message}. Pour annuler : {chord}. |
| `toast.undo.seconds` | {seconds} s |
| `toast.undone` | Action annulée |
| `toast.undo.failed` | L’annulation a échoué. |
| `shortcuts.toasts` | Aller aux notifications |

Frame content (page strings, not catalog): « Client créé », « Client archivé » + Annuler + bar, « L’enregistrement a
échoué. Réessayez. », « Les modifications ont été synchronisées » (info), three stacked, reduced-motion variant.

---

## 4. Confirmation dialog (destructive)

### 4.1 Layout and states

Alert dialog (`role="alertdialog"`), **26 rem** wide, centered, scrim. Title (`h2`, page string, a question: « Supprimer
ce client ? »), consequences text (what is lost and that it **cannot be undone**; page string, may be a short list),
footer with « Annuler » (secondary, leading in the pair) and the destructive button (page `confirmLabel`, e.g.
« Supprimer définitivement », destructive token), right-aligned, `Annuler` left of it (Mac order: cancel, then action).

| State | Behaviour |
|-------|-----------|
| Default | Initial focus on **« Annuler »**; `↩` therefore cancels. |
| Busy (`onConfirm` pending) | Destructive button shows a spinner, `aria-busy`; both buttons inert; **`Échap` and outside click ignored**; label unchanged. |
| Error (`onConfirm` rejects) | Dialog stays open; an inline `role="alert"` message under the consequences (`formatAppError` text); buttons active again, focus goes back to « Annuler ». |
| Success | Closes; focus returns to the opener, or the page `h1` if the opener is gone. |

Outside click and `Échap` cancel (not while busy). Optional props (§9): `cancelLabel` and `tone="neutral"` (the
non-destructive « Abandonner la saisie ? » of §2.4 uses « Continuer la saisie » as cancel and a neutral primary button).

### 4.2 Keyboard and VoiceOver

`Tab`/`⇧Tab` trapped between « Annuler » and the destructive button (plus the field in the typed variant); `Échap`
cancels. VoiceOver: « Supprimer ce client ?, alerte » then the consequences are read as the description
(`aria-describedby`); focus on « Annuler, bouton ».

### 4.3 Typed-confirmation variant (`confirmText`)

- Adds, between the consequences and the footer, a label « Saisissez « {text} » pour confirmer » and a text field
  (placeholder: none, `autocomplete="off"`, spell-check off). Pasting is allowed. **Initial focus is on this field** (not
  « Annuler »): typing is harmless while the button is disabled.
- **Match rule:** input and expected text are both trimmed, runs of spaces collapsed to one, then compared
  case-insensitively and accent-insensitively (`NFD`, combining marks removed, `fr` lower-case). So « societe durand »
  confirms « Société Durand ». Rationale: the point is a deliberate act, not typo exactness.
- The destructive button is `disabled` until it matches and becomes enabled the instant it does (no blur needed).
  There is no error text while typing. `↩` in the field confirms **only** when matched. VoiceOver is told when it
  becomes enabled (« Bouton Supprimer définitivement disponible », polite).
- The field is cleared on each opening.

### 4.4 Copy: confirm

| Key | French |
|-----|--------|
| `confirm.cancel` | Annuler |
| `confirm.delete_forever` | Supprimer définitivement |
| `confirm.busy` | En cours… |
| `confirm.typed.label` | Saisissez « {text} » pour confirmer |
| `confirm.typed.ready` | Le bouton « {label} » est disponible. |

Sample frame content: title « Supprimer ce client ? », consequences « Le client « Société Durand » et ses coordonnées
seront supprimés définitivement. Cette action est irréversible. », typed variant for « Société Durand ».

---

## 5. Empty states

Anatomy (§8.1, minimal line style): illustration (single colour line, 8 rem square *(proposal for ui)*, `aria-hidden`,
decorative), title (`h2`), one line of text (muted, max 2 lines, max 28 rem wide), the primary action (button), all
centered in the body, vertically a little above centre. No secondary action, no « ⌘N » hint repeated. No automatic
focus. The « Bientôt disponible » placeholder (#40, keys `page.placeholder.*` unchanged) uses the same component with
**no illustration** and no action. VoiceOver reads title, text, then « {action}, bouton ».

| Illustration | Key prefix | Title | Text | Action |
|--------------|-----------|-------|------|--------|
| clients | `empty.clients` | Aucun client pour le moment | Les personnes et les sociétés pour lesquelles vous travaillez apparaîtront ici. | Nouveau client |
| prospects | `empty.prospects` | Aucun prospect pour le moment | Suivez ici les contacts qui ne sont pas encore clients. | Nouveau prospect |
| personnes | `empty.personnes` | Aucune personne pour le moment | Les personnes de votre carnet d’adresses apparaîtront ici. | Nouvelle personne |
| societes | `empty.societes` | Aucune société pour le moment | Les sociétés et les organisations de votre carnet d’adresses apparaîtront ici. | Nouvelle société |
| dossiers | `empty.dossiers` | Aucun dossier pour le moment | Ouvrez un dossier pour regrouper les parties, le temps passé et les échanges d’une affaire. | Nouveau dossier |
| temps | `empty.temps` | Aucun temps saisi | Le temps passé sur vos dossiers sera listé ici, jour après jour. | Saisir du temps |
| facturation | `empty.facturation` | Aucune facture pour le moment | Vos factures et leur état de paiement apparaîtront ici. | Nouvelle facture |
| agenda | `empty.agenda` | Aucun événement à venir | Vos rendez-vous et vos échéances apparaîtront ici. | Nouvel événement |
| recherche | `empty.recherche` | Aucun résultat pour « {query} » | Vérifiez l’orthographe ou essayez d’autres mots. | Effacer la recherche |

Keys per row: `<prefix>.title`, `<prefix>.text`, `<prefix>.action`. `{query}` is truncated to 40 characters with `…`.
The `recherche` state is for the global search (#82) and any page-level search, not the table's compact « Aucun
résultat » block (§1.7), which has no illustration and its own keys. Pages that cannot create (read-only, no
permission) simply omit `action`.

---

## 6. Form kit

### 6.1 Field frame

- **Vertical**: label above, 4 px gap, control, then help text (muted, 13 px), then error text (destructive tone, with
  an alert icon so it is not colour alone). Help and error both stay visible when both exist (error after help).
- **Label** 14 px medium; **« (facultatif) »** in muted regular weight right after it for optional fields; required
  fields carry no marker (the quick-create forms are mostly required fields, so the exception is the one marked); the
  control gets `aria-required="true"`. `Field.required` defaults to **false**, so optionality is explicit in code.
- Control height 2.25 rem (36 px at 100 %); radius and focus ring from the brand tokens; error state: destructive
  border + `aria-invalid="true"` + `aria-describedby` = help id + error id.
- Visually hidden prefix « Erreur : » in the error element, so VoiceOver reads « Erreur : ce champ est obligatoire »
  (the message itself starts lower-case after the prefix only in speech; on screen it is a sentence).
- **Disabled**: 50 % opacity, not focusable, not submitted. **Read-only** (`readOnly`, §9): no border, muted
  background, text at full contrast, focusable and selectable, `aria-readonly`.
- Validation timing: on submit, then on change; unparsable text drafts on blur (spec 9). The error clears as soon as
  the draft parses.
- Label is a real `<label for>`; clicking it focuses the control.

### 6.2 Field types

| Field | Look and behaviour |
|-------|--------------------|
| `TextField` | Single line. With `maxLength`: from 80 % of the limit a muted « 83 / 100 » counter shows at the trailing edge of the help line; typing past the limit is blocked and the error « Ce champ ne peut pas dépasser 100 caractères. » shows on blur/submit if a longer value is pasted. Whitespace trimmed on blur. |
| `RichTextSlot` | **Placeholder frame only** (the editor is #50): a bordered area, min height 7.5 rem, label above, the page's editor inside; in frames show a muted « Éditeur de texte » stand-in. Same label/help/error wiring (`id`, `aria-describedby` passed to `render`). Multi-line, so `↩` is a newline and the modal hint switches to `⌘↩`. |
| `SelectField` | Radix select: trigger shows the value or the placeholder « Choisir… », chevron; popover list, `↑↓` + type-ahead, `↩`/`Espace` choose, `Échap` closes. Empty options: disabled trigger and the text « Aucune option disponible. » |
| `RefValuePicker` | Select whose trigger and items show a **colour chip** (dot in `--liste-<c>`, same chip as `StatusBadge`) + label. Inactive values are hidden from the list unless current; the current inactive value shows with « désactivé » in muted italics after the label and stays selected but is not offered again once changed away. `preselectDefault` picks the `is_default` value only for a new record. |
| `DateField` | Text input, placeholder « jj/mm/aaaa », `inputmode="numeric"`, help default « Exemple : 25/03/2026 » (page may override); parsed on blur, reformatted to `jj/mm/aaaa` (zero-padded). No calendar button (spec 15). Empty = null when optional. |
| `TimeField` | Text input, placeholder « hh:mm », 24 h; accepts `14:05`, `14h05`, `14h`; reformatted to `14:05` on blur. |
| `MoneyField` | Text input, **right-aligned, tabular figures** (same sans family; no mono), a fixed non-editable `€` suffix inside the trailing edge, placeholder « 0,00 »; on blur reformatted to `1 234,56` (NNBSP groups as `formatMoney` prints them, but without its trailing « € »: `front` adds a `formatMoneyInput` next to it in `format.ts`, since `formatMoney` always appends the symbol). A pasted « 1 234,56 € » is accepted. |
| `DurationField` | Text input, placeholder « 1h30 », right-aligned like money, help default « Heures et minutes, par exemple 1h30. »; on blur reformatted like `formatDuration` (« 1 h 30 »). A bare number is minutes. |
| `ToggleField` | Switch with the label **to its right** on one line (the whole row is the label's click target); help under the label; `role="switch"`, `↩`/`Espace` toggle. No required/optional marker (always has a value). |
| `RadioGroupField` | `fieldset` with a `legend` (the label, same optional marker); options vertical by default, `orientation="horizontal"` for short ones (§9); `Tab` enters the group at the checked option (or the first), `↑↓`/`←→` move and select, `Espace` selects. |

### 6.3 Parser rejections (every message, with its trigger)

The parsers return the `MessageKey`; each is shown under the field on blur/submit.

| Key | Trigger | French |
|-----|---------|--------|
| `form.money.invalid` | not a number (« abc ») | Saisissez un montant, par exemple 1 234,56. |
| `form.money.ambiguous` | « 1.234 », « 1.234,56 », several separators | Montant ambigu : séparez les centimes par une virgule, par exemple 1 234,56. |
| `form.money.decimals` | more than two decimals | Deux décimales au maximum. |
| `form.money.negative` | « - » when `allowNegative` is false | Un montant négatif n’est pas accepté ici. |
| `form.money.too_large` | more than 13 integer digits | Ce montant est trop élevé. |
| `form.date.invalid` | not `j/m/aaaa` | Saisissez une date au format jj/mm/aaaa. |
| `form.date.impossible` | 31/02/2026, 29/02/2025 | Cette date n’existe pas. |
| `form.date.year_four_digits` | two-digit year | Saisissez l’année sur quatre chiffres. |
| `form.date.year_range` | outside 1900–2199 | L’année doit être comprise entre 1900 et 2199. |
| `form.time.invalid` | not `HH:MM` / `14h05` / `14h` | Saisissez une heure au format hh:mm, par exemple 14:05. |
| `form.time.out_of_range` | 24:00, 12:75 | L’heure doit être comprise entre 00:00 et 23:59. |
| `form.duration.invalid` | not a duration | Saisissez une durée, par exemple 1h30. |
| `form.duration.minutes_over_59` | « 1h75 » | Les minutes doivent être comprises entre 0 et 59. |
| `form.duration.decimals` | « 1,5 », « 1.5h » | Saisissez des minutes entières, par exemple 1h30 plutôt que 1,5 h. |

### 6.4 Generic form copy

| Key | French |
|-----|--------|
| `form.required` | Ce champ est obligatoire. |
| `form.too_long` | Ce champ ne peut pas dépasser {max} caractères. |
| `form.optional` | (facultatif) |
| `form.error_prefix` | Erreur : |
| `form.inactive` | désactivé |
| `form.select.placeholder` | Choisir… |
| `form.select.empty` | Aucune option disponible. |
| `form.date.placeholder` | jj/mm/aaaa |
| `form.date.hint` | Exemple : 25/03/2026 |
| `form.time.placeholder` | hh:mm |
| `form.money.placeholder` | 0,00 |
| `form.money.currency` | € |
| `form.duration.placeholder` | 1h30 |
| `form.duration.hint` | Heures et minutes, par exemple 1h30. |
| `form.counter` | {count} / {max} |
| `form.email.invalid` | Saisissez une adresse e-mail valide. |
| `form.errors_summary.one` | {count} champ à corriger |
| `form.errors_summary.other` | {count} champs à corriger |
| `form.richtext.placeholder` | Éditeur de texte |

### 6.5 Server validation messages (`validation.*`)

`mapAppErrorToForm` sets `validation.<key>` on the field. The Rust keys that exist today are inconsistent: some are
bare (`amount.overflow`, `ref.wrong_list`), some already carry the prefix (`validation.required`). **Rule for front:**
use `validation.<key>` when the key is bare and the key itself when it already starts with `validation.`; unknown keys
fall back to `error.validation`.

| Key | French |
|-----|--------|
| `validation.required` | Ce champ est obligatoire. |
| `validation.name` | Ce nom n’est pas valide. |
| `validation.check` | Cette valeur n’est pas valide. |
| `validation.range` | Cette valeur est hors des limites autorisées. |
| `validation.too_big` | Cette valeur est trop longue. |
| `validation.reference_missing` | Cette valeur n’existe plus. Choisissez-en une autre. |
| `validation.amount.overflow` | Ce montant est trop élevé. |
| `validation.ref.wrong_list` | Cette valeur n’est pas disponible pour ce champ. |
| `validation.ref.in_use` | Cette valeur est utilisée et ne peut pas être supprimée. |

---

## 7. Status badge

- **Pill**, text always present (colour never the only carrier). Fill `--liste-<c>-fond`, text and 1 px border
  `--liste-<c>`; ten colours, light and dark (`ui` checks AA contrast for each pair in both themes).
- **Table size**: height 1.375 rem, 12 px medium text, 8 px horizontal padding, one line, truncates at 14 rem.
  **Detail-header size**: 1.75 rem, 14 px medium, 12 px padding. The picker's chip is a 8 px dot + label, no pill.
- **Inactive** (`inactive`): dashed border, desaturated fill (`muted`), text unchanged; in the table size the
  « désactivé » marker is **visually hidden** (read by VoiceOver: « Actif, désactivé »), in the detail size and in the
  picker it is visible (« Actif · désactivé », muted, after the label). Draw: ten colours × (table, detail) × (active,
  inactive), light and dark.
- Not interactive; no tooltip. VoiceOver reads the label.

---

## 8. Cross-cutting

### 8.1 Required vs optional (decision)

Optional fields say « (facultatif) » after the label; required fields have no marker. Rationale: in Harvey's quick-create
forms most fields are required, so marking the exception reads cleaner than asterisks that need a legend; the word is
read as plain text by VoiceOver; and `aria-required` is set on required controls. If a form has no required field every
label says « (facultatif) », which is redundant but honest; pages with only optional fields should still set
`required` on the real ones.

### 8.2 Reduced motion, themes, larger text

- **Reduced motion** (`--duree` to 0): modal and dialog entrances, bulk bar cross-fade, toast slide, popover fade are
  instant; skeleton shimmer is static; toast countdown becomes the once-a-second « 5 s » text (§3.2). State changes
  still show (selected tint, focus ring, sort chevron).
- **Light/dark**: all tints and rings are tokens; frames in both.
- **Larger text** (root up to 200 %, rem scale): row height, header, controls and badges grow with it (rem); the modal
  stays 30 rem wide so it gets proportionally larger and scrolls its body; toasts widen to 90 % of the window at
  most; the toolbar wraps its right group under the search field; chips wrap; no text is cut in the dialogs (they
  wrap, they scroll).

### 8.3 Tooltips

One component: the #40 tooltip (400 ms on hover for icon buttons, instant on keyboard focus). Table cells use 600 ms on
hover (§1.8). Tooltips are never the only name of a control.

---

## 9. Contract additions (all optional, backward compatible, for `lead` and `front`)

| Where | Addition | Why |
|-------|----------|-----|
| `DataTableProps` | `itemNoun?: { one: MessageKey; other: MessageKey }` | « 12 clients » instead of « 12 résultats » |
| `DataTableProps` | `totalCount?: number` | the « sur 12 » total in server mode |
| `DataTableProps` | `errorDetail?: string` | the page's `formatAppError` text under « Impossible de charger la liste » |
| `FieldBase` | `readOnly?: boolean` | read-only state in the brief |
| `RadioGroupField` | `orientation?: "horizontal" \| "vertical"` (default vertical) | « Personne / Société » on one line |
| `ConfirmDialog` | `cancelLabel?: string`, `tone?: "destructive" \| "neutral"` | the dirty-modal confirm (§2.4) |
| `toastUndo` | `undoneMessage?: string` | « Archivage annulé » |
| `StatusBadge` | `size?: "table" \| "detail"` (default `"table"`) | the two sizes of §7 |
| form kit | `form.email.invalid` (« Saisissez une adresse e-mail valide. ») and the page-schema rule: a zod issue message is a `MessageKey`, translated by the field | the sample « Nouveau client » shows an invalid e-mail |
| shortcut registry (#40) | register `⌥⌘T`, `shortcuts.toasts`, group « Général » | help sheet lists it |

## 10. What `ui` draws (summary)

Frames, each in light and dark: (1) data table full (sample « Clients ») at rest with sorted column, hover, selected,
focused, selected + focused, archived rows; (2) table with a selection and the bulk bar; (3) filter popover open (all
four kinds + date quick ranges) and chips row (values, range, open-ended, « +2 », « Tout effacer »); (4) table states:
loading skeleton, error, no data (EmptyState), no result, everything archived; (5) truncation tooltip; (6) quick-create
modal: empty, filled, errors, submitting, server error, dirty-discard confirm (+ larger-text variant); (7) toasts:
success, error, info, undo with countdown, three stacked, reduced-motion variant; (8) confirm dialog: default, busy,
error, typed variant (empty and matched); (9) the nine empty states + « Bientôt disponible »; (10) form kit: every
field in rest, focus, filled, error, disabled, read-only, with help and the « (facultatif) » marker; money/duration
right-aligned; select popover open; ref picker with an inactive value; rich-text placeholder; (11) status badge
matrix (§7); (12) where a future calendar popover would sit on `DateField` (not built, one sketch).
