# UX brief: `@` mentions and `@date` (#51)

Read first: `spec.md` (decisions §3, items 8–15), and the #50 editor design (Harvey.figcraft, pages « Editor (#50) ·
low-fi / hi-fi », exports in `.orchestrator/features/blocknote-editor-component-blocks-slash/design/`). The `@`
menu is a sibling of the `/` slash menu and must look and behave like it.

**Where to design.** The shared `Harvey.figcraft` on Google Drive
(`~/Library/CloudStorage/GoogleDrive-guillaume.ojardias@gmail.com/My Drive/Harvey.figcraft`), never a `.figcraft` in
the repo. Work through the headless `figcraft` MCP: it opens and saves that path in place. Open the file right before
editing and save at once, because other teams edit it too. Check the file's mtime before saving.

**File conventions (the user's).**
- Page names, layer names, frame titles and annotations are in English. Only the UI copy is in French.
- Shared components (icons, controls, menu rows, tooltip, chips) are masters on the **Components** page, used as
  instances. Add new masters there, never on a feature page.
- Icons are Lucide instances, never redrawn.
- Variables only (`Harvey · Couleurs`, `Harvey · Dimensions`): no literal colour or size.
- A paragraph is one wrapping text node, with inline styles as ranges. An icon+label pair has a gap.
- The headless engine has no Inter. Before editing, convert `ui/node_modules/@fontsource/inter/files/inter-latin-{400,500,600}-normal.woff2`
  to TTF in the scratchpad and `text.loadFont` it. Then **undo** that one "Load font file" step: the font stays
  loaded, and other pages are not refitted. Run `text.refit` only on the texts you edited, and check
  `text.fonts {family:"Inter"}` before the first export.

Exports: PNG, light and dark, under `.orchestrator/features/mentions-and-date-inline-content/design/`, with stable
names (`mention-menu-grouped-light.png`, `date-picker-dark.png`…). Any new asset goes under `brand/`.

## Who uses it

A lawyer writing hearing notes and time-entry descriptions, keyboard first, in French. They type `@Dup` to link
« Jean Dupont », `@demain` to drop a date. The chips must read as part of the text: calm, compact, legible in the
serif document body and in the compact Inter field.

## ux (task 1): interaction design, low-fi

Page « Mentions (#51) · low-fi ». Decide and document as annotated frames, plus a notes frame:

1. **Menu anatomy.** Groups in this order: Date (when date-like), Personnes, Sociétés, Dossiers. The group header
   style is the slash menu's. Row: type icon, label, optional subtitle (company of a person, client of a matter),
   archived marker. Max height and scroll, at most 8 rows per group. Footer toggle « Inclure les archivés » (off on each
   open). Can the keyboard reach it, and how (for example `⌥A`, or Tab to the footer)? Decide.
2. **Menu states.** `@` alone (date entries + a hint such as « Tapez un nom… »), typing filter (`@dup`), loading
   (per group, no layout jump), no result (« Aucun résultat »), one group failing (« Recherche indisponible »), no
   source at all (M1 today: only the date entries, then « Aucun résultat » once the query is not date-like),
   keyboard-selected row, archived candidate shown when the toggle is on.
3. **Date entries.** Shown on top when the query starts with `date`, `aujourd`, `demain`, `lundi` or is a 3+ char
   prefix of them. Rows: Aujourd'hui (with `jj/mm/aaaa`), Demain, Lundi prochain, Choisir une date…. First row
   preselected, so `@aujourd'hui` + `↩` inserts today.
4. **Keyboard.** ↑/↓ across groups, `↩`/`Tab` insert, `Échap` closes (typed text stays), what Backspace past `@`
   does (closes).
5. **Date picker popover.** Anchored to the caret / chip; month header with French month name and year,
   previous/next; weekday initials starting Monday (L M M J V S D); today marked; selected day; days outside the month;
   quick choices row (Aujourd'hui, Demain, Lundi prochain). Keyboard: arrows, PageUp/PageDown, `↩`, `Échap`. Editing an
   existing date chip: click or `↩` on it in edit mode reopens the picker on that date.
6. **Mention chip states.** Normal, hover (tooltip with the type: « Personne », « Société », « Dossier »;
   « · archivé » when archived), focused (keyboard node selection, focus ring), archived (label + archived style),
   **élément supprimé** (not a link, distinct but quiet), unknown/pending (looks normal, snapshot label). Does the chip
   show `@` before the label, or an icon? Decide. Click opens in both edit and read-only modes. `↩` on a focused chip
   opens. Disabled: no hover or open.
7. **Date chip.** `27/11/2026`; is it different from a mention chip (for example a calendar icon)? Past vs future
   styling is optional: decide whether to keep it. Editing in edit mode, read-only behaviour.
8. **In both variants.** Compact (Inter, form field) and document (Newsreader body). The chip sits on the line
   without changing the line height. The selection highlight runs across a chip.
9. **VoiceOver.** The announcement when the menu opens and on row change (« Jean Dupont, Personne, 1 sur 5 »), on
   insertion (« Mention insérée : Jean Dupont »), the chip's name (« Jean Dupont, Personne, lien »;
   « élément supprimé »), and the picker grid (« vendredi 27 novembre 2026 »).

Hand off to ui with the low-fi frames and notes. Answer ui's questions.

## ui (task 2): hi-fi frames

Page « Mentions (#51) · hi-fi ». Each frame comes in light and dark:

- `@` menu: grouped results; typing filter; loading; no result; group error; date entries on top (`@dem`);
  keyboard-selected row; archived toggle on with an archived row; the M1 "no source" state.
- Date picker popover with the quick choices: default (today marked), a selected day, keyboard focus on a day.
- Mention chip: normal, hover with tooltip, focused, archived, élément supprimé, in a document paragraph (Newsreader)
  and in a compact field (Inter).
- Date chip: normal, hover, focused (+ past/future if ux kept it), in both variants.
- A short document showing chips in running text, light and dark.

Also deliver `design/ui-notes.md`: the token for every surface, border, text, icon, radius, spacing, focus ring and
motion of the menu, picker and chips. Add a **WCAG AA contrast table** for every text/background pair and non-text
element (chip borders, focus ring, archived and deleted styles) in light and dark. Tokens only. Name the brand type
utilities (`corps`, `legende`…), never Tailwind size classes.

Later: review the front's implementation when asked (does it match the frames in light and dark).
