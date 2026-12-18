# UX notes — BlockNote editor (#50)

Decisions for the 10 points of `ux-brief.md`. Source: Harvey.figcraft (Google Drive), page « Editor (#50) · low-fi », frames A–F (low-fi,
PNG exports `ux-a-…` to `ux-f-…` next to this file). Nothing here contradicts `spec.md` §3. Strings are French and go
into `locale/fr.ts`. Items marked **(front verifies)** depend on a BlockNote 0.57 behaviour I could not check without
running it.

## 1. Variants

| | Compact | Document |
| --- | --- | --- |
| Use | Form field (time entry description) | Long notes, minutes |
| Font | `--font-ui` | `--font-lecture`, measure `--texte-note-corps-largeur-max`, centred column |
| Frame | Border `--surface-bordure`, radius 8, focus ring `--ring` on the frame | None (the page is the field) |
| Height | 2 lines (64 px) minimum, grows to 8 lines (≈ 208 px), then scrolls inside | Grows with content, the page scrolls |
| Side menu (`+`, drag handle) | **No** (narrow, no block drag) | **Yes**, in the gutter left of the column |
| Slash menu / formatting toolbar | Yes | Yes |
| Table handles | Yes (inherent to the block; table stays in the `/` menu) | Yes |
| Label | Provided by the form, above, outside the component | n/a |

The component renders the same editor in both; `variant` switches theme class and the side-menu extension. Menus and
toolbars use `--font-ui` in both.

## 2. Placeholder

« Saisissez « / » pour les commandes… ». Compact: on the empty field. Document: only on the empty block that has the
caret, never on other empty blocks. Colour: a secondary text token with AA contrast. Absent in read-only and disabled.

## 3. Slash menu

- Order and exactly these 13 items, in 3 groups with a small uppercase header:
  **TEXTE** (Texte, Titre 1, Titre 2, Titre 3) · **LISTES** (Liste à puces, Liste numérotée, Liste de tâches, Liste
  dépliable) · **BLOCS** (Citation, Encadré, Code, Tableau, Séparateur).
- Row: icon (lucide, 16) · label · Markdown hint on the right (monospace, secondary). Hints: Titre 1 `#`, Titre 2 `##`,
  Titre 3 `###`, puces `-`, numérotée `1.`, tâches `[]`, Citation `>`, Code ```` ``` ````, Séparateur `---`. Shown only
  where the input rule really exists in BlockNote 0.57 **(front verifies)**; none for Texte, Liste dépliable, Encadré,
  Tableau.
- Size: width 288, row 36, max height 340 (≈ 9 rows) then internal scroll; the active row stays in view.
- Filtered (`/tit`): label + aliases, accent- and case-insensitive; groups without a hit disappear; the first hit is
  active after every keystroke.
- No result: a single « Aucun résultat » row; the menu stays open and keeps the typed text; `↩` does nothing; `Échap` or
  deleting `/` closes it.
- Keyboard: `↑`/`↓` move without wrapping, `↩` inserts (replaces the current block if empty, else inserts after),
  `Échap` closes and keeps `/` plus typed text, the focus never leaves the editor. Mouse: hover = active, click = insert.
- Opens on `/` at the start of an empty block or after a space; not in a code block.

## 4. Formatting toolbar

- Floating above the selection (both variants). Buttons in order: **Type de bloc** (menu) · **Gras** `⌘B` ·
  **Italique** `⌘I` · **Souligné** `⌘U` · **Barré** `⇧⌘S` · **Code** `⌘E` · **Couleur** (menu: text and background, 9 hues +
  « Par défaut ») · **Lien** `⌘K`. Indent / unindent only inside a list (BlockNote default). No alignment, media or comments.
  Tooltip on each: label + shortcut.
- Keyboard: `⌥F10` with a non-empty selection puts the focus in the toolbar (`role="toolbar"`, `aria-label` « Mise en
  forme », roving tabindex). `←`/`→`, `Début`/`Fin`; `↩` or `Espace` activates; menus open with `↩`/`↓`, close with
  `Échap` back to the button; `Échap` or `Tab` in the toolbar returns to the text with the selection kept. The inline
  shortcuts work without the toolbar. The `⌥F10` hint is in the toolbar's tooltip and in the test plan.
- Toggle buttons use `aria-pressed`.

## 5. Link popover

- Create (`⌘K` or the Lien button): a field « Coller ou saisir un lien… », `↩` applies. Empty selection → the link text is
  the URL. No scheme: a value with `@` and no `/` (`a@exemple.fr`) becomes `mailto:`; any other host-like value
  (`exemple.fr`) gets `https://` on validation. Never `https://` + an address with `@` (that is a login in the URL, not a mailto).
- Edit (caret in a link, plain click): shows the URL (editable), **Ouvrir ↗** (`openLink`), edit (focuses the field),
  **Supprimer le lien** (keeps the text). Icons all have French tooltips.
- Error: a non-allowed value (`http:`, `javascript:`, …) keeps the field value, border `--destructive`,
  « **Lien non autorisé** » and the hint « Liens acceptés : https, mailto, tel et liens Harvey. »; not applied, `↩` does
  nothing; `aria-invalid` + `aria-describedby`, message in a polite live region; cleared on the next keystroke.
- Behaviour: anchored under the link (above if no room), `role="dialog"` non-modal, `aria-label` « Lien », focus goes to the
  field on open, `Échap` closes and returns the focus to the text. A loaded link that is not allowed is already plain text
  (spec §3.9): no error at load.
- Click: **edit mode** plain click = caret + popover, never navigates; `⌘`-click = `openLink(href)`.
  **Read-only**: a plain click (or `↩` on the focused link) = `openLink(href)`, no popover. Never `window.open`.

## 6. Callout

An icon button at the start of the block opens a menu of 4 radio items: Information (`info`), Attention (`warning`),
Succès (`success`), Erreur (`error`), current one checked. `aria-label` « Type d'encadré : … », `aria-haspopup="menu"`,
`↑`/`↓`, `↩`, `Échap` back to the button. Replaces the spike's click-to-cycle. Each variant = icon + background tint +
border (never colour alone). Read-only: inert icon. Announces « Encadré : Attention ».

## 7. Block drag

- Handle `⠿` and `+` in the gutter, visible on hover of the block and when the caret is in it, 24 px targets. `+` inserts
  an empty block below and opens `/`. A click on `⠿` opens a block menu with « Supprimer » only.
- Drag ghost: block preview at 60 % opacity following the pointer (`grabbing`), source block dimmed in place.
- Drop indicator: 2 px `--ring` line between blocks; a dot at its start and a 24 px indent mean « drop as child of the block above ».
- Keyboard alternative: `⌘⇧↑`/`⌘⇧↓` moves the current block (BlockNote binding **(front verifies)**); announces
  « Bloc déplacé, position 2 sur 5 ». `⌘Z` undoes a move. Reduced motion: no animation (`--duree` 0).
- Document variant only. A Finder file drop does nothing (spec §3.13).

## 8. Modes

| Mode | Compact | Document |
| --- | --- | --- |
| Focus | 2 px `--ring` on the frame, on keyboard **and** mouse focus | No ring (caret, side menu, placeholder show the focus) |
| Error (form) | Border `--destructive`, message under the field from the form (`aria-invalid`, `aria-describedby`); with focus the ring turns `--destructive` | 2 px `--destructive` rule under the column + message |
| Disabled | 60 % opacity, `not-allowed`, out of the tab order, `aria-disabled`; no menus, links not clickable (unlike read-only; spec §3.16 says so too) | Same on the column |
| Read-only | No fill or border, selectable, links clickable (`openLink`), no menu / toolbar / side menu / placeholder, focusable (Tab) so links are reachable; `aria-readonly` | Same, no chrome |

## 9. Paste notice

Under the editor (below the frame / column), left-aligned, 12 px `--texte-secondaire`, 14 px info icon, no button. Wording:
« Images distantes retirées » · « 1 lien non autorisé retiré » / « N liens non autorisés retirés » · both joined with
« · » (« Images distantes retirées · 2 liens non autorisés retirés »). Lifetime 6 s then a 150 ms fade (none under reduced
motion), or on the next edit; a new paste replaces it. `role="status"`, `aria-live="polite"`, `aria-atomic`. Nothing shown
when nothing was removed; never any document content.

## 10. VoiceOver

One visually hidden polite live region per editor (`announcer.ts`); no document content ever. Announced: block type on
insertion from `/`, Markdown shortcut or toolbar (« Titre 1 », « Liste à puces », « Encadré », « Bloc de code »…); « Encadré :
Attention » on variant change; « Bloc déplacé, position N sur M »; « Aucun résultat »; the paste notice text; « Lien
appliqué » / « Lien supprimé »; the link error (its own live region). Not announced: typing, inline formatting, opening `/`
(the listbox with `aria-activedescendant` is enough), checkbox (native). Editable: `role="textbox"`, `aria-multiline`,
`aria-label` = the required `ariaLabel` prop. Toolbar: `role="toolbar"`, `aria-pressed`. Handles: `aria-hidden`.

## For ui (hi-fi)

Brand tokens only. The low-fi frames use placeholder colours; the intended mapping is: field `--card` (or the
form's), border `--surface-bordure`, selected menu row `--marque-accent-teinte`, error `--destructive`, focus `--ring`,
notice `--texte-secondaire`. Colour names → list palette stays your call (spec §3.4). Please show the callout variants
with icon + tint + border, the dropdown « Type d'encadré », and the three paste-notice texts.
