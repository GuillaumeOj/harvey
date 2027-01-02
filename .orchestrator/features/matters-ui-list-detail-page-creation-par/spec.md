# Matters UI: list, page, creation, parties (#73)

Spec refs: FR-08, FR-13, FR-20 to FR-23, FR-43, §8.1, §9.1 to §9.3, NFR-02, NFR-04, NFR-07, NFR-08. It builds on #41 (UI kit),
#50 to #53 (editor), #58 and #59 (contacts and clients UI), #70 and #71 (matters and parties backend), all merged. The branch
starts at `d4f4332a`, the head of `main`.

## Goal

The lawyer lists, creates and works on matters. The matter page is the hub of the app: later features add their tabs to it
without editing it. The feature also fills the places that wait for matters on the client, person and company pages.

`api-contract.md` has the one backend change. The existing commands are in the contracts of
`matters-backend-reference-status-and-clo` and `matter-parties-backend`.

## Points to approve

These go beyond the issue, differ from it, or settle something it leaves open.

1. **« Annuler » after a client archive also restores the matters archived with it (backend change).** Today
   `client_restore` restores no matter, so undoing the archive of a client and its 12 matters would leave the 12 archived.
   `client_archive` returns the ids it archived, and `client_restore` accepts them, in one transaction. « Restaurer » on the
   client page, later, still restores the client alone.
2. **The checkbox « Archiver aussi les dossiers ouverts (n) » is not ticked by default**, as in the service. With no open
   matter there is no dialog: the client is archived at once, as today.
3. **The matter page shows only the tabs that exist**: Résumé and Parties for now. The issue says both « empty placeholders »
   (design) and « tabs not yet registered are not shown » (scope): the scope wins. The client page keeps its « Bientôt
   disponible » tabs. The design still proves that seven tabs fit.
4. **The addresses stay in French**: `/dossiers`, `/dossiers/$id`, `/dossiers/$id/$tab`, not `/matters`. The sidebar and
   `harvey://matter/{uuid}` already use them.
5. **A party is edited in a dialog with « Enregistrer »**, like an affiliation (#58), not in a side sheet: the kit has no
   sheet, and owner, role and court details are checked together.
6. **Creating a person or a company from the party dialog happens inside it**, with the fields and the duplicate warning of
   #58 and #60: two stacked modals are not possible in the kit. The contact is created first, then the party. If the party is
   refused, the contact exists and stays chosen, so a retry does not create it twice.
7. **The custom « matter » glyph of §8.1** replaces Lucide's `folder-open` wherever a matter is shown (sidebar, « + » menu,
   mentions). `ui` draws it in the Lucide style; you validate it with the frames.

## Decisions

### Data

1. **Place**: `ui/src/features/matters/`. It reuses the record machinery of `features/contacts/` (one writer per record, field
   autosave, rich-text adapter, list and detail frames, archive), by making it accept `matter`. A matter has no hard delete: the
   type says so, and no « Supprimer » shows. Nothing is copied.
2. **Keys**: `["matter", id]`, `["matter", "list", …]`, `["matter", "preview", …]`, `["matter_party", "list", matterId]`.
   `DERIVED` gains:

   | Event | Also refreshes |
   | --- | --- |
   | `matter` | `person`, `company`, `ref_value` |
   | `matter_party` | `person`, `company`, `ref_value` |
   | `person`, `company` | `matter`, `matter_party` |
   | `client` | `matter` |
   | `ref_value` | `matter`, `matter_party` |
   | `numbering_scheme`, `numbering_counter` | `matter` (the preview) |

3. **Rules read semantics**, never labels. Labels and colours are the user's.
4. **No silent overwrite**: every write carries the version it was based on. Fields and summary of one matter share its version and
   its writer, so a title saved during a summary save is not a conflict.
5. **Every error key** of both contracts has a French message, and a test proves it. « Cette référence est déjà utilisée. » for
   `matter.reference_taken`. No title, reference, name or search in logs.
6. Dates `jj/mm/aaaa`. References and n° RG in JetBrains Mono.

### List (`/dossiers`)

7. Columns: **Référence, Intitulé, Client, Statut, Domaine, Ouvert le**. All sort; Statut follows the order of its list; Client sorts
   by last name. Default: Référence, latest first.
8. **Filters**: « Ouverts / Clos » (by semantic), Statut, Domaine, Client (one, by search), « Afficher les archivés ». They add up.
   Nothing is filtered at first. The options of Statut and Domaine are the active values, plus deactivated ones still in use.
9. Quick search on reference and title, by the server. The page loads every match and sorts, as in #58. `⌘F`, `⌘N`, `↩`, the restored
   search and the states (empty, no result, loading, error, only archived) work as in #58.

### Creation (« Nouveau dossier »)

10. Fields, in order: client, title, practice area, status, opening date, reference. Client and title are required. Status starts
    on the default the server would take (the list default if `open`, else the first active `open` value); date on today.
11. **Client picker**: search over live clients **and** prospects, told apart. No match offers « Nouveau client », which opens that
    modal instead of this one, after the usual « Abandonner la saisie ? ». The client page then has « Nouveau dossier ».
12. **Reference**: a read-only preview that follows client and area, with « Modifier ». Editing switches to a free field that starts
    with the preview; « Revenir à la référence automatique » undoes it. An untouched preview is never sent: the server allocates.
    The created page shows the reference that `matter_create` returned. If it differs from the preview, the toast says it.
13. **What the preview lacks**: before a client is chosen, a neutral hint. Then, for `{AREA}`, « choose a practice area » or « this
    area has no code » with a link to Réglages › Listes de choix; for `{CLIENT}`, « this client has no short code » with a link to
    its page. In each case a manual reference unblocks the creation.
14. `↩` creates, then opens the page. The modal can open with a client chosen. It is in the « + » menu, as « Nouveau dossier ».

### Matter page

15. **Header**: reference (mono), title edited in place, client link, status picker, practice area, opening date, « Clos le
    jj/mm/aaaa » when closed, « … » menu. Fields autosave as in #58. The client cannot be changed.
16. **« … » menu**: « Modifier la référence… » (dialog; the taken reference is said on the field), « Archiver » or « Restaurer ».
17. **Slots, empty for now**: `registerMatterHeaderSlot("timer" | "pin", component)` and `registerMatterAction` for « Dupliquer »
    (#74, #75, #85). An empty slot takes no room.
18. **Tab registry**: `registerMatterTab({ id, label, order, component })`, documented in the code. The component gets the matter;
    `id` is the end of the address. The first tab is `/dossiers/$id`. An unknown tab shows the first one. The page does not
    change when a tab is added. Reserved orders: Résumé 10, Parties 20, Notes 30, Agenda 40, Fichiers 50, Temps 60, Facturation 70.
19. **Closing and reopening** are status changes, without confirmation. The server sets and clears the date.
20. **Archive**: toast « Dossier archivé » with *Annuler*. An archived matter has the banner, « Restaurer », and stays editable.
21. An unknown id shows « Élément supprimé ». The window title is « Dossiers · Harvey », without title or client.

### Résumé

22. The document editor of #50 with the autosave, the conflict notices and the focus mode of #52 and #53, as the notes of a person,
    but without a height limit: it is the page's main content. It stays responsive with the 50-page fixture.
23. Leaving the tab, the page or the window saves first.

### Parties

24. **List** in the server's order: name, role, court, chamber, n° RG, other references, notes. The name links to the person or
    company, with « Archivé·e » when it is. A free name has no link.
25. **Dialog**, to add and to edit: kind switch « Personne / Société / Nom libre », role, juridiction, chambre, n° RG, autres
    références, notes (compact editor). Switching kind shows an empty owner; the other fields stay. Exactly one owner is sent.
26. A change made elsewhere meanwhile: the dialog says so and shows the stored values again, as the billing dialog (#59).
27. **Remove**: confirmation, since it cannot be undone. It says that the person or company is kept.

### Client, person and company pages

28. **Client › Dossiers**: the client's matters (reference, title, status, opening date), open ones first, closed after, archived on
    demand; « Nouveau dossier » with the client chosen. `⌘N` on this tab opens the same modal. The disabled « Nouveau dossier »
    button of the header now works. Both are unavailable on an archived client, and say why.
29. **« Rôles dans les dossiers »** replaces its placeholder on the person page and comes to the company page, from `matter_roles`:
    reference, title, role, « Archivé »; each line links to the matter. It has an empty line.
30. **Archiving a client** with open matters opens the dialog of point 2; the count comes from the contract. The toast names what was
    archived, and its *Annuler* restores it all.

### Around

31. **Mentions**: `@` offers matters (« référence · titre », cut at 200 characters), live ones first.
32. **Restore preview** (Réglages › Sauvegarde): it names the number of matters.
33. The messages « liée à d'autres données » of a person, a company and a client also give a matter as an example.
34. `docs/SPEC.md` §9.1 and §10 and `docs/architecture.md` follow the changes.

## Out of scope

Pin and recent matters (#74), duplicate (#75), E2E (#76), the other tabs (#78, #80, #85, #97, #105), search palette (#82), reordering
parties, search by n° RG (#81), filtering the client list by the areas of its matters, editing a short code from the modal.

## Tasks (after approval)

| # | Node | Title | Depends on |
| --- | --- | --- | --- |
| 1 | ux | UX spec `design/matters-ux.md`, from `ux-brief.md` | none |
| 2 | ui | Hi-fi frames in Harvey.figcraft, glyph, exports, token map | 1 |
| 3 | back | `client_archive` and `client_restore` with matter ids, bindings, docs | none |
| 4 | front (opus) | Data layer without screens: records accept `matter`, queries, writes, `DERIVED`, messages, mentions, restore preview | 3 |
| 5 | front | List, route, « Nouveau dossier », glyph | 2, 4, **your validation of the design** |
| 6 | front (opus) | Matter page: header, tab registry, slots, Résumé, archive | 5 |
| 7 | front | Parties tab and dialog | 6 |
| 8 | front | Client tab, client archive dialog, « Rôles dans les dossiers » | 7 |

Tasks 5 to 8 are created only once you have validated the frames (done on 2027-01-02, as drawn). Task 4 draws nothing, so it runs during the design. The
front tasks follow one another: they share `fr.json` and the record machinery.

**Ownership**: `back` owns `crates/**`, the generated `ui/src/bindings.ts` and the backend docs. Its task changes the type that
`clientArchive` returns, so it also adapts the one caller in `features/contacts/api.ts`. `front` owns the rest of `ui/**`. `ux` and
`ui` write in `design/`; `ui` also owns `docs/design-file.md`, `scripts/check-design-file*` and `brand/`.

**Parallel work**: #72 (numbering settings) is in progress and also edits `fr.json`, the settings and `docs/design-file.md`. We rebase
before the pull request and check both together.

## Acceptance criteria

- You have validated the design before task 5 starts.
- List: six columns, every sort, each filter alone and combined, quick search, archived switch, every state, more than 500 rows.
- Creation: generated and manual reference, reference taken, area without code, client without short code, archived client,
  preview different from the result, client already chosen. A refused creation keeps what was typed.
- Page: every header field saves, closing and reopening show and clear the date, a stale version overwrites nothing, archive and *Annuler*,
  unknown id. A tab registered in a test shows at its place without a change to the page; an unregistered one does not show.
- Résumé: autosave, conflict (append and other change), 50-page fixture.
- Parties: add, edit and remove for the three kinds; switching kind sends one owner; duplicate; inactive role; contact created from the
  dialog, then a refused party and a retry create one contact only.
- Client archive: no open matter, box ticked and not ticked; *Annuler* restores exactly what was archived, or nothing.
- `entity_changed` refreshes every open view of the table above.
- Everything works from the keyboard, with French labels and announcements, in light and dark, at 960 px and at 150 % text.
- Vitest with mocked IPC and Rust tests; coverage ≥ 90 % on `ui` and `harvey-core`, ≥ 70 % on `harvey-app`; CI green.
