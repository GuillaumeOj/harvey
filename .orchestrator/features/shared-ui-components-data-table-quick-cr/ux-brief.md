# UX brief: shared UI kit (#41)

Every list, form and quick-create modal of Harvey uses this kit. The user is a lawyer who lives in the keyboard and
expects a sober, warm, native Mac feel (§8.1, Mail / Notes / Finder lists), fully French with *vouvoiement* and short
plain labels (NFR-05), accessible (NFR-07: keyboard, VoiceOver, light/dark, reduced motion, larger text). Spec decisions
are in `spec.md`; the API in `api-contract.md`. Write `design/kit-ux.md` (states, behaviour, focus order, keyboard
maps, every French string as a catalog key + text), then hand off to `ui` for the frames. Use a sample « Clients »
list (name, person/company, status badge, practice area, last activity) and a sample « Nouveau client » modal as the
content of the frames, with realistic French data (no real persons).

## Data table

- Toolbar above the table: quick search (placeholder, `⌘F` hint), « Filtrer » button, active filter chips (each
  removable, « Tout effacer »), « Afficher les archivés » toggle, result count (`12 clients` / `1 client`; decide
  whether it is shown).
- Header: sortable columns (click and keyboard), one sorted column at a time; asc / desc / back to default? Decide
  the cycle and the indicator. Persisted per view (device-local).
- Filters: select, multi-select, date range (two `jj/mm/aaaa` inputs, quick ranges?), boolean. Decide the popover
  layout and how a chip reads (« Statut : Actif, Inactif », « Créé : 01/01/2026 → 31/03/2026 »).
- Rows: rest, hover, selected, keyboard-focused, selected + focused, archived (visually distinct and labelled
  « Archivé »; hidden unless the toggle is on). Row density: one fixed row height (say it).
- Multi-select: checkbox column (visible always, or on hover / when something is selected?), select-all header
  checkbox (tri-state), bulk action bar (« 3 sélectionnés », actions from the page, « Désélectionner »): where it sits
  and how it enters.
- Keyboard map (spec decision 6): confirm or adjust, and say what VoiceOver announces on focus and on selection.
- Slots: loading (skeleton rows), empty with no data (page's `EmptyState`), empty for a search/filter (« Aucun
  résultat » + « Effacer les filtres »), error (message + « Réessayer »).
- Long content: truncation + tooltip (when it appears, delay).
- 3 000 rows: nothing special visible, but the scroll must feel native; header sticky.

## Quick-create modal

- Shell: title (« Nouveau client »), the form, footer with « Annuler » and « Créer », keyboard hints (`↩ Créer`,
  `Échap Fermer`; `⌘↩` when the focus is in a multi-line field).
- States: empty, filled, validation errors (field-level, focus moves to the first error), submitting (button busy,
  form locked, `Échap` still closes? decide), server error (banner in the modal, form kept).
- Closing with unsaved input: confirm or not? (Autosave is the rule elsewhere; a quick-create is not saved until
  « Créer ».) Decide.
- After success: modal closes, success toast, and the page decides whether to open the new record.

## Toasts

- Success, error, info; archive toast « Client archivé » with **Annuler** and a visible countdown (8 s default): what
  the countdown looks like (bar, ring, seconds?), reduced-motion variant.
- Position, stacking (max 3), pause on hover/focus, how the keyboard reaches *Annuler* (Radix default `F8`; propose a
  better key if any) and what VoiceOver says.
- After *Annuler*: confirmation toast (« Archivage annulé ») or nothing? Undo failure: error toast.

## Confirmation dialog (destructive)

- Title, consequences text (what is lost, that it cannot be undone), « Annuler » + destructive button
  (« Supprimer définitivement »). Initial focus on « Annuler ».
- Typed-confirmation variant: « Saisissez <nom> pour confirmer »; exact-match rule (case? accents? spaces?); button
  disabled until it matches.

## Empty states (§8.1 minimal line style)

Copy (title, one line, primary action label) for: Clients, Prospects, Personnes, Sociétés, Dossiers, Temps,
Facturation, Agenda, Recherche sans résultat; plus « Bientôt disponible » (from #40) on the same component.

## Form kit

Text, rich-text slot (placeholder frame only: the editor is #50), select, reference-value picker (colour chip; a
deactivated value shown on an existing record), date `jj/mm/aaaa`, time 24 h, money `€` (right-aligned, mono font?),
duration (`1h30` hint), toggle, radio group; label, help text, error text, required marker (or « facultatif » on
optional fields: pick one convention), disabled and read-only. Error messages in French for each parser rejection
(money ambiguous, too many decimals, negative not allowed, invalid date, impossible date, invalid time, invalid
duration, minutes > 59) and the generic required / too long.

## Status badge

List palette (`--liste-<couleur>` text/border, `--liste-<couleur>-fond` fill), ten colours, light and dark; size
next to a table row and in a detail header; the « désactivé » marker.

## Questions `ux` settles (write the answer in `kit-ux.md`)

Sort cycle; checkbox column visibility; bulk bar placement; toast keyboard access key; dirty-modal close; typed
confirmation matching rule; required vs optional marker; result count shown or not.
