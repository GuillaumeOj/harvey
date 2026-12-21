# Listes de choix UX (section « Listes de référence » until #330): layout, states, copy, keyboard (#44)

Input to `ui` (frames) and `front` (behaviour). Sources: `ux-brief.md`, `spec.md` (decisions 4–14), `api-contract.md`,
the #42 settings UX (`settings-ux.md`: window, `SettingRow`, « Enregistré », maintenance banner, loading and error),
the #43 Général UX (inline errors, autosave, `role="alert"`), the #41 kit (`kit-ux.md`: confirm dialog §4, `StatusBadge`
§7, `RefValuePicker` chip) and `LIST_PALETTE`. Everything is a decision unless marked *proposal for ui* (a size `ui`
may adjust once drawn). Vocabulary: **liste** = one of the 13 reference lists, **valeur** = one row of it, **équivalence** = the `RefSemantic` of a status value (what Harvey treats the value as; the code the business rules read; column « Équivaut à »).

Typography rules as #42 §10: no-break space (U+00A0) before `:`, `?`, `!`, `;` and inside « », `’` U+2019, `…` U+2026.
The tables below show normal spaces. Vouvoiement, no exclamation mark.

## 0. Revision after user review (#330)

The user found three strings opaque. Only strings change: layout, behaviour, ids and error kinds do not.

**1. Section name.** Pick **« Listes de choix »**: it is what a lawyer already calls a drop-down (« liste de choix » in
Word, Excel, Access), and these lists are exactly the choices Harvey offers in its menus. Alternatives: « Listes et
statuts » (concrete, but roles, sources and payment methods are not statuses); « Statuts et catégories » (loses
activities, event types and payment methods). The catalog key stays `settings.section.reference_lists` and the section
id stays `reference_lists`; only the label changes, in the sidebar (#42) and the `h1`.

**2. « Sens système » → « Équivaut à ».** The concept: each value of a status list stands for one of Harvey's fixed
states (« Contacté » equals « En cours »), and that equivalence is what the business rules read. « Sens système » is
developer talk; « Signification » is a legal term of art (service of a document by a bailiff); « Rôle dans Harvey » would
collide with the lists « Rôles des parties » and « Rôles de rattachement »; « Étape » is wrong for invoices and clients.
« Équivaut à » reads as a sentence next to the badge (« Contacté · Équivaut à 🔒 En cours »), needs no definition, and
gives the matching noun « équivalence » for the help and error copy. The delete reason no longer names the concept at
all: it says what the user can do.

**3. Practice-area code is optional for numbering.** The code stays nullable and is never presented as required or
as automatic. It reaches a matter number only through `{AREA}` in the user's own pattern (Réglages › Numérotation, #72);
the copy says « utilisable », never « utilisé ».

| Old | New | Catalog key |
|-----|-----|-------------|
| Listes de référence (sidebar, `h1`) | Listes de choix | `settings.section.reference_lists` |
| Noms, couleurs et ordre sont libres. Le sens système des valeurs marquées d’un cadenas reste fixe. | Renommez, recolorez et réordonnez vos valeurs. Un cadenas signale une valeur sur laquelle Harvey s’appuie : vous pouvez la renommer ou la désactiver, mais pas la supprimer. | `ref.intro` |
| Sens système (column header) | Équivaut à | `ref.col.semantic` |
| Sens système (add-row select label) | Équivaut à | `ref.add.semantic` |
| Sens système : {sens} (badge name) | Équivaut à : {sens} | `ref.semantic.locked` |
| Sens système : les règles de Harvey s’appuient sur lui. Il ne peut pas être modifié. | Harvey traite cette valeur comme « {sens} ». Cette équivalence ne peut pas être modifiée. (now takes `{sens}`) | `ref.semantic.badge_tip` |
| Le sens système ne pourra plus être modifié. | Cette équivalence ne pourra plus être modifiée. | `ref.add.semantic_help` |
| … Cette valeur sera un statut calculé automatiquement. (same lead sentence) | Cette équivalence ne pourra plus être modifiée. Cette valeur sera un statut calculé automatiquement. | `ref.add.semantic_help_computed` |
| Cette valeur a un sens système ; vous pouvez la renommer ou la désactiver. | Harvey s’appuie sur cette valeur : vous pouvez la renommer ou la désactiver, mais pas la supprimer. | `ref.delete.disabled_semantic`, `validation.ref.semantic_not_deletable` |
| C’est la seule valeur active au sens « {sens} ». Activez-en une autre d’abord. | C’est la seule valeur active qui équivaut à « {sens} ». Activez-en une autre d’abord. | `ref.active.disabled_last` |
| Choisissez le sens système de cette valeur. | Choisissez à quoi cette valeur équivaut. | `validation.ref.semantic_required` |
| Ce sens système n’existe pas. Choisissez-en un dans la liste. | Cette équivalence n’existe pas. Choisissez-en une dans la liste. | `validation.ref.semantic_invalid` |
| Cette liste n’utilise pas de sens système. | Cette liste n’utilise pas d’équivalence. | `validation.ref.semantic_not_allowed` |
| Une valeur au moins doit rester active pour ce sens système. Activez-en une autre d’abord. | Une valeur au moins doit rester active pour cette équivalence. Activez-en une autre d’abord. | `validation.ref.semantic_last_active` |
| Les domaines de droit de vos dossiers. Le code sert aux numéros de dossier. | Les domaines de droit de vos dossiers. Code facultatif, utilisable dans la numérotation. | `ref.list.practice_area.description` |
| Code facultatif : 1 à 10 lettres majuscules ou chiffres, utilisé dans les numéros de dossier. | Code court facultatif, utilisable dans la numérotation des dossiers (Réglages › Numérotation). 1 à 10 lettres majuscules ou chiffres. | `ref.add.code_help` |
| (none) | Code court facultatif, utilisable dans la numérotation des dossiers (Réglages › Numérotation). Description of the inline code field and of the add-row code field. | `ref.code.help` (new) |
| VoiceOver / a11y name « Sens système : {sens} » | « Équivaut à : {sens} » | `ref.semantic.locked` |

`ref.code.empty` (« Aucun code »), `ref.code.readonly_tip` (payment methods) and the `ref.semantic.<semantic>` names
are unchanged. D16 now reads « Harvey s’appuie sur cette valeur… » where it said « Cette valeur a un sens système… ».

**Frames `ui` touches:** `ref-00` / `00b` / `00c` / `00d`, `ref-12a` / `12b` (intro, `h1`, header row « Équivaut à »);
`ref-20` (badges + tooltip), `ref-21` (practice area: description, code help), `ref-02` (disabled-delete reason),
`ref-06` (last-active reason), `ref-09a…d` (semantic error copy, if drawn), `ref-11` (control strip, badge name),
`ref-14b` / `14c` / `14d` / `14e` (add row: label « Équivaut à », helps), `ref-15d` (disabled item reason),
`ref-16` (`h1`), `ref-17`. Also the settings sidebar item « Listes de choix » in the #42 frames that list sections
(`settings-*`, if they show the label). Code, `h1` and tests of `front`: label key only.

## 1. Decisions (one line of reason each)

| # | Decision | Reason |
|---|----------|--------|
| D1 | **List chooser = a popup (select) at the top of the section**, not a second column. | The column is 392 px at the 640 px minimum; a 160 px list column would leave about 230 px for rows that already carry six controls. A popup costs one 40 px row and keeps the full width for the table. |
| D2 | The popup is a **grouped select** (headings « Statuts » / « Autres listes ») with the list's **one-line description shown under the trigger**, not inside the menu items. | The description answers « à quoi sert cette liste ? » for the list you are on; in the menu it would double the height of 13 items for a choice the name usually settles. |
| D3 | A **one-line intro** under the `h1`, shown on every list. | It states the only rule users meet (free labels, fixed équivalence, no deletion) before they meet a disabled control. Three lines at 392 px at most. |
| D4 | The table is a **`role="grid"` with one tab stop**; ↑ / ↓ move between rows, ← / → between the cells of a row. | A 19-row list with six controls per row is 100+ tab stops with one stop per control. One stop per grid is the Mac list / table convention and keeps Tab useful to reach « Ajouter une valeur ». |
| D5 | **Activation is a switch** (« Actif »), not a row-menu item, at full width. | The state is shown and changed in one place; a switch is how #42 shows booleans. |
| D6 | **Delete is a visible trash icon button at full width** (a menu item in compact), with the reason as a tooltip when disabled. | A disabled control inside a closed menu cannot explain itself before it is opened; at full width there is room for the icon. |
| D7 | **One breakpoint**: the table switches to the *compact* layout when the **table width is under 33 rem** (528 px at 100 % text). | A single container rule (rem, so it also fires at 150 % / 200 % text) is cheaper to build and test than per-column folding. 528 px is where a status row keeps a 10 rem label next to the widest badge (24 px row padding + 168 px fixed cells + 152 px badge + 6 gaps of 4 px = 368 px, plus 160 px of label), so the 536 px column of the 760 px default stays full. |
| D8 | **Computed-status hint is a visible second line** under the label, with an `info` icon (not a tooltip). | Hover-only text is invisible to keyboard and touch users; the line only exists on 7 values. |
| D9 | **Colours have accessible names and a visible name for the focused swatch** (a caption line in the popover), not a name on every swatch. | Ten names would not fit in a 5 × 2 popover; the caption gives keyboard and colour-blind users the name of the colour they are on, and the colour is never the only carrier on the row (the label is). |
| D10 | **In-use value**: the trash is replaced by an `info` button « Valeur utilisée » (popover with a « Désactiver » button), and the compact menu drops « Supprimer… » for a muted note. | The switch already deactivates; a second « Désactiver » control beside it would be a duplicate. The popover carries the explanation spec decision 9 asks for and the action in one place. |
| D11 | **Delete: no undo toast**, a confirmation dialog instead. | Undo would re-create the value with a new id and a new position; the id is what existing records point to. A dialog is honest about the permanence. |
| D12 | **Add = inline add row** at the end of the table, kept open after each add (focus back in the label field). | Users add several stages or types at once; the row has at most four fields so it needs no modal. |
| D13 | **No keyboard shortcut for reorder** (`⌥⌘↑` / `⌥⌘↓` rejected); pick up / move / drop only. | Spec decision 7 sends **one** `ref_reorder` per drop. A shortcut would write at every press, produce a burst of change events and rollbacks, and it would clash with the `⌘`-chords of #42 / #41 for no gain: pick-up already costs three keys. |
| D14 | **A label wraps on two lines** in the table and is clamped (ellipsis + tooltip with the full text); the rename field shows it whole. | A 100-character label would otherwise make a row six lines high at 392 px. The accessible name is always the full label. |
| D15 | **Blur or `Tab` while a row is picked up cancels** the move. | A drop must be deliberate; an accidental focus change should not write. |
| D16 | When a value is both semantic and default (e.g. « Nouveau »), the **permanent reason wins** for delete: « Harvey s’appuie sur cette valeur… ». | The user cannot fix it, whereas « choisissez une autre valeur par défaut » would suggest a way out that does not exist. |
| D17 | Semantic names are confirmed as proposed (§6), one name per semantic whatever the list. | See §6: `open` « En cours » reads for prospects and matters (« Nouveau → En cours »), and the other 14 names are the neutral status words of the settled seeds. |

## 2. Layout

Content body per #42 §3: column max 600 px (536 px at 760, **392 px at the 640 px minimum**), 24 px side padding. Top
to bottom, 16 px between blocks:

```
Listes de choix                                              (header, h1)
Renommez, recolorez et réordonnez vos valeurs. Un cadenas signale une valeur sur laquelle Harvey s’appuie : vous pouvez la renommer ou la désactiver, mais pas la supprimer.

[maintenance banner]                       (#42 §6.3, when active)
[list notice]                              (§5.9, when present)

Liste                                              (label, text-sm medium)
[ Statuts de prospect                    ⌄ ]       (select, full column width, 36 px)
Les étapes d’un prospect, de la première prise de contact à la décision.   (help, text-xs secondary)

┌────────────────────────────────────────────────────────────┐
│ ⋮⋮  ●  Libellé                  Équivaut à      ★  Actif  🗑 │  ← header row (text-xs, secondary)
├────────────────────────────────────────────────────────────┤
│ ⋮⋮  ●  Nouveau                  🔒 En cours     ★  ▣━   🗑 │
│ ⋮⋮  ●  Contacté                 🔒 En cours     ☆  ▣━   🗑 │
│ …                                                          │
└────────────────────────────────────────────────────────────┘
[ + Ajouter une valeur ]                                   (secondary button, 8 px under the card)
```

- **Card** = #42 group card (`--surface`, 1 px `--border`, same radius); rows separated by the hairline `--border`.
  The card has no `h2`; the select is its label.
- **Header row**: 32 px, `text-xs` medium, `--texte-secondaire`, visible only in the full layout (§3.2). In compact
  it is visually hidden but stays in the DOM (column headers of the grid).
- **Row**: min height 48 px (the label and a 28 px control need it), padding 8 × 12 px, cells aligned on the
  vertical centre of the first line. 19 rows × 48 = 912 px: the section body scrolls (§3.3); the select and header
  scroll away with it (the section is one scrolling document, as #42 §3.3).
- **Add control**: under the card, secondary button « Ajouter une valeur » with a `plus` icon, left-aligned, 36 px.
  Opens the add row (§5.1) in place of the button.
- **No empty state is designed**: a list is never empty (the seed fills all 13; the server refuses to delete the
  default, so at least one value remains).

### 2.1 The chooser

- **Trigger**: the #41 `Select`, full column width, label « Liste » above. Shows the list name only. It keeps its
  value for the session (spec decision 4); the first open selects `Statuts de prospect` (first in `RefList` order).
- **Menu**: two groups with headings (`text-xs`, secondary, not selectable): « Statuts » (5 items) and « Autres listes »
  (8). Items show the name only, the current one with `check`. Menu height max 20 rem, scrolls beyond. Arrow keys,
  type-ahead and `↩` as any select.
- **Description** under the trigger, `text-xs` secondary, one line (wraps to two at 392 px; written to stay under 90
  characters). It changes with the list and is the trigger's `aria-describedby`.
- The chooser stays usable in maintenance and in the read-error state (it is navigation, like the sidebar).

## 3. Columns

### 3.1 Per list kind

Left to right, full layout (table ≥ 33 rem; at 536 px the label column keeps ≥ 10.5 rem):

| Cell | Width | All lists | Status lists | `practice_area` | `payment_method` |
|------|-------|-----------|--------------|-----------------|------------------|
| 1 Handle (`grip-vertical`) | 28 px | ✓ | ✓ | ✓ | ✓ |
| 2 Colour chip | 32 px | ✓ | ✓ | ✓ | ✓ |
| 3 Label (+ second line: computed hint, « Désactivée ») | flex, min 10 rem | ✓ | ✓ | ✓ | ✓ |
| 4 Équivaut à badge | auto, max 9.5 rem | — | ✓ read-only | — | — |
| 4 Code | 6 rem | — | — | ✓ editable, mono | ✓ read-only, mono |
| 5 Default ★ | 32 px | ✓ | ✓ | ✓ | ✓ |
| 6 Actif switch | 44 px | ✓ | ✓ | ✓ | ✓ |
| 7 Delete (trash / info if in use) | 32 px | ✓ | ✓ | ✓ | ✓ |

At 536 px a status row spends 24 px of padding (2 × 12), 28 + 32 + 44 + 32 + 32 = 168 px on fixed cells (handle, chip, ★,
switch, trash), the badge (≤ 152 px) and 6 gaps of 4 px: the label keeps about 168 px (10.5 rem) next to the widest badge,
more with a short one. `practice_area` and `payment_method` need no badge column, the 6 rem code column
replaces it.

Cell details:

- **Colour chip**: a 28 px button holding a 12 px dot (`LIST_PALETTE[c].dot`) in a 1 px ring (`--border`), opens the
  popover (§5.4). Name: « Couleur de « {label} » : {couleur}. Modifier ».
- **Label**: text button (`text-sm`, foreground), looks like text, shows a pencil-less hover underline of
  `--surface-survol`. Click or `↩` opens the inline field. Clamped to 2 lines (D14).
- **Équivaut à badge**: pill, neutral (`--muted` fill, `--texte-secondaire` text, 1 px `--border`): `lock` 12 px +
  the semantic name, 12 px medium text. Neutral on purpose: the colour belongs to the value's chip, the badge says
  what Harvey understands. Not interactive; tooltip on focus / hover « Harvey traite cette valeur comme « {sens} ».
  Cette équivalence ne peut pas être modifiée. ».
- **Code (practice area)**: a text button in `JetBrains Mono` 13 px, uppercase, e.g. `FAM`; empty shows « Aucun code »
  in secondary italics; click or `↩` opens the inline field (§5.5).
- **Code (payment method)**: mono text in `--texte-secondaire`, plain, a grid cell with a tooltip (not a button):
  « Ce code est utilisé par les règles de Harvey ; il ne peut pas être modifié. »
- **Default ★** (`star`, 16 px in a 28 px button): filled `--marque-primaire` on the default value; outline elsewhere.
  Details in §4.
- **Actif**: a #41 switch, accessible name « Actif », on = active.
- **Delete**: `trash-2` icon button 28 px, name « Supprimer « {label} » ».

### 3.2 What folds (compact layout)

Rule D7: the table container is **under 33 rem** wide. At 100 % text that is the
**640 px minimum (392 px column)** and any window narrower than the 760 px default (536 px column); at **150 % text** the 760 px default (536 px = 22 rem) is already compact; at
**200 % text** every size is compact.

In the compact layout:

1. The header row is hidden (visually only).
2. The **équivalence badge / code move under the label** (second line, with the computed hint and « Désactivée »
   wrapping after them).
3. The **Actif switch and the trash fold into a `⋯` menu button** (`ellipsis`, 28 px, name « Actions de « {label} » »):
   items « Désactiver » / « Réactiver », then a separator, then « Supprimer… » (destructive colour). A disabled item
   stays focusable and shows its reason as a second line of text in the item (`text-xs`, secondary) and as its
   `aria-describedby`; there is no hover tooltip to depend on.
4. The row then is: handle · colour · label (+ second line) · ★ · `⋯`.
5. The deactivated state is also shown by the second-line text « Désactivée » (the switch is hidden in the menu).
6. At **200 %** text the fixed cells grow with rem (handle 2 rem, chip 2 rem, ★ 2 rem, `⋯` 2 rem = about 8 rem =
   256 px): at the 640 px window (392 px) the label column keeps about 130 px and wraps on up to four lines (the
   2-line clamp is lifted at 200 % so nothing is hidden). Row `min-height` is 3 rem. The select and « Ajouter une
   valeur » go full width.

The inline add row (§5.1) stacks on two to three lines in the same compact layout.

### 3.3 Scrolling

The section body scrolls (#42). A list of 19 values (Rôles des parties) is about 1 000 px at 100 % text, the
section then scrolls inside the window. While a row is picked up for reordering, the scroll follows the row (the row
is scrolled into view with `block: "nearest"` after each step).

## 4. Row states

Frames light and dark for each. A row shows at most one **second line** (`text-xs`, secondary, 4 px under the label),
holding, in order: the computed hint, « Désactivée ». Row-level errors (§5.8) sit under the row.

| # | State | What changes | Frame |
|---|-------|--------------|-------|
| 1 | **Default** | ★ filled (`--marque-primaire`), `aria-pressed="true"`, `aria-disabled="true"`. The ★ tooltip is « Valeur par défaut de la liste. Pour en changer, choisissez-en une autre. ». **Actif** switch on and disabled-looking (`aria-disabled`, focusable) with the reason « Choisissez d’abord une autre valeur par défaut. ». Trash disabled with `ref.delete.disabled_default` (« Cette valeur est la valeur par défaut. Choisissez-en d’abord une autre pour pouvoir la supprimer. »), or, per D16, the semantic reason when the value also has an équivalence. | `ref-01-row-default` |
| 2 | **Semantic** (status lists) | Lock + badge (§3.1). Trash disabled, tooltip and description « Harvey s’appuie sur cette valeur : vous pouvez la renommer ou la désactiver, mais pas la supprimer. ». Label, colour, ★, switch work normally. | `ref-02-row-semantic` |
| 3 | **Computed status** | Second line: `info` 12 px + « Statut calculé automatiquement » (text-xs secondary). The values: équivalence `issued`, `partially_paid`, `paid`, `cancelled` on invoices; `partial`, `received`, `cancelled` on provisions. Rename, colour and reorder stay available. | `ref-03-row-computed` |
| 4 | **Deactivated** | Label, badge and code switch to `--texte-secondaire` (**not an opacity**: the text stays AA, §8). The dot gets 60 % opacity and the ring stays. Second line « Désactivée ». Switch off. ★ disabled, tooltip « Réactivez cette valeur pour la définir par défaut. ». Delete as usual for its other rules. Reorder, rename and colour still work. | `ref-04-row-deactivated` |
| 5 | **In use** (`in_use: true`) | Only when the value has no permanent delete reason (not an équivalence, not the default: the server checks them first, `ref.semantic_not_deletable` › `ref.default_not_deletable` › `ref.in_use`, and a disabled trash with that reason stays). Then the trash is replaced by the `info` button « Valeur utilisée » (28 px, `--texte-secondaire`). Its popover (240 px) reads « Cette valeur est utilisée dans vos fiches. Elle ne peut pas être supprimée, mais vous pouvez la désactiver : elle disparaît alors des listes de choix et reste affichée sur les fiches où elle est déjà choisie. » + the button « Désactiver » (or « Réactiver » when already off, hidden when deactivation is disabled by state 1 or 6). Compact: the menu has « Désactiver » and, in place of « Supprimer… », a non-actionable muted line « Valeur utilisée : suppression impossible. ». | `ref-05-row-in-use` |
| 6 | **Last active of a semantic** | Switch disabled with the reason « C’est la seule valeur active qui équivaut à « {sens} ». Activez-en une autre d’abord. » (`{sens}` = the French semantic name). Only status lists. | `ref-06-row-last-active` |
| 7 | **Inline rename** | See §5.3. Three frames: field open (full text selected), saving (field read-only, `aria-busy`), saved (« Enregistré » 2 s). | `ref-07a/b/c` |
| 8 | **Colour popover** | See §5.4. | `ref-08-colour-popover` |
| 9 | **Validation errors** | See §5.8. Empty label, duplicate label, invalid code, duplicate code. | `ref-09a…d` |
| 10 | **Reorder** | See §5.6 and §5.7: lifted row, drop indicator, keyboard pick-up. | `ref-10a/b` |
| 11 | **Hover / focus** | **Hover** on a row: `--surface-survol` fill at 50 %; the handle appears at full strength (it is at 60 % at rest). **Focus-visible** on a cell: full `--ring` (2 px, 2 px offset) around that cell only, never the row. Each control (handle, chip, label, code, ★, switch, trash, `⋯`) in rest / hover / focus / disabled in one strip. | `ref-11-row-controls` |

« Enregistré » on a row: `check` 14 px (`--statut-succes` on the icon only) + « Enregistré » text-xs secondary, shown
**right-aligned in the label cell's second line** (before any other second-line text), 2 s then a 150 ms fade. The
visible text is `aria-hidden`; the window live region receives « {libellé} : enregistré » (as #42 §3.2).

A row's **saving** state has no visible indicator (the call is local and fast, as #42); the control that triggered it
is inert until the response. The optimistic reorder is the exception (§5.6).

## 5. Flows

### 5.1 Ajouter une valeur

- **Where**: the « Ajouter une valeur » button under the card. Activating it replaces the button with the **add row**
  inside the card, after the last row, `--surface` with a 2 px `--marque-primaire` leading edge. Focus goes to the
  label field.
- **Full layout** (one line): colour chip · « Nom de la valeur » field (flex) · « Équivaut à » select (status lists,
  9.5 rem) or « Code » field (practice areas, 6 rem) · `Ajouter` (primary) · `Annuler` (secondary). Other lists: no third
  field.
- **Compact layout**: line 1 label field full width; line 2 chip, select or code; line 3 buttons, right-aligned.
- **Defaults**: colour = the first palette colour not used in the list, else `bordeaux`; semantic = the semantic of
  the list's default value (so a new prospect stage is « En cours »); code empty. The semantic select lists the
  semantics of that list in French only (`RefList.semantics()`).
- **Help under the add row** (`text-xs`, secondary, one line): status lists « Cette équivalence ne pourra plus être
  modifiée. » (the select's `aria-describedby`); practice areas « Code court facultatif, utilisable dans la numérotation
  des dossiers (Réglages › Numérotation). 1 à 10 lettres majuscules ou chiffres. » (key `ref.add.code_help`; the code field of the add row is described by it, the inline code field of §5.5 by `ref.code.help`). When the chosen semantic is a computed one the help becomes
  « Cette équivalence ne pourra plus être modifiée. Cette valeur sera un statut calculé automatiquement. ».
- **Keys**: `↩` in any field adds; `Échap` anywhere in the row cancels (closes, focus back to the « Ajouter une
  valeur » button). `Tab` order: label → chip → select / code → Ajouter → Annuler → out. The code field uppercases
  as typed and refuses characters outside `A–Z0–9` (they are not inserted; a pasted value is cleaned and truncated
  at 10).
- **Validation**: client-side the same rules as the contract (label 1–100 trimmed; code regex; code unique against the
  loaded list); the first failing field gets focus and its error (§5.8). The server's field errors land under the
  field of the add row. Nothing is sent while a client rule fails; the server stays authoritative and its errors are shown the same way.
- **After a successful add**: the new row appears **at the end**, scrolled into view; the add row **stays open**,
  emptied (label cleared, colour re-preselected as above, semantic kept, code cleared) and **focus returns to the
  label field**, so several values can be added in a row. The new row gets the « Enregistré » mark for 2 s.
  Live region: « « {libellé} » ajoutée à la liste « {liste} », position {n} sur {total}. » (the noun « valeur » is
  feminine in the message because the sentence starts with the value in quotes: see key `ref.announce.added`).
- **While the call runs**: « Ajouter » shows the #41 busy state, fields read-only, `Échap` is ignored.

### 5.2 Make default

Click (or `↩` / `Espace`) on the ★ of an active, non-default value: it fills at once (optimistic), the previous
default's ★ empties, then the response replaces the cache. Live region: « « {libellé} » est maintenant la valeur par
défaut de la liste « {liste} ». ». A failure rolls both ★ back and shows the row error (§5.8). The default ★ is not a
control that unsets (no click effect; the tooltip explains how to change it).

### 5.3 Inline rename

Click on the label or `↩` on the label cell: the label turns into a text field of the same position (`aria-label`
« Nom de la valeur », all text selected, `maxLength` 100). The row's second line is hidden while editing. In compact,
the field spans the whole width under the chip row.

- `↩` or blur saves; `Échap` cancels (the old label returns, focus on the label cell). The value is trimmed; an
  **unchanged** label sends nothing. An **empty** label shows `ref.label_required` at once and sends nothing.
- A counter « {n}/100 » shows from 80 characters (as #43), right-aligned under the field, `aria-hidden`; the field
  carries the limit in its description.
- While saving: field read-only, `aria-busy="true"`, no spinner. On success the field closes, the cell shows the new
  label, « Enregistré » appears, focus stays on the label cell. On failure the field **stays open with the typed
  value**, `aria-invalid="true"`, the message under it (`role="alert"`); focus stays in the field.

### 5.4 Colour popover

The chip opens a popover anchored under it (200 px wide, 12 px padding, radius as the #41 popover):

```
┌──────────────────────┐
│ ● ● ● ● ●            │   5 × 2 swatches, 32 px targets, 12 px dot, 8 px gap
│ ● ● ● ● ●            │
│ Indigo               │   caption: name of the focused or hovered swatch (text-xs)
└──────────────────────┘
```

- `role="radiogroup"` named « Couleur de « {libellé} » », ten `role="radio"` swatches in palette order
  (bordeaux, rouille, ocre, olive, sauge, pin, ardoise, indigo, prune, taupe), roving tabindex, `aria-checked` on the
  current one, accessible name = the colour name (« Bordeaux »). The current colour shows a `check` (white-on-dot
  contrast is not required, it is a mark; it uses `--liste-<c>-fond`) inside the dot and a 2 px `--foreground` ring.
- **Focus-visible** swatch: full `--ring` outside the swatch (2 px, 2 px offset).
- Keys: arrows move (← → along a row, ↑ ↓ between rows, no wrap), `↩` or `Espace` picks and **saves at once**
  (popover closes, focus back to the chip, « Enregistré »), `Échap` closes without change. Picking the current
  colour only closes. Opening focuses the current swatch.
- Add row: the same popover, no save, it only sets the colour of the add row.
- Names (catalog `ref.color.<c>`): Bordeaux, Rouille, Ocre, Olive, Sauge, Pin, Ardoise, Indigo, Prune, Taupe.

### 5.5 Code (practice areas)

Inline like the label (§5.3), `aria-label` « Code ». Uppercased as typed, `A–Z0–9`, 1–10 characters, mono. Empty
clears (sent as `""`). Checks mirror `ref.code_invalid` and uniqueness against the loaded list (`ref.code_taken`),
with the same messages as the server.

### 5.6 Reorder with the mouse

The **handle** is the drag source (`cursor: grab`, `grabbing` while dragging), pointer events, no dependency.

- **Pick-up**: pointer down on the handle then 4 px of movement. The row **lifts**: `--surface` fill, 1 px `--border`,
  a soft shadow (the #41 popover shadow), 2 % scale-up *(proposal)*, it follows the pointer on the vertical axis only
  (clamped to the card). The original slot stays as a 48 px empty slot.
- **Drop indicator**: a 2 px `--marque-primaire` line with a 6 px dot at its left end, between the two rows where the
  row would land (also at the very top and the very bottom); rows animate apart by 150 ms (instant under reduced
  motion). Auto-scroll when the pointer is within 40 px of the section's top or bottom edge.
- **Drop** (release): the row lands in the slot, **one** `ref_reorder` with every id, inactive included. The list is
  optimistic; on error it rolls back and the error shows (§5.8). `Échap` during the drag cancels, releasing outside
  the card also cancels.
- A drag on a non-handle cell does nothing. Text selection is disabled during the drag.

### 5.7 Reorder with the keyboard

On the handle cell (grid focus on the handle):

| Key | Effect |
|-----|--------|
| `Espace` or `↩` | **Pick up** (confirmed from the brief, with `↩` added). The row takes the lifted look, the handle `aria-pressed="true"`, the focus stays on the handle. |
| `↑` / `↓` | Move the picked row one position (stops at the ends, no wrap, no message at the ends beyond the position). The list reflows at once. |
| `Home` / `End` | Move to the first / last position. |
| `Espace` or `↩` | **Drop**: one `ref_reorder`, as the mouse. |
| `Échap` | Cancel: the list returns to its order. |
| `Tab` or blur (D15) | Cancel as `Échap`. |

Live region (polite; the format is spec decision 7's example for the move steps). `{n}` is the 1-based position among
**all** values, inactive ones included (the order that is saved), `{total}` the count of all values:

| Moment | Message (key) |
|--------|---------------|
| Pick up | « « {libellé} » saisie, position {n} sur {total}. ↑ et ↓ pour déplacer, Espace pour déposer, Échap pour annuler. » (`ref.reorder.pickup`) |
| Each move | « {liste} : {libellé}, position {n} sur {total} » (`ref.reorder.move`) |
| Drop | « {liste} : {libellé} déposée, position {n} sur {total}. » (`ref.reorder.drop`) |
| Cancel | « Déplacement annulé. {libellé} reste en position {n} sur {total}. » (`ref.reorder.cancel`) |
| Dropped on its own position | no write, no message beyond the cancel one |
| Failure (rolled back) | the row error of §5.8 is announced by `role="alert"`; the live region says « Déplacement annulé : la liste n’a pas été modifiée. » (`ref.reorder.failed`) |

A refetch (`entity_changed`) while a row is picked up or dragged updates the cache but never moves the picked row; if the set of ids changed meanwhile, the pick-up is cancelled with the `ref.notice.reorder_mismatch` notice. A refetch while an inline field is open never replaces the typed value.

After a failed or cancelled drop the focus stays on the handle. During a pick-up the row has
`aria-roledescription="rangée déplaçable"` (key `ref.reorder.roledescription`).

### 5.8 Validation and row errors

- **Where**: field errors (`label`, `code`, `semantic`) show **under the field**, `circle-alert` 14 px +
  message, `text-xs`, `--destructive`, `role="alert"`, the field `aria-invalid="true"` with a `--destructive` border
  (the #42 inline-error look). Row-level errors (`active`, `is_default`, `in_use`, `semantic_not_deletable`,
  `code_not_editable`, `wrong_list`, a reorder failure) show **under the row** (inside the card, full width, 8 px
  padding, `--statut-erreur-fond` strip, same icon and text, `role="alert"`).
- **Duration**: until the user acts on that row again, edits the field, presses `Échap` in the row, or the list is
  refetched with the value changed. The error is not a toast and does not move other rows.
- **Four frames**: (a) empty label in an open rename, (b) duplicate label on add, (c) invalid code on a practice-area
  row (only reachable through a server answer: the field refuses characters outside `A–Z0–9` and truncates at 10, so typing cannot produce one; draw the message layout), (d) duplicate code (the server's `ref.code_taken`).
- **Focus**: a failed save keeps focus in the field (as #43). A failed ★, switch or delete leaves the focus on the
  control that was used.
- **Rollback**: the control returns to the last confirmed value (★ and switch included).

### 5.9 List-level notices

A notice bar between the maintenance banner and the chooser, full column width: `info` 16 px, text (`text-sm`),
`--statut-info-fond` fill and a 1 px matching border, a « Fermer » icon button (`x`, name « Fermer l’information »),
`role="status"` (polite). It never auto-dismisses; it goes on the next successful action on the list, on a change of
list, or with « Fermer ». One notice at a time (the latest wins).

- `ref.reorder_mismatch` → « La liste « {liste} » a été modifiée dans une autre fenêtre pendant votre déplacement.
  Elle a été rechargée : recommencez si besoin. » (the order is rolled back, the list refetched).
- `not_found` → « Cette valeur a été supprimée dans une autre fenêtre. La liste « {liste} » a été rechargée. ».

### 5.10 Delete

1. **Trash** (or `⋯ › Supprimer…`) opens a `role="alertdialog"`, **26 rem** wide (kit §4):
   - Title: « Supprimer « {libellé} » ? »
   - Body: « Cette valeur sera supprimée de la liste « {liste} ». Cette action est définitive. »
   - Buttons right-aligned, Mac order: « Annuler » (secondary, **initial focus**) · « Supprimer » (destructive).
   - Busy: destructive button shows the spinner (`confirm.busy`), buttons inert, `Échap` ignored.
   - Error: the dialog stays open with the message under the body (`role="alert"`) and focus back on « Annuler ». For
     `conflict ref.in_use` (the value became used meanwhile) the error is followed by a secondary button
     « Désactiver à la place » (calls `ref_deactivate(id, false)`, closes the dialog). For `semantic_not_deletable`
     or `default_not_deletable` the message is the same as the disabled reason.
2. **Success**: the dialog closes, the row disappears (no undo toast, D11). **Focus** moves to the same position's row
   (the next value, else the previous, label cell). Live region: « « {libellé} » supprimée de la liste « {liste} ». ».
3. A delete started on a row that no longer exists answers `not_found` → the notice of §5.9.

### 5.11 Loading, read error, maintenance

- **Loading** (the selected list's query is pending): chooser, help line and header row render at once; the card shows
  **6 skeleton rows** (handle and chip as circles, label bar 140 px, a short bar for the badge, ★ and switch bars),
  `aria-busy="true"` on the grid. « Ajouter une valeur » is hidden. No spinner, no text; after 8 s the read error.
- **Read error**: in the card's place, the #42 error block (`circle-alert` 40 px in the 72 px circle) « Impossible
  d’afficher cette liste », sentence by cause, « Réessayer » (secondary). `Storage`: « Harvey ne parvient pas à lire
  cette liste. Réessayez dans un instant. » Others: « Une erreur inattendue est survenue. Réessayez dans un instant. ».
  The chooser stays usable. `Maintenance` on read: no error block, as #42 §6.5 (last data kept, banner shown).
- **Maintenance**: the #42 banner at the top. Every control is disabled: handle (no pick-up), chip, label, code, ★, switch,
  trash, `⋯`, « Ajouter une valeur », an open add row (it closes and keeps nothing), a picked-up row (cancelled), an
  open rename (the typed value is discarded, as #42). Controls are `aria-disabled` and keep their grid position; their
  reason is the single line « Indisponible pendant la maintenance. » (`aria-describedby`). Reading and the chooser
  still work. A `Maintenance` error from a write shows the banner only, no row error.

### 5.12 Long content

- **100-character label** (frame): full layout clamps to 2 lines with ellipsis; the tooltip (hover and focus on the
  label cell) shows the whole text; in the rename field the counter reads « 100/100 ». Compact and 200 %: the clamp is
  lifted, the row grows.
- **19 values** (Rôles des parties, frame at 100 % and compact): the card is 19 rows high, the section scrolls; the
  select and header are scrolled away, the add button is at the end. The grid keeps its single tab stop, so the
  keyboard reaches « Ajouter une valeur » in one Tab.

## 6. Copy

All keys are flat and sorted in `fr.json`. Existing `error.*`, `confirm.*`, `settings.*` keys are reused. New keys use
the `ref.` prefix; `validation.ref.*` and `conflict.ref.*` are the server messages (§6.8).

### 6.1 Section, chooser and groups

| Key | French |
|-----|--------|
| `ref.intro` | Renommez, recolorez et réordonnez vos valeurs. Un cadenas signale une valeur sur laquelle Harvey s’appuie : vous pouvez la renommer ou la désactiver, mais pas la supprimer. |
| `ref.chooser.label` | Liste |
| `ref.group.status` | Statuts |
| `ref.group.other` | Autres listes |

### 6.2 List names and descriptions (`ref.list.<list>`, `ref.list.<list>.description`)

| List | Name | Description (under the select) |
|------|------|--------------------------------|
| `prospect_status` | Statuts de prospect | Les étapes d’un prospect, du premier contact à la décision. |
| `client_status` | Statuts de client | L’état de la relation avec un client : actif, inactif ou ancien. |
| `matter_status` | Statuts de dossier | Les étapes de la vie d’un dossier, de l’ouverture à la clôture. |
| `invoice_status` | Statuts de facture | Les états d’une facture. Certains sont calculés automatiquement. |
| `provision_status` | Statuts de provision | Les états d’une demande de provision. Certains sont calculés automatiquement. |
| `practice_area` | Domaines d’activité | Les domaines de droit de vos dossiers. Code facultatif, utilisable dans la numérotation. |
| `note_type` | Types de note | Les natures de notes du journal d’un dossier : appel, rendez-vous, courrier… |
| `party_role` | Rôles des parties | Le rôle d’une personne ou d’une société dans un dossier. |
| `affiliation_role` | Rôles de rattachement | La fonction d’une personne au sein d’une société : gérant, associé… |
| `event_type` | Types d’événement | Les natures d’événements de l’agenda : audience, délai, expertise… |
| `prospect_source` | Sources de prospect | La façon dont un prospect vous a connu. |
| `activity` | Activités | Les activités que vous pouvez saisir dans votre temps passé. |
| `payment_method` | Moyens de paiement | Les moyens de paiement des règlements. Les codes sont utilisés par Harvey. |

### 6.3 Semantic names (`ref.semantic.<semantic>`), confirmed (D17)

One name per `RefSemantic`, whichever list:

`open` En cours · `converted` Converti · `lost` Perdu · `active` Actif · `inactive` Inactif · `former` Ancien · `closed`
Clos · `draft` Brouillon · `issued` Émise · `partially_paid` Partiellement payée · `paid` Payée · `cancelled` Annulée ·
`requested` Demandée · `partial` Partielle · `received` Reçue.

Kept as proposed. Genders differ (« Émise », « Clos ») because the badge stands alone and each name is the way the word
reads on its own list (invoice, matter). `cancelled` « Annulée » serves « Annulée par avoir » and the provision.
**Open point for lead**: `Contestée` and `Irrécouvrable` (seed) carry the équivalence `issued`, so they show the hint
« Statut calculé automatiquement » like « Émise »; decision 11 keys the hint on the semantic, so I keep that and do
not special-case labels.

### 6.4 Columns, controls, tooltips and disabled reasons

| Key | French |
|-----|--------|
| `ref.col.handle` | Réordonner |
| `ref.col.color` | Couleur |
| `ref.col.label` | Libellé |
| `ref.col.semantic` | Équivaut à |
| `ref.col.code` | Code |
| `ref.code.help` | Code court facultatif, utilisable dans la numérotation des dossiers (Réglages › Numérotation). |
| `ref.col.default` | Par défaut |
| `ref.col.active` | Actif |
| `ref.col.actions` | Actions |
| `ref.grid.label` | Valeurs de la liste « {liste} » |
| `ref.handle.label` | Déplacer « {libellé} » |
| `ref.color.button` | Couleur de « {libellé} » : {couleur}. Modifier |
| `ref.color.group` | Couleur de « {libellé} » |
| `ref.color.bordeaux` … `ref.color.taupe` | Bordeaux, Rouille, Ocre, Olive, Sauge, Pin, Ardoise, Indigo, Prune, Taupe |
| `ref.label.edit` | Nom de la valeur |
| `ref.label.counter` | {n}/100 |
| `ref.code.edit` | Code |
| `ref.code.empty` | Aucun code |
| `ref.code.readonly_tip` | Ce code est utilisé par les règles de Harvey ; il ne peut pas être modifié. |
| `ref.semantic.badge_tip` | Harvey traite cette valeur comme « {sens} ». Cette équivalence ne peut pas être modifiée. |
| `ref.semantic.locked` | Équivaut à : {sens} |
| `ref.computed` | Statut calculé automatiquement |
| `ref.inactive` | Désactivée |
| `ref.default.make` | Définir « {libellé} » comme valeur par défaut |
| `ref.default.current` | Valeur par défaut de la liste. Pour en changer, choisissez-en une autre. |
| `ref.default.disabled_inactive` | Réactivez cette valeur pour la définir par défaut. |
| `ref.active.label` | Actif |
| `ref.active.aria` | {libellé} : actif |
| `ref.active.disabled_default` | Choisissez d’abord une autre valeur par défaut. |
| `ref.active.disabled_last` | C’est la seule valeur active qui équivaut à « {sens} ». Activez-en une autre d’abord. |
| `ref.delete.button` | Supprimer « {libellé} » |
| `ref.delete.disabled_semantic` | Harvey s’appuie sur cette valeur : vous pouvez la renommer ou la désactiver, mais pas la supprimer. |
| `ref.delete.disabled_default` | Cette valeur est la valeur par défaut. Choisissez-en d’abord une autre pour pouvoir la supprimer. |
| `ref.in_use.button` | Valeur utilisée |
| `ref.in_use.text` | Cette valeur est utilisée dans vos fiches. Elle ne peut pas être supprimée, mais vous pouvez la désactiver : elle disparaît alors des listes de choix et reste affichée sur les fiches où elle est déjà choisie. |
| `ref.in_use.menu_note` | Valeur utilisée : suppression impossible. |
| `ref.menu.label` | Actions de « {libellé} » |
| `ref.menu.deactivate` | Désactiver |
| `ref.menu.reactivate` | Réactiver |
| `ref.menu.delete` | Supprimer… |
| `ref.disabled.maintenance` | Indisponible pendant la maintenance. |

Order of precedence for the **delete** reason (D16, the server's own order): maintenance › équivalence › default › in use (the in-use `info` button replaces the trash only when none of the first three applies). For **deactivation**:
maintenance › default › last active of its semantic. The reason text is both the tooltip (hover and focus, full width
only) and a visually hidden description referenced by `aria-describedby`.

### 6.5 Add row

| Key | French |
|-----|--------|
| `ref.add.button` | Ajouter une valeur |
| `ref.add.label` | Nom de la valeur |
| `ref.add.label_placeholder` | Par exemple : Rendez-vous fixé |
| `ref.add.color` | Couleur |
| `ref.add.semantic` | Équivaut à |
| `ref.add.semantic_help` | Cette équivalence ne pourra plus être modifiée. |
| `ref.add.semantic_help_computed` | Cette équivalence ne pourra plus être modifiée. Cette valeur sera un statut calculé automatiquement. |
| `ref.add.code` | Code |
| `ref.add.code_placeholder` | FAM |
| `ref.add.code_help` | Code court facultatif, utilisable dans la numérotation des dossiers (Réglages › Numérotation). 1 à 10 lettres majuscules ou chiffres. |
| `ref.add.submit` | Ajouter |
| `ref.add.cancel` | Annuler |

The placeholder example is the same on every list: it is an example of a typical label, not a promise.

### 6.6 Delete dialog

| Key | French |
|-----|--------|
| `ref.delete.title` | Supprimer « {libellé} » ? |
| `ref.delete.body` | Cette valeur sera supprimée de la liste « {liste} ». Cette action est définitive. |
| `ref.delete.confirm` | Supprimer |
| `ref.delete.cancel` | Annuler |
| `ref.delete.deactivate_instead` | Désactiver à la place |

### 6.7 Live-region messages

| Key | French |
|-----|--------|
| `ref.announce.default` | « {libellé} » est maintenant la valeur par défaut de la liste « {liste} ». |
| `ref.announce.added` | « {libellé} » ajoutée à la liste « {liste} », position {n} sur {total}. |
| `ref.announce.deleted` | « {libellé} » supprimée de la liste « {liste} ». |
| `ref.announce.deactivated` | « {libellé} » désactivée. |
| `ref.announce.reactivated` | « {libellé} » réactivée. |
| `ref.reorder.roledescription` | rangée déplaçable |
| `ref.reorder.pickup` | « {libellé} » saisie, position {n} sur {total}. ↑ et ↓ pour déplacer, Espace pour déposer, Échap pour annuler. |
| `ref.reorder.move` | {liste} : {libellé}, position {n} sur {total} |
| `ref.reorder.drop` | {liste} : {libellé} déposée, position {n} sur {total}. |
| `ref.reorder.cancel` | Déplacement annulé. {libellé} reste en position {n} sur {total}. |
| `ref.reorder.failed` | Déplacement annulé : la liste n’a pas été modifiée. |

Saves of a label, colour or code reuse `settings.saved_announce` (« {label} : enregistré », `{label}` = the value's
label). The moment is the one of #42: after the write is confirmed.

### 6.8 Notices, loading and read error

| Key | French |
|-----|--------|
| `ref.notice.close` | Fermer l’information |
| `ref.notice.reorder_mismatch` | La liste « {liste} » a été modifiée dans une autre fenêtre pendant votre déplacement. Elle a été rechargée : recommencez si besoin. |
| `ref.notice.not_found` | Cette valeur a été supprimée dans une autre fenêtre. La liste « {liste} » a été rechargée. |
| `ref.loading` | Chargement de la liste |
| `ref.error.title` | Impossible d’afficher cette liste |
| `ref.error.storage` | Harvey ne parvient pas à lire cette liste. Réessayez dans un instant. |
| `ref.error.retry` | Réessayer |

### 6.9 Server error messages: every key of `api-contract.md › Errors`

`validation.ref.*` for `validation` keys, `conflict.ref.*` for `conflict` keys (decision 12). Each message is a
complete sentence, it states what to do when the user can act, and is understood without the field next to it (the
row-level ones are read alone by a screen reader). Existing keys are kept or reworded as marked.

| Kind | Catalog key | Where | French |
|------|-------------|-------|--------|
| validation | `validation.ref.label_required` | under the label | Saisissez un nom pour cette valeur. |
| validation | `validation.ref.label_too_long` | under the label | Ce nom est trop long : 100 caractères au maximum. |
| conflict | `conflict.ref.label_taken` | under the label | Une autre valeur de cette liste porte déjà ce nom. |
| validation | `validation.ref.code_invalid` | under the code | Ce code n’est pas valide. Utilisez de 1 à 10 lettres majuscules ou chiffres, sans espace. |
| conflict | `conflict.ref.code_taken` | under the code | Ce code est déjà utilisé par une autre valeur de cette liste. |
| validation | `validation.ref.code_not_editable` | row | Le code de cette valeur ne peut pas être modifié. |
| validation | `validation.ref.semantic_required` | under the select | Choisissez à quoi cette valeur équivaut. |
| validation | `validation.ref.semantic_invalid` (reworded) | under the select | Cette équivalence n’existe pas. Choisissez-en une dans la liste. |
| validation | `validation.ref.semantic_not_allowed` | under the select | Cette liste n’utilise pas d’équivalence. |
| validation | `validation.ref.semantic_not_deletable` | row / dialog | Harvey s’appuie sur cette valeur : vous pouvez la renommer ou la désactiver, mais pas la supprimer. |
| validation | `validation.ref.default_required` | row | Une valeur par défaut est obligatoire. Pour en changer, définissez-en une autre. |
| validation | `validation.ref.default_inactive` | row | Une valeur désactivée ne peut pas être la valeur par défaut. Réactivez-la d’abord. |
| validation | `validation.ref.default_not_deletable` | row / dialog | Cette valeur est la valeur par défaut. Choisissez-en d’abord une autre pour pouvoir la supprimer. |
| validation | `validation.ref.default_cannot_deactivate` | row | Choisissez d’abord une autre valeur par défaut. |
| validation | `validation.ref.semantic_last_active` | row | Une valeur au moins doit rester active pour cette équivalence. Activez-en une autre d’abord. |
| conflict | `conflict.ref.in_use` | row / dialog | Cette valeur est utilisée : elle ne peut pas être supprimée. Désactivez-la pour la retirer des listes de choix. |
| validation | `validation.ref.in_use` (kept, unchanged) | legacy | Cette valeur est utilisée et ne peut pas être supprimée. |
| validation | `validation.ref.reorder_mismatch` | notice | La liste a changé dans une autre fenêtre. Elle a été rechargée : refaites votre déplacement. |
| validation | `validation.ref.wrong_list` (kept, unchanged: the key is shared with the entity forms, where no list is reloaded) | row | Cette valeur n’est pas disponible pour ce champ. |
| not_found | `error.not_found` (existing « Élément introuvable. ») is **not** used; the ref flow shows `ref.notice.not_found` (§6.8) | notice | see §6.8 |
| maintenance | `error.maintenance` (existing) is not shown on a row; the #42 banner is | banner | « Maintenance en cours » banner |
| any other | `error.<kind>` (existing) | row | e.g. `error.storage` « L’enregistrement a échoué. Réessayez. » |

`reorder_mismatch` shows two texts by design: the notice (§5.9, names the list) and the catalog message above, used
when the notice cannot be shown (a test, or the key reaching a field). A test per key covers the catalog entry.

## 7. Keyboard

### 7.1 Tab order and the grid

`Tab` order in the section: **list select → grid (one stop) → « Ajouter une valeur »** (or, with the add row open,
the add row's fields and buttons in the order of §5.1) → out of the section. If a notice is shown its « Fermer »
button comes right after the select. The grid keeps the position of its last focused cell (roving tabindex, first
visit = the first row's handle).

Grid pattern (`role="grid"`, `aria-rowcount`, rows `role="row"` with `aria-rowindex`, cells `role="gridcell"`,
header row `role="columnheader"`):

| Keys | Action |
|------|--------|
| `↓` / `↑` | Same cell column, next / previous row (stops at the ends, no wrap). |
| `→` / `←` | Next / previous cell of the row (stops at the ends). Cells that do not exist (no badge on a non-status list) are skipped. In compact the cells are: handle, chip, label, ★, `⋯`. |
| `Home` / `End` | First / last cell of the row. |
| `⌘↑` / `⌘↓` | First / last row, same column. |
| `Page↑` / `Page↓` | 8 rows up / down. |
| `↩` | Activates the cell: handle picks up (§5.7); chip opens the popover; label or code opens the inline field; ★ makes default; switch toggles; trash opens the dialog; `⋯` opens the menu; read-only cells do nothing. |
| `Espace` | As `↩` on a button or switch; on the label / code opens the field too. On the handle picks up. |
| Inside an inline field | `↑` `↓` `←` `→` `Home` `End` `⌘↑` `⌘↓` `Page↑` `Page↓` belong to the text field (the grid ignores them); only `↩`, `Échap` and `Tab` act on the grid. |
| `Échap` | Inside an inline field, popover or menu: closes it, focus back on the cell. In the grid at rest: nothing (it never closes the window). |
| `Tab` / `⇧Tab` | Leaves the grid (in an inline field: commits, as a blur, then continues to the **next / previous cell of the row**; after the last cell it leaves the grid). |

A disabled control stays a cell (`aria-disabled`), so ← / → and tooltips still reach it, and `↩` on it announces
nothing and does nothing.

### 7.2 Shortcut decision

**No `⌥⌘↑` / `⌥⌘↓` reorder shortcut** (D13). Reorder is: handle → `Espace` → `↑` / `↓` → `Espace`. `⌘⇧]` / `⌘⇧[`
(sections), `⌘W` and `⌘,` keep their #42 meaning everywhere in the section; an open inline field commits before a
section change (a blur precedes it, as #43).

### 7.3 Focus rules

- Opening the section never moves focus (as #42): the sidebar item keeps it. `Tab` from there lands on the select.
- After an add: label field of the add row (§5.1). After a delete: the next row's label cell. After a rename, colour
  or code save: the cell used. After a failed write: the control used. After a picked-up row is dropped or cancelled:
  its handle.
- Changing the list with the select keeps focus on the select; the grid is replaced and its stop resets to the first
  row.

## 8. Accessibility

### 8.1 Roles and names

| Element | Role / attribute | Accessible name / description |
|---------|------------------|-------------------------------|
| Chooser | native-style select (#41), `aria-describedby` the description | « Liste » |
| Notice | `role="status"` | its text |
| Grid | `role="grid"`, `aria-busy` while loading | `ref.grid.label` (« Valeurs de la liste « Activités » ») |
| Row | `role="row"`, `aria-rowindex`, `aria-selected` never used | — |
| Handle | button in a cell, `aria-pressed` while picked up, `aria-roledescription` on the row | « Déplacer « {libellé} » » (the keys are announced at pick-up, §6.7) |
| Colour chip | button, `aria-haspopup="dialog"` | `ref.color.button` |
| Label / code | button that becomes a text field | « {libellé} » / `ref.label.edit`, `ref.code.edit` |
| Badge | text, not focusable on its own; the cell is | « Équivaut à : {sens} » |
| ★ | button, `aria-pressed` | `ref.default.make`; the current default `ref.default.current` as description |
| Switch | `role="switch"`, `aria-checked`, `aria-disabled` with `aria-describedby` the reason | `ref.active.aria` « {libellé} : actif » (the column header text « Actif » is only the visible label) |
| Trash | button, `aria-describedby` the reason | `ref.delete.button` |
| Disabled controls | `aria-disabled="true"` (focusable), never the native `disabled`, maintenance included (§5.11; this differs from #42, where a row control is natively disabled, because a grid cell must stay reachable) | the reason is always the description |
| Error | `role="alert"`, listed in `aria-describedby` of the field; prefix « Erreur : » (`form.error_prefix`) visually hidden, as the kit | the message |
| Live region | the #42 window-level `role="status"` | §6.7 |
| Delete dialog | `role="alertdialog"` (kit §4), `aria-describedby` the body | the title |

### 8.2 Contrast (AA)

Computed from `brand/generated/tokens.css` (WCAG 2.x relative luminance). Text needs **4.5:1**, non-text (borders,
dots as the only carrier, focus ring) **3:1**.

**Chip dot and badge text, `--liste-<c>` on `--liste-<c>-fond` / on `--surface-fond` / on `--surface-surface`:**

| Colour | Light: on fond | on page | on surface | Dark: on fond | on page | on surface |
|--------|---------------:|--------:|-----------:|--------------:|--------:|-----------:|
| bordeaux | 5.69 | 6.45 | 7.21 | 4.85 | 5.78 | 5.31 |
| rouille | 4.94 | 5.37 | 6.00 | 5.13 | 6.46 | 5.93 |
| ocre | 4.99 | 5.15 | 5.75 | 6.27 | 8.45 | 7.76 |
| olive | 4.99 | 5.02 | 5.61 | 7.04 | 9.88 | 9.07 |
| sauge | 5.04 | 5.20 | 5.81 | 6.43 | 8.68 | 7.97 |
| pin | 5.01 | 5.06 | 5.65 | 7.07 | 10.03 | 9.21 |
| ardoise | 4.83 | 5.18 | 5.79 | 5.32 | 6.82 | 6.26 |
| indigo | 7.18 | 8.25 | 9.22 | 4.94 | 5.73 | 5.26 |
| prune | 5.03 | 5.63 | 6.29 | 4.90 | 5.97 | 5.48 |
| taupe | 4.91 | 5.25 | 5.86 | 5.43 | 6.97 | 6.40 |

All ≥ 4.5:1, so the colours pass as text (the `StatusBadge` uses them for text) and far above 3:1 as dots and rings
on the card surface. The `-fond` tints against the card surface are 1.07–1.30:1: **the tint is decoration, the colour
is never the only carrier** (the label is always present, and in the popover the swatch name is the caption).

**Other pairs the section uses:**

| Pair | Light | Dark |
|------|------:|-----:|
| `--texte-secondaire` on `--surface-surface` (second line, deactivated label, header row) | 6.64 | 6.50 |
| `--texte-secondaire` on `--surface-fond` (help under the select) | 5.94 | 7.08 |
| `--surface-bordure-controle` on `--surface-surface` (field, switch, select borders) | 3.89 | 4.26 |

The deactivated row is therefore `--texte-secondaire` at full opacity (6.64:1 / 6.50:1), not 50 % opacity. The
destructive text on `--statut-erreur-fond` and the `--marque-accent` ring follow #42's table (`ui` rechecks them
once the add row and the row error strip are drawn and lists them in `design/README.md`).

### 8.3 Variants

| Variant | Rule |
|---------|------|
| Light / dark | Every frame in both. The popover swatches and the dot ring are checked in both (above). |
| Reduced motion | Drop reflow, row settle, « Enregistré » fade and lift scale are instant (`--duree` → 0). The lifted row keeps its shadow, no scale. |
| Larger text 150 % / 200 % | Rows, controls and popover use rem and grow. Compact layout from 33 rem (D7), clamp lifted at 200 % (§3.2). The popover keeps 5 × 2 up to 150 % and becomes 2 × 5 at 200 %. |
| Reduced transparency | No impact (all surfaces opaque). |
| VoiceOver reading | « Valeurs de la liste « Statuts de prospect », grille, 6 lignes ». On a label cell: « Contacté, bouton » then the description, e.g. « Équivaut à : En cours ». On a default ★: « Définir « Contacté » comme valeur par défaut, bouton, non enfoncé ». On the current default: « …, enfoncé, estompé » + « Valeur par défaut de la liste… ». |

## 9. What `ui` draws

Page `Settings · Listes de référence` in `Harvey.figcraft` (shared Drive file, never a repo `.figcraft`), English layer
names, French copy, each frame in light and dark. Use the real seeded data (Statuts de prospect, Statuts de facture,
Domaines d’activité, Moyens de paiement, Rôles des parties, Activités).

1. `ref-00-default-760`: the section at 760 × 540 on Statuts de prospect (intro, chooser, description, header row, six
   rows, « Ajouter une valeur »). `ref-00b-chooser-open`: the select open with the two groups.
2. `ref-00c-minimum-640` (compact layout) and `ref-00d-wide-1100`; `ref-12a-text-150` and `ref-12b-text-200`.
3. List kinds: `ref-20-invoice-status` (badges, computed hints, `Contestée` / `Irrécouvrable`),
   `ref-21-practice-area` (editable code), `ref-22-payment-method` (read-only code), `ref-23-other-list` (Activités, no
   badge, no code).
4. Row states `ref-01` … `ref-11` of §4 (one frame per state, strips allowed when states share a list), including the
   control strip (rest, hover, focus, disabled).
5. Colour popover (`ref-08`): current colour marked, focus ring on another swatch, caption.
6. Errors `ref-09a…d`, and the list notices `ref-13a` (reorder mismatch) and `ref-13b` (value deleted elsewhere).
7. Add flow: `ref-14a` closed, `ref-14b` add row on a status list (semantic select open, help), `ref-14c` on practice
   area (code, help), `ref-14d` with errors, `ref-14e` compact add row.
8. Reorder: `ref-10a` mouse drag (lifted row, drop indicator, empty slot), `ref-10b` keyboard pick-up (focus ring on
   the handle, live-region text as an annotation).
9. Delete: `ref-15a` dialog, `ref-15b` dialog busy, `ref-15c` dialog with the `in_use` error and « Désactiver à la
   place »; `ref-15d` compact `⋯` menu with a disabled item and its reason; `ref-15e` the in-use popover.
10. `ref-16` loading, read error, maintenance (banner, every control `aria-disabled`).
11. `ref-17` long content: 100-character label (full and compact) and Rôles des parties (19 rows, scrolled).

`ui` exports PNGs under `design/` and writes `design/README.md` with the element → token map and the contrast table
above (extended to the new pairs, not recomputed from scratch).

## 10. Notes for `front`

- The grid is the one complex widget; build `ReferenceRow` cell-by-cell with a roving `tabindex` held in the grid
  (focused `{row, col}` in state), not per-row.
- `COMPUTED_SEMANTICS` and the delete / deactivate reason precedence (§6.4) are constants with a test.
- The live-region texts of §6.7 are the only text that tests assert verbatim; the catalog keys above are the spec.
- A `role="alert"` error that replaces another is announced once; do not re-render the same message.
- All the error entries of §6.9 (19 `validation` / `conflict` keys, the legacy `in_use` included) are tested through the key → catalog mapping (spec decision 12).
