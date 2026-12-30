# Persons and companies UI (#58)

Spec refs: FR-01, FR-02, FR-03, FR-07, FR-08, §9.2, §9.3, §10, NFR-02, NFR-04, NFR-07, NFR-08. It builds on #41 (UI kit),
#48 (links), #50 to #53 (editor, mentions, autosave, focus mode), #54 to #56 (backend). All are merged. The branch starts at
`294cb73e`, which contains #56.

## Goal

The lawyer browses, creates and edits persons and companies: two lists, two detail pages, two quick-create modals, contact
points, notes, affiliations from both sides, archive / restore and a guarded hard delete.

**No backend work is planned**, so `back` has no task and there is no new `api-contract.md`. The contracts are those of
`persons-and-contact-points-backend`, `companies-backend` and `affiliations-person-company-backend` (`api-contract.md` in
each feature folder), and the types are in `ui/src/bindings.ts`. If `front` finds a gap, it tells `lead`, who decides.

## Where this adds to or differs from the issue

1. **The detail page is the edit form.** Its fields are always editable and autosave. There is no separate "edit" form:
   creation is the quick-create modal, everything else is edited on the page.
2. **The identity-fields switch is built here.** The setting `contacts.person_identity_fields_enabled` exists since #54, but no
   screen changes it. Réglages › Général gets a « Contacts » group with this one switch.
3. **Mention search sources (addition).** #51 left the wiring of `@` to the issue that ships each entity. Persons and
   companies are registered here, so `@` finds them in every editor.
4. **A combobox joins the UI kit (addition)**: the kit has none, and the legal form and the affiliation pickers need one.
5. **Removing an affiliation asks for a confirmation**, with no *Annuler* toast. An undo would have to create the link again, and the
   server refuses that when its role has been deactivated.
6. The issue calls #56 open; it is closed and merged.

## Decisions

### Data layer

1. **Place.** Everything is in `ui/src/features/contacts/`, registered from its `index.ts`. `app/routes.tsx` swaps the four
   placeholders for the real pages. `useHarveyNavigation` already maps `harvey://person|company/{id}` to them.
2. **Query keys**: `["person", id]`, `["person", "list", …]`, and the same with `company`. `DERIVED` is extended so that:

   | Event | Also invalidates | Why |
   | --- | --- | --- |
   | `person_company` | `person`, `company` | affiliations, and the names in the lists |
   | `contact_point` | `person`, `company` | the issue asks for it |
   | `person` | `company` | name and archived flag of the other side |
   | `company` | `person` | same |
   | `ref_value` | `person`, `company` | role label, colour, deactivated flag |

3. **Lists load every match.** `*_list` returns at most 500 rows: the hook reads the first page, then the others in parallel up to
   `total`. The table is virtualised. The server does the search and the filters (it also finds a secondary email, a phone in
   any format, a SIRET); the page sorts, because the server sorts by name and dates only. The previous rows stay on screen
   while a new search runs.
4. **One writer per record.** Every write of a person or a company from this window goes through one mutation scope per record. It
   sends the `updated_at` of the cached record when it starts, and its answer replaces the cache. Fields, contact points and
   archive therefore never conflict with each other. Notes keep the contract of `useRichTextAutosave`: they send the version of
   their session, and a version moved by another field is rebased silently.
5. **No silent overwrite, refetch included.** A refetch updates the fields the user has not touched. If the stored value of a field
   changed since the user began to edit it, the field is not saved: it shows the conflict notice (« Cet élément a été modifié
   entre-temps. ») with the user's text kept and a retry. The same applies to an open contact-point form. This is stricter than
   the firm profile form (#43), whose next save would go through.
6. **Autosave of plain fields** follows #43: debounce 600 ms, save on blur and `↩`, `Échap` reverts, « Enregistré » on the field,
   the server's error under its field. SIREN, SIRET and VAT number save together, on blur or `↩`. The website too saves on blur or `↩`
   only: the server accepts a half-typed address. The visual parts of
   `FirmProfileForm` (feedback, held note, conflict notice) move to the UI kit and that form uses them from there, unchanged in
   behaviour.
7. **Nothing typed is lost**: a pending field is flushed on unmount, on a route change, on `pagehide` and on quit, through the
   flush registry of #52, which learns to hold something else than an editor session.
8. **Errors.** Every key of the three contracts has a French message in the catalog, and a test proves it. A
   `contact_points.<index>.<field>` error goes to that field of that point. `*.has_linked_data` and the
   `affiliation.*` conflicts have their own text. An unknown key falls back to `error.<kind>`.

### Lists

9. **Columns** as in the issue. Personnes: Nom (« Nom Prénom »), Profession, Courriel, Téléphone, Sociétés. Sociétés: Nom, Forme
   juridique, SIREN (grouped digits), Ville, Personnes rattachées. All are sortable. The default sort is Nom, the sort is
   persisted per view (`contacts.persons`, `contacts.companies`).
10. **Filters**: « Afficher les archivés » on both; a multi-select « Forme juridique » on Sociétés, whose options are the
    legal forms found in the list.
11. **Going back to a list** finds its search, filters and archived switch as they were. They live in memory only.
12. `⌘F` focuses the search, `⌘N` opens the page's own modal, `↩` opens the row. No multi-select and no bulk action: the issue
    asks for none.

### Creation

13. **Two modals in the « + » menu**, « Nouvelle personne » and « Nouvelle société », on `QuickCreateModal`. Person: last name
    (first focus), first name, civility, profession, email, phone. Company: name (first focus), legal form, SIREN, email, phone. Only
    the last name or the name is required. Email and phone become the primary points of their kind. `↩` creates, then opens
    the page.
14. **Legal form** is a combobox with free text and the suggestions of the issue.

### Detail pages

15. **Person**: identity (civility, first and last name, profession), optional identity fields, contact points, affiliations,
    roles in matters (an empty placeholder until #71 / #73), notes. **Company**: identity (name, legal form, SIREN, SIRET, VAT number,
    website), « Siège social », contact points, affiliated persons, notes. Notes come last on both, because they have no length limit. The client
    section (#59) is not shown; the design keeps a place for it.
16. **Optional identity fields** (birth date, birth place, nationality) are rendered only when the setting is on. When it is off,
    the page shows a link to Réglages › Général, the same whether or not values are stored, so it reveals nothing. While the setting is
    loading or its read fails, they stay hidden.
17. **Contact points** are edited in an inline form with « Enregistrer » and « Annuler », not autosaved: the server
    refuses a half-typed email. Set as primary, move and remove apply at once; remove has an *Annuler* toast. Each operation is
    applied to the latest stored list, which is sent whole. Reordering works with the mouse and the keyboard, inside a kind. Leaving the page with a changed form asks first; quitting
    Harvey drops it, since only « Enregistrer » saves a point.
18. **« Siège social »** is the first address with that label (the backend's rule). The company page shows it in its own block and
    leaves it out of the other points; saving that block creates or changes the point.
19. **Website**: a field, plus an open button through `openLink`. The server accepts `https` only; a value typed without a scheme
    gets `https://` before it is sent.
20. **Notes**: `RichTextEditor` variant `document` in `FocusMode`, with `useRichTextAutosave`, `SaveStatus` and `AutosaveNotice`,
    keyed by record.
21. **The window title** is « Personnes · Harvey » or « Sociétés · Harvey », never the contact's name, which would show in Mission
    Control or in a screen share.
22. **A record that does not exist** (`not_found`, or deleted while open) shows an « élément supprimé » page with a link to the list.

### Affiliations

23. **One editor, both sides**: a dialog with the other party (search combobox, live records only), the role (`RefValuePicker` on
    `affiliation_role`, active roles, plus the current one when it was deactivated), start and end dates, « Contact principal ». The
    other party is fixed when editing, as the server requires.
24. **Rows**: name of the other side as a link, role badge, dates, « Contact principal », « Archivé » when it applies. Active and past
    ones are separated, in the server's order.
25. **Setting a primary contact** clears the previous one on the server; the refetch shows it. The dialog says so beforehand.

### Archive and delete

26. **Archive** keeps the user on the page, which then shows the « Archivé » banner with « Restaurer », and shows the toast with
    *Annuler*. Undo and « Restaurer » both call `*_restore`. An archived record stays editable, as the backend allows.
27. **Hard delete** is in the page's « … » menu, behind `ConfirmDialog`. On success the app goes to the list. On `*.has_linked_data`
    the dialog explains the refusal and offers to archive instead (no such offer when it is already archived).

### Privacy and accessibility

28. No name, value or id in console logs. No browser storage.
29. Everything works from the keyboard, with French labels (*vouvoiement*) from the catalog, visible focus, and changes
    announced by live regions.

## Design

`design/contacts-ux.md` holds the layout, the behaviour and the French copy; its §13 lists the kit changes. It wins over this file on
a detail of presentation. Rows and pages say « Archivée » (both nouns are feminine); the kit's switch stays « Afficher les archivés ».

## Out of scope

Clients and prospects (#59), duplicate warnings (#60), matter roles (#71, #73), E2E (#61), creating a company or a person from inside
the affiliation dialog, bulk actions.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | ux | UX spec `design/contacts-ux.md`, from `ux-brief.md` | — |
| 2 | ui | Hi-fi frames in Harvey.figcraft, exports, token map | 1 |
| 3 | front | Data layer without screens: queries, per-record writes, field autosave logic, flush, `DERIVED`, error messages, mention sources | — |
| 4 | front | Lists, quick-create modals, combobox, routes, identity-fields switch | 2, 3, **your validation of the design** |
| 5 | front (opus) | Detail pages: identity, contact points, notes, archive / restore / delete | 4 |
| 6 | front | Affiliation editor and sections, both sides | 5 |

Task 3 draws nothing, so it respects "design before any UI code" and runs while the design is made. Tasks 4 to 6 are created
only once you have validated the frames.

Ownership: `front` owns `ui/**`. `ux` and `ui` write under this feature's `design/`; `ui` also owns `docs/design-file.md` and
`scripts/check-design-file*` for the new pages, and `brand/` if an asset is needed.

## Acceptance criteria

- The design is validated by the user before task 4 starts.
- Lists: every column sorts; the legal-form filter, the quick search and the archived switch work, alone and combined; `⌘F`, `⌘N`,
  arrows and `↩` work; more than 500 rows load completely; 3 000 rows stay within the kit's render budget.
- Detail pages show and edit everything of decision 15. The optional identity fields are absent from the DOM when the setting is
  off, stored values included.
- Creation from the « + » menu and `⌘N`, keyboard only; validation errors land on the right field.
- Contact points: add, edit, remove, undo, reorder, set primary. Affiliations: add, edit, remove from both sides; a deactivated role
  shows on its link and is not offered.
- Conflicts: a field changed elsewhere during an edit is never overwritten (tested for a stale write and for a refetch that comes
  first); a field save followed by a notes save, and the reverse, show no conflict.
- Archive with *Annuler*, restore, delete, delete refused with linked data.
- `entity_changed` for `person`, `company`, `contact_point` and `person_company` refreshes the open list and page.
- Vitest + Testing Library with mocked IPC for all of the above; frontend coverage ≥ 90 %; `lint-ui`, `test-ui` and the type check pass.
