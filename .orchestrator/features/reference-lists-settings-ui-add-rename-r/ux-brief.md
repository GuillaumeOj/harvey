# UX brief: Réglages › Listes de choix (#44; named « Listes de référence » before #330)

Listes de référence is the second section of the Réglages window (#42). It lets the user adapt the 13 lists Harvey
seeds in French (statuses, practice areas, roles, note and event types, sources, activities, payment methods)
without breaking the business rules, which read only each value's **semantic** or code. It is sober and warm (§8.1),
keyboard first (§9.3), fully French with *vouvoiement* (NFR-05), and accessible (NFR-07).

Read first: `spec.md` (decisions 4–14), `api-contract.md` (actions, error keys, client-side rules), #39's seeded
values (issue #39 table, or `crates/harvey-core/src/reference/seed.rs`), and the #42 and #43 designs:
`.orchestrator/features/settings-window-sections-skeleton-own-ca/design/` (`settings-ux.md`, window 760 × 540,
minimum 640 × 460, content column 392–440 px at the minimum, row states, « Enregistré », maintenance banner, loading
and error) and `.orchestrator/features/firm-profile-table-service-commands-and/design/` (inline errors, autosave).
Controls come from the #41 kit (`.orchestrator/features/shared-ui-components-data-table-quick-cr/design/`); the list
colour chip is `LIST_PALETTE` (`ui/src/components/ui-kit/listPalette.ts`).

## What to design

### Layout

- **List chooser** for the 13 lists, grouped « Statuts » (Statuts de prospect, Statuts de client, Statuts de
  dossier, Statuts de facture, Statuts de provision) and « Autres listes » (Domaines d’activité, Types de note,
  Rôles des parties, Rôles de rattachement, Types d’événement, Sources de prospect, Activités, Moyens de paiement).
  The content column is only 440 px at the window minimum, so decide between a popup menu at the top of the
  section and a second column; say why. A one-line description per list (what it is used for) would help; decide.
- **Value table** of the chosen list. Every list: reorder handle, colour, label, default ★, active state, row
  actions. Status lists add a read-only semantic badge; Domaines d’activité add an editable code (e.g. `FAM`, optional, usable in
  matter numbering through `{AREA}`); Moyens de paiement show their code read-only. Decide the column order, widths and what folds
  into a row menu at 640 px (and at 150 % / 200 % text).
- Semantic names in French, one per `RefSemantic`: proposal `open` « En cours », `converted` « Converti », `lost`
  « Perdu », `active` « Actif », `inactive` « Inactif », `former` « Ancien », `closed` « Clos », `draft`
  « Brouillon », `issued` « Émise », `partially_paid` « Partiellement payée », `paid` « Payée », `cancelled`
  « Annulée », `requested` « Demandée », `partial` « Partielle », `received` « Reçue ». Confirm or improve (one name
  per semantic, whatever the list; `open` must read well for prospects and matters).
- A short intro under the section title explaining that labels and colours are free while the system meaning is
  kept? Decide.

### Row states (frames for each, light and dark)

1. **Default** value: filled ★, its deactivate and delete controls disabled with their reason.
2. **Semantic** value (status lists): lock icon and badge; delete disabled with the tooltip « Harvey s’appuie sur cette
   valeur : vous pouvez la renommer ou la désactiver, mais pas la supprimer. »
3. **Computed status** (invoice émise / partiellement payée / payée / annulée; provision partielle / reçue /
   annulée): the hint « Statut calculé automatiquement ». Decide where (under the label, info icon, tooltip).
4. **Deactivated** value: greyed, « Désactivée », reactivation control; ★ disabled.
5. **In use** value: « Supprimer » replaced by « Désactiver », with the « valeur utilisée » explanation (it stays on
   existing records, hidden from pickers). Write that copy.
6. **Last active of a semantic**: deactivation disabled, with a reason. Write it.
7. **Inline rename** (field open, `↩` / `Échap`), then saving and « Enregistré ».
8. **Colour picker** popover: the 10 colours (bordeaux, rouille, ocre, olive, sauge, pin, ardoise, indigo, prune,
   taupe), the current one marked, keyboard focus visible. Should colours have visible names or only accessible
   names? Decide.
9. **Validation errors**: empty label, duplicate label, invalid code, duplicate code.
10. **Drag reorder in progress** (mouse): the lifted row, the drop indicator; and **keyboard reorder** (picked-up
    row, its focus, the live-region text at each step).
11. **Hover / focus** of a row and of each control.

### Flows

- **« Ajouter une valeur »**: where it sits, inline add row or small form, the fields (label; colour; semantic select
  for status lists, preselected on the semantic of the list's default; code for practice areas), keyboard (`↩`
  adds, `Échap` cancels), errors, and what happens after adding (focus, scroll).
- **Delete confirmation** dialog: title, body (names the value), « Annuler » (default focus) and « Supprimer »
  (destructive). Then the row disappears; is there an undo toast (#41 toasts with « Annuler »)? Decide; note that
  undo would mean re-creating the value with a new id and position, so the recommendation is no undo, a clear
  confirmation instead.
- **Make default**: clicking ★ on another value moves the ★; what is announced.
- **List-level notices**: the list changed in another window during a reorder (`ref.reorder_mismatch`), a value
  deleted elsewhere (`not_found`).
- **Loading**, **read error** and **maintenance** (every control disabled under the #42 banner).
- **Long content**: a 100-character label, a list of 19 values (Rôles des parties) with scrolling.

### Copy

Write final French copy for: list names and their descriptions, column headers, semantic names, every action, every
tooltip and disabled reason, the add row, the delete dialog, the live-region messages for reorder and default, and
the error message of **every key** in `api-contract.md › Errors`.

### Keyboard and accessibility

- Tab order through the chooser, the table and the add control; how a row is navigated (one tab stop per row with
  arrow keys inside, or one per control). Decide.
- Keyboard reorder: `Espace` picks up, `↑` / `↓` move, `Espace` / `↩` drop, `Échap` cancels, each step announced.
  Confirm or improve, and say whether a shortcut such as `⌥⌘↑` / `⌥⌘↓` also moves the focused row.
- Disabled controls keep an accessible description of why (`aria-describedby`), and errors are announced.
- AA contrast for the 10 list colours on their `-fond` and on the window background, in both themes; greyed
  (deactivated) rows must stay readable.

## Deliverable

`design/reference-lists-ux.md`: layout, columns per list kind, every state and flow with what changes, keyboard
behaviour, all French copy, and the decisions asked above with a one-line reason each. Then hand off to `ui`, who
builds the frames in Harvey.figcraft on a page `Settings · Listes de référence`.
