# UX brief: matters (#73)

The matter is where the lawyer spends the day. Same user and same feel as #58 and #59: keyboard first, sober, warm, native Mac,
French with *vouvoiement*, accessible (NFR-07).

Read first: `spec.md` (settled; tell `lead` if a decision does not work) and `api-contract.md`. Then, under `.orchestrator/features/`:

- `clients-and-prospects-ui-including-prosp/design/clients-ux.md` and its `README.md`: lists, tabs, page header, modals, dialogs
- `persons-and-companies-ui-lists-detail-pa/design/contacts-ux.md`: page frame, record fields, affiliation dialog, notes, archive
- `shared-ui-components-data-table-quick-cr/design/kit-ux.md`: table, filters, modal, toasts, form kit
- `editor-focus-mode-and-50-page-performanc/design/` and `editor-autosave-and-optimistic-concurren/design/`: the editor

**Same patterns here. Describe only what differs.** Fields, limits and error keys: the contracts of #70 and #71.

## Deliverable of `ux`: `design/matters-ux.md`

Layout, states, behaviour, focus order, keyboard map, VoiceOver announcements, and **every French string as a catalog key and its
text**, including one message per error key of the two contracts. Then hand off to `ui`. Fictitious, realistic data.

## Deliverable of `ui`

Frames in the shared **Harvey.figcraft** on Google Drive (rules in `docs/design-file.md`; never a file in the repository), on a new page
**Matters**, between Prospects and People. What shows on another surface goes on its page: Clients (Dossiers tab, archive dialog), People
and Companies (matter roles). New masters go on Components. #72 edits the same file: read it again just before saving.

Add the page to `docs/design-file.md`, the Read me page and `scripts/check-design-file.ts` with its test, then run the check. Export PNGs
to `design/`, light and dark, and write `design/README.md`: element → token or class, sizes, icons, and a WCAG AA contrast table for
both themes. Names in English, UI copy in French.

**Glyph**: a custom « matter » glyph on the 24 grid with the Lucide stroke (§8.1), readable at 14, 16 and 20 px, next to
`folder-open` for comparison. Master on Components, SVG under `brand/`.

## Screens and states

1. **List**: default, each filter, filters combined, quick search, archived shown, empty (first matter), no result, loading, error,
   long titles, narrow window. Settle the widths, which columns drop first, and how « Ouverts / Clos » lives beside Statut.
2. **« Nouveau dossier »**: empty, client search (clients and prospects told apart, no match), client already chosen, filled, submitting,
   server error.
3. **Reference in the modal**: waiting for a client, preview, loading after a change, manual, back to automatic, taken, area missing, area
   without a code, client without a short code. This is the hard part: the user must see why there is no reference and what to do.
4. **Page header**: open, closed, archived, prospect's matter, archived client, no practice area, 200-character title, title being
   edited, title error, loading, read error, deleted, narrow, text at 150 %. Show the timer and pin slots once filled, and say how the
   header looks with them empty.
5. **Tabs**: two tabs, then all seven at 960 px and at 150 %.
6. **Résumé**: empty, short, very long, saving, conflict notice, focus mode.
7. **Parties**: empty, one, many, the three kinds, long names, archived contact, deactivated role, party with every detail and with none.
   Settle what a line shows and what it folds.
8. **Party dialog**: add and edit for each kind, contact search, no match, new person, new company (with the room of the duplicate
   warning), switching kind after typing, each error, duplicate, changed elsewhere. Removal confirmation.
9. **« Modifier la référence… »**: default, taken, empty.
10. **Client › Dossiers**: empty, open and closed, with archived ones, archived client.
11. **« Rôles dans les dossiers »** on a person and a company: none, several, same matter twice, archived matter, long title.
12. **Client archive dialog**: one and several open matters, box ticked, error. Toasts after it, with the count, and after *Annuler*.
13. **Toast** « Dossier archivé » with *Annuler*.

## Points to watch

- « dossier » is also the word for a folder in the backup screens: no string may be ambiguous.
- Two statuses can share a colour. The label always carries the meaning.
- « Clos » is the semantic in the filter and also the label of a default status: the two must not be confused.
- A matter has no « Supprimer » anywhere. Removing a party never removes a person or a company.
- Nothing suggests that the client of a matter can be changed.
- Agreements: « dossier », « client », « statut » are masculine; « partie », « référence », « personne », « société » feminine.
