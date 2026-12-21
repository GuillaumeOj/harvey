# UX notes — `@` mentions and `@date` (#51)

Decisions for the 9 points of `ux-brief.md`. Source: Harvey.figcraft (Google Drive), page « Mentions (#51) · low-fi »,
frames A–F, PNG exports `ux-a-…` to `ux-f-…` next to this file. Low-fi frames use literal colours, like the #50 low-fi
page; ui replaces them with variables. Strings are French and go into `locale/fr.ts`. Items marked **(front verifies)**
depend on a BlockNote 0.57 or Tauri behaviour I could not check without running it. Section 10 lists where I clarified
`spec.md` §3.

| Frame | File | Brief points |
| --- | --- | --- |
| A | `ux-a-menu-anatomy.png` | 1 anatomy, 3 date entries, archived toggle by keyboard |
| B | `ux-b-menu-states-keyboard.png` | 2 states, 4 keyboard |
| C | `ux-c-date-picker.png` | 5 picker |
| D | `ux-d-chips.png` | 6 mention chip, 7 date chip, 8 both variants |
| E | `ux-e-voiceover.png` | 9 VoiceOver |
| F | `ux-f-notes.png` | summary and open points |

## The four questions asked in the task

1. **Archived toggle by keyboard**: `Cmd+Shift+A` (hint « ⌘⇧A » in the footer). It is not a Tab stop and the arrows do not
   reach it, so the focus never leaves the text and `↩`/`Tab` keep meaning « insert ». A click on the footer row works too
   (the whole 40 px row is the target). `Opt+A` was rejected: on macOS Option+letter types a character (å, æ…) and the
   physical key differs on AZERTY, so it is unreliable and steals text. Cmd+Shift+A has no text meaning; the handler reads
   `event.key`. **(front verifies)** that it is free in the Tauri menu and in BlockNote.
2. **`@` or icon on the mention chip**: an icon (Lucide `user`, `building-2`, `folder-open`; `archive` when archived), no
   `@` character. The label is a name, not a handle, and the icon tells the type without colour.
3. **Past / future styling on the date chip**: not kept. Notes mix past and future dates; dimming a past date reads as
   disabled or expired, costs contrast, and goes stale at midnight. One look for every date.
4. **Date chip vs mention chip**: mention = soft tinted fill + type icon; date = outline only (neutral 1 px border, no
   fill) + calendar icon + tabular figures. Same radius (4), padding (6), icon slot and font, so they read as one family,
   but they differ by shape (fill vs outline), never by colour alone.

## 1. Menu anatomy (frame A)

- Sibling of the `/` menu: same surface, header style (10 px uppercase semibold, secondary), row height 36, radius 8,
  active-row fill. Width 320 (rows carry a subtitle). Text always `--font-ui`, in both editor variants.
- Groups in order: **Date** (only when date-like), **Personnes**, **Sociétés**, **Dossiers**. A type with no source is not
  shown; a group with no hit disappears with its header.
- Row, one line: 16 px Lucide type icon · label (13 px) · optional subtitle (12 px secondary, 6 px after the label: company
  of a person, client of a matter; truncates before the label) · archived marker on the right. Date rows show their
  `jj/mm/aaaa` in the right-hand slot.
- Archived (toggle on): label in secondary text, Lucide `archive` icon + the word « archivé » on the right. Never colour alone.
- At most 8 rows per group. Max height 400, then the list scrolls inside; the header of a group scrolls with it, the footer
  is sticky. The active row scrolls into view.
- Footer: Toggle instance + « Inclure les archivés » + the key hint. Off each time the menu opens. Present whenever at least
  one source exists; hidden in the M1 « no source » state.
- Opens on `@` at the start of a block or after a space or opening bracket; not in a code block; not inside a word
  (`a@b.fr` never opens it). **(front verifies)** that `SuggestionMenuController` gives this, or needs an option.
- Placement: under the caret, flips above when there is no room (window, not the field). Same in both variants.

## 2. Menu states (frame B)

| State | What the menu shows |
| --- | --- |
| `@` alone | Date entries + a hint row « Tapez un nom, une société ou un dossier… » (secondary, not selectable), footer. No search call. |
| Typing (`@dup`) | Groups with hits, first row active after every keystroke. Debounce 150 ms. Matched letters: ui decides. |
| Loading | Per group: header + 2 skeleton rows (aria-hidden). While any group loads the menu keeps its height, so nothing jumps; when all settle it resizes without animation. A late group never steals the active row once the user moved with the arrows. « Recherche en cours… » is announced only past 400 ms. |
| No result | One row « Aucun résultat » (not selectable) + footer. `↩`/`Tab` do nothing, the menu stays open, the text is kept. `Échap` or deleting `@` closes. |
| Group failing | The group keeps its header and shows one non-selectable row « Recherche indisponible » (Lucide `triangle-alert`, secondary). Arrows skip it. No retry button: the next keystroke or reopening retries. Nothing logged or toasted. |
| No source (M1) | `@` / date-like: only the Date group, no hint, no footer. Otherwise « Aucun résultat » alone, no footer. |
| Active row | The `/` menu's active-row fill. No focus ring (the real focus is in the text). |
| Archived on | Archived candidates join their own type's group after the live ones, archived style (see 1). Selectable like any row. Reset on each open. |

## 3. Date entries (frame A ②)

Shown when the normalised query starts with `date`, `aujourd`, `demain` or `lundi`, or is a 3+ character prefix of one (lead decision: from 2 characters, `@de` + `↩` would insert a date instead of « Delphine »).
**Only the entries that match are listed** (`@dem` → Demain + Choisir une date…), « Choisir une date… » always last;
`@date` and `@` alone list all four. The first row is preselected, so `@aujourd'hui` + `↩` inserts today and `@dem` + `↩`
inserts tomorrow. Each entry shows its resolved `jj/mm/aaaa`, computed when the menu renders and re-read when chosen
(spec §3.11). « Choisir une date… » opens the picker at the caret and inserts nothing until a day is picked.

## 4. Keyboard (frame B ⑨)

- `↑`/`↓`: previous / next selectable row across groups; headers, the hint, « Aucun résultat » and « Recherche
  indisponible » are skipped. No wrap-around (like `/`). Focus stays in the editor (`aria-activedescendant`).
- `↩` or `Tab`: insert the active row. Entity → mention chip + one trailing space; date entry → date chip + trailing space.
  The typed `@query` is replaced.
- `Échap`: closes, the `@query` stays as plain text, focus stays in the editor, no reopening until a new `@`.
- `Backspace` past the `@`: closes the menu, nothing else. Inside the query it edits the query and re-searches.
- `Space` is part of the query (`@jean du`). The menu closes by itself when the query has no result and another space is
  typed, so a stray `@` in prose never keeps a popup open. `←`/`→` move inside the query; leaving the `@query` run closes.
- `Cmd+Shift+A`: archived toggle. Mouse: hover = active row, click = insert, the mouse never takes the focus.

## 5. Date picker (frame C)

- Anchored under the caret (from « Choisir une date… ») or under the chip (editing), 8 px gap, left-aligned, flips above
  when there is no room. `role="dialog"`, non-modal, `aria-label` « Choisir une date ». Size 280 × 330, always 6 week
  rows so it never changes height.
- Header: previous (chevron-left), « décembre 2026 » (month in lower case, `Intl` fr-FR, semibold), next (chevron-right).
  28 px hit areas, tooltips « Mois précédent » / « Mois suivant ». No month or year dropdown.
- Grid: weekday initials L M M J V S D (Monday first, 11 px, aria-hidden), 36 × 32 cells. Days outside the month are dimmed
  and selectable (picking one switches the month). Today = outline (a shape, not only colour); selected = fill + white
  text; both can coincide, the fill wins. Hover = light fill. Keyboard focus = 2 px ring.
- Quick choices row under a divider: Aujourd'hui, Demain, Lundi prochain, ghost pills; they pick and close at once, with
  the menu entries' rules (computed on click).
- Default focus on open: the chip's date when editing, else today. The grid is one tab stop (roving tabindex).
- Keyboard: arrows ±1 day / ±1 week; `Début`/`Fin` Monday / Sunday of the week; `PageUp`/`PageDown` previous / next month
  (same day, clamped: 31 oct → 30 nov); `Shift+PageUp/PageDown` year; `↩` or `Espace` picks (insert, or update the chip in
  place, one undo step) and closes; `Échap` closes with no change and returns focus to the editor (a new date keeps its
  `@query` as text); `Tab` follows the visual order: previous → next → grid → quick choices, then leaves and closes. Click outside closes.
- Editing an existing chip: click it, or `↩` on the node-selected chip, edit mode only. It opens on the chip's month with
  its day selected and focused. Read-only and disabled editors: no popover.
- Reduced motion: no animation at all.

## 6. Mention chip states (frame D ①)

- Icon + label, no `@`. Radius 4, padding-inline 6, gap 4, icon 16 (ui may use 14 in the compact field). Font, size and
  weight of the surrounding text. `white-space: nowrap`; a label too long for the line truncates with an ellipsis. Fill: a
  soft tint; the text keeps the body colour so AA holds on the tint. No border.
- **Hover**: darker tint + underline, pointer. Tooltip after 400 ms above the chip (flips below): « Personne » /
  « Société » / « Dossier », + « · archivé ». The same tooltip shows on keyboard focus. It is `aria-hidden` (the type is
  already in the accessible name).
- **Focused** (node selection): `←`/`→` move the caret to either side of the chip (nothing is editable inside it); 2 px ring, 2 px offset. `↩` opens the entity. `Backspace`/`Delete`
  removes it as one character.
- **Archived**: `archive` icon, neutral grey fill, secondary text. Still opens.
- **Élément supprimé**: dashed outline, italic, no icon, no fill. Not a link (no `role="link"`, no pointer, no tooltip,
  `↩` does nothing); still node-selectable so it can be deleted. The snapshot label is never shown.
- **Unknown / pending**: identical to normal with the stored snapshot label; no spinner or shimmer. If the label changes
  when the resolution lands, it changes in place with no animation.
- Click opens in edit and read-only modes. **Disabled** editor: 60 % opacity like the field, no hover, no open.

## 7. Date chip (frame D ②)

- Calendar icon + `jj/mm/aaaa`, tabular figures, outline only (1 px neutral border, no fill).
- Tooltip: the long form (« vendredi 27 novembre 2026 ») on hover and focus.
- Edit mode: hover = light fill + pointer; click or `↩` on the focused chip opens the picker on that date. Read-only:
  plain, no hover, no pointer, no picker. Disabled: 60 % opacity.
- No past / future styling (see the four questions).

## 8. Both variants (frame D ③)

- Compact: Inter 14 / 20, chip height 20 = the line. Document: Newsreader 18 / 29, the chip fill is 24 px high inside the
  29 px line, drawn with a background size, not padding, so the line box and the space between lines never change
  **(front verifies)** against the inline-content DOM. ui confirms the real sizes from the editor tokens.
- The chip sits on the text baseline; an atom never breaks across lines, the line wraps before it.
- The selection highlight runs across the chip: the native selection paints over fill and icon. The chip has no selection
  style of its own; the ring is only for the node-selection case.
- Menus and popovers use `--font-ui` in both variants.

## 9. VoiceOver (frame E)

Same rules as #50 frame F: one polite live region (`role="status"`) per editor, never document content, no repeat twice in a
row, two messages less than 150 ms apart: only the last is spoken.

| Event | Announcement |
| --- | --- |
| Menu opens, results ready | « Mention, 5 suggestions » (once; not on each keystroke) |
| Active option | « Jean Dupont, Personne, 1 sur 5 » (counts run across groups: `aria-posinset` / `aria-setsize`); subtitle as `aria-description` |
| Archived option | « Jacques Dupont, Personne, archivé, 2 sur 5 » |
| Date entry | « Demain, dimanche 20 décembre 2026, Date, 2 sur 4 » |
| Results settle | « 4 résultats » (debounced 400 ms; nothing while loading) |
| No result / group failing | « Aucun résultat » / « Recherche indisponible : Sociétés » |
| Archived toggled | « Archivés inclus » / « Archivés exclus », then the new count |
| Insertion | « Mention insérée : Jean Dupont » / « Date insérée : vendredi 27 novembre 2026 » (edit: « Date modifiée : … ») |
| Esc, Backspace past `@` | nothing |
| Picker opens | « Choisir une date, boîte de dialogue », then the focused day |
| Day focused | « vendredi 27 novembre 2026 » (`role="grid"` / `gridcell`; today: « aujourd'hui, samedi 19 décembre 2026 »; selected adds « sélectionné ») |
| Month changes | « novembre 2026 » (polite live region on the title) |
| Mention chip | « Jean Dupont, Personne, lien » (node selection adds « sélectionné »); archived adds « archivé » |
| Deleted chip | « élément supprimé » (no role, no link) |
| Date chip | edit: « vendredi 27 novembre 2026, bouton, sélecteur de date »; read-only: the long form as text |

Menu roles: `listbox` « Mention », groups `role="group"` labelled by their header, options `role="option"`; the footer
toggle is `role="switch"` outside the listbox, not in the Tab order. **(front verifies)** the exact VoiceOver wording.

## 10. Clarifications of `spec.md` §3 (to confirm with lead / front)

- §3.10: the date group lists only the matching entries (see 3). The spec lists four entries; the first-row-preselected rule
  makes filtering necessary for `@dem`.
- §3.9: the footer toggle has the shortcut `Cmd+Shift+A` (the spec left it to ux).
- §3.9: the hint row, « Aucun résultat » and « Recherche indisponible » rows are not selectable; loading shows 2 skeleton
  rows and holds the menu height until all groups settle.
- §3.13: no past / future styling.
- §3.14: tooltip on a mention is the type (+ « · archivé »); date chips also get a tooltip (long form).
- M1: no hint row and no footer when no source is registered.
