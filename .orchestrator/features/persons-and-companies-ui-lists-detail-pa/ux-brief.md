# UX brief: persons and companies (#58)

The first real screens of the main window after the dashboard. Clients, prospects and matters (#59, #73) will copy their patterns.
The user is a lawyer who works from the keyboard and expects a sober, warm, native Mac feel, in French with *vouvoiement*, accessible
(NFR-07).

Read first: `spec.md` (the decisions are settled; tell `lead` if one does not work), then these designs under
`.orchestrator/features/`:

- `shared-ui-components-data-table-quick-cr/design/` (`kit-ux.md`): table, modal, toasts, confirmation, form kit, empty states
- `firm-profile-table-service-commands-and/design/`: field autosave, grouped identifiers, conflict notice
- `editor-autosave-and-optimistic-concurren/design/` and `editor-focus-mode-and-50-page-performanc/design/`: notes
- `reference-lists-settings-ui-add-rename-r/design/`: mouse and keyboard reorder
- `app-shell-sidebar-router-toolbar-theme-f/design/`: window, page title, focus after a navigation

Reuse these patterns. Design only what is new. For fields, limits and error keys, see the `api-contract.md` of
`persons-and-contact-points-backend`, `companies-backend` and `affiliations-person-company-backend`.

## Deliverable of `ux`: `design/contacts-ux.md`

Layout, states, behaviour, focus order, keyboard map, VoiceOver announcements, and **every French string as a catalog key and its
text**, including one message per error key. Then hand off to `ui`. Use realistic, fictitious French data.

## Deliverable of `ui`

Frames in the shared **Harvey.figcraft** on Google Drive (`docs/design-file.md` has the rules; never a file in the repo), on two new
pages, **People** and **Companies**, after Dashboard. The switch goes on Settings · General. New masters go on Components. Add the two
pages to `docs/design-file.md`, the Read me page and `scripts/check-design-file.ts` with its test, then run the check. Export the
PNGs to `design/`, light and dark, and write `design/README.md`: element → token or class, control widths, icons (Lucide), and a WCAG AA
contrast table for both themes. Page and layer names in English, UI copy in French.

## Screens and states

1. **Lists** (Personnes, Sociétés): default, legal-form filter, quick search, archived shown, empty, no result, loading, error,
   3 000 rows, narrow window. Settle the column widths and what goes first when space is short; how several companies or persons
   read in a cell (« Martin SARL, +2 »); where the « Nouvelle personne » button sits.
2. **Person page**: identity fields hidden (with the link to Réglages) and shown; everything filled; a new record with only a name;
   archived, with banner and « Restaurer »; loading; read error; deleted record; narrow window; text at 150 %.
3. **Company page**: the same states, with identifiers, website and « Siège social ».
4. **Page layout**: settle one or two columns, the order of the sections, the header (name, civility, « Archivé », « … » menu), and where the
   client section (#59) and the roles in matters (#73) will go. Notes can be long: they must not push the affiliations out of reach.
5. **Fields**: always-editable fields must read as a record, not as a form to fill in. Settle how an empty field looks. States: rest,
   hover, focus, saving, saved, error, conflict, held.
6. **Contact points**: several emails, phones, addresses and others; label (free text with suggestions?); primary marker; inline
   form for each kind; add, edit, remove with *Annuler*, reorder, set primary. Settle grouping by kind or a single list, knowing that there is
   one position order and one primary per kind.
7. **Quick-create modals**: empty, filled, errors (SIREN), legal-form combobox open.
8. **Combobox** (new kit control): closed, open, filtered, loading, no result, keyboard selection, free text (legal form) or a required
   choice (affiliation).
9. **Affiliations**: section with active and past links, empty, archived other side, deactivated role; dialog from each side, add and
   edit, date error, duplicate, overlap, replacement of the primary contact; removal confirmation.
10. **Archive and delete**: archive toast with *Annuler*, delete confirmation (typed or not? settle it), refusal for linked data with
    « Archiver à la place », and the same refusal when the record is already archived.
11. **Réglages › Général**: « Contacts » group with the switch, and a help text that says why these fields are hidden by default (data
    minimisation) and that turning it off hides the stored values without deleting them.

## Points to watch

- The wording must be right for a person and for a company (« Personne archivée », « Société archivée »).
- `↩` creates in a modal; inside an open combobox it chooses the option first.
- Focus after each action: creation, contact point saved or removed, dialog closed, record deleted.
- The empty identity fields must not suggest that hidden data exists.
