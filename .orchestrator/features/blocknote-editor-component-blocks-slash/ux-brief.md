# UX brief — BlockNote editor component (#50)

Read first: `spec.md` (decisions §3), ADR-006 (`docs/adr/006-blocknote-wkwebview.md`, Block set, Keyboard, Paste filter).
Design in Harvey.figcraft (Google Drive), hi-fi, light and dark, using the `Harvey · Couleurs` / `Harvey · Dimensions`
variables and the components on the Brand guide page. Put the frames on a page named « Editor (#50) · low-fi ». Export every
frame as PNG (1×, light and dark) under `.orchestrator/features/blocknote-editor-component-blocks-slash/design/`
with stable names (`editor-document-light.png`, `slash-menu-filtered-dark.png`…). Any new asset (icon) goes under
`brand/`.

## Who uses it

A lawyer writing all day: long hearing notes and minutes (document variant) and one-line descriptions in forms such as a
time entry (compact variant). Keyboard first, French, calm. Notion-like, but Harvey's look: serif reading body for
long notes, UI font for everything that is chrome.

## ux (task 1): interaction design, low-fi

Decide and document (on the figcraft page, as annotated low-fi frames and a short notes frame):

1. **Variants.** Compact field (form field height, grows with content up to a max then scrolls; label above from the
   form; Inter) vs long document (full-width page column, comfortable measure, Newsreader). Which chrome each has: side
   menu with `+` and drag handle (document: yes; compact: decide), slash menu (both), formatting toolbar on selection
   (both), table handles (document; compact: decide).
2. **Placeholder.** « Saisissez « / » pour les commandes… » on the empty current block (document) / the empty field
   (compact).
3. **Slash menu.** Item order and grouping (Texte, Titre 1/2/3, Liste à puces, Liste numérotée, Liste de tâches,
   Liste dépliable, Citation, Encadré, Code, Tableau, Séparateur), each with icon, label, optional Markdown hint
   (e.g. `#`, `-`, `1.`, `[]`, `>`, ```` ``` ````, `---`); filtered state (`/tit`), no-result state (« Aucun
   résultat »), keyboard selection (↑/↓, `↩`, `Échap`), max height and scroll.
4. **Formatting toolbar.** Which buttons (bold, italic, underline, strike, code, link, text/background colour, block
   type, nesting?), and how it is reached from the keyboard.
5. **Link popover.** Create (`⌘K` or toolbar), edit, remove, « Ouvrir »; validation: an `http:`, `javascript:`… URL
   shows « Lien non autorisé » with a hint of the allowed kinds (https, mailto, tel, liens Harvey) and is not applied.
   Link click behaviour: edit mode click = caret + popover, `⌘`-click opens; read-only click opens.
6. **Callout.** Four variants (info, attention, succès, erreur): how the variant is chosen (icon button menu).
7. **Block drag.** Handle on hover / keyboard focus, drag ghost, drop indicator line between blocks and into nesting.
8. **Modes.** Read-only (no chrome, links clickable), disabled (dimmed, not focusable), focus ring on the field
   (compact) / no ring on the document column (decide), error state of the compact field when used in a form.
9. **Paste notice.** Placement (under the editor), wording (« Images distantes retirées »; « 2 liens non autorisés
   retirés »; both), lifetime (auto-hide / next edit), no action button.
10. **VoiceOver.** What is announced on block type change and on the notice.

Hand off to ui with the low-fi frames and notes; answer ui's questions.

## ui (task 2): hi-fi frames

Frames (each light + dark):

- Editor, compact field: empty with placeholder, filled (a few lines with bold and a link), focused, read-only,
  disabled, in a form with an error.
- Editor, long document: a page showing every block type: paragraph, H1–H3, bulleted / numbered / check lists
  (nested), toggle (open and closed), quote, callout ×4 variants, code block (with language label), table (header row),
  divider; text and background colours.
- Slash menu: open, filtered, no result, keyboard-selected item.
- Formatting toolbar on a selection; colour picker.
- Link popover: create, edit with « Ouvrir », error « Lien non autorisé ».
- Side menu: hover handle, dragging with drop indicator.
- Paste notice: media only, links only, both.

Also deliver a short notes frame (or `design/notes.md`): the mapping of BlockNote colour names (`gray`, `brown`,
`red`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`) to the list palette (`--liste-*` / `--liste-*-fond`),
the token used for each surface, border, radius, spacing and text style, focus ring, selection colour, motion
(`--duree`, none when reduced). Tokens only: no hex or px literal that is not a token.

Later: review the front's implementation when it asks (does it match the frames in light and dark).
