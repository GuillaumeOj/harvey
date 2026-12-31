# Clients and prospects UI, with the prospect kanban (#59)

Spec refs: FR-04 to FR-08, FR-13, FR-19, FR-120, §9.2, §9.3, NFR-02, NFR-04, NFR-07, NFR-08. It builds on #41 (UI kit), #45
(dashboard), #57 (client backend) and #58 (persons and companies UI), all merged. The branch starts at `df5d45c0`, the head of `main`.

## Goal

The lawyer browses, creates, follows and edits clients and prospects: two lists, a kanban of prospects where a drop converts or
loses a prospect, a client page with seven tabs, a billing profile, two quick-create modals, a « Fiche client » section on
persons and companies, and the dashboard card « Prospects actifs par statut ».

`api-contract.md` has the backend additions; the existing commands are in the contract of
`clients-and-prospects-backend-stages-bil`.

## Points to approve

These go beyond the issue, or settle something it leaves open.

1. **A contact and its client record are created together or not at all (backend addition).** With two commands, a client refused
   for a missing SIREN would leave an unwanted company behind. `client_create` accepts a new person or company and writes both
   in one transaction.
2. **The column where a prospect is dropped is the status recorded (backend addition).** The user can have several « converted »
   statuses. Today `prospect_convert` always picks the default one, so a drop on another column would record the wrong status.
   It gets an optional status.
3. **A conversion asks for no confirmation**, as the issue says, although it cannot be undone. The column says so during the
   drag (« Déposer pour convertir en client »), and `Échap` cancels the drag. The alternative is a dialog on every conversion.
4. **The billing profile is a dialog with « Enregistrer »**, not autosaved fields like the rest of the page. A professional client
   needs its SIREN and its VAT number at once, so saving field by field would be refused.
5. **The choice between table and kanban is remembered on this Mac** (new device setting). The first time, it is the table.
6. **The duplicate warning of #60** goes in the two new modals, as asked in the comment on the issue. #60 is not merged. If it still
   is not when the rest is ready, this feature ships without the warning, and #60 adds it to the modals.

## Decisions

### Data

1. **Place**: `ui/src/features/clients/`. It reuses the parts of `features/contacts/` (list frame, detail frame, one writer per
   record, field autosave, archive and delete) by making them accept a third entity, not by copying them.
2. **Keys**: `["client", id]` and `["client", "list", …]`. `DERIVED` adds: `person`, `company`, `contact_point`, `person_company`
   and `ref_value` → `client`; `client` → `person`, `company` and the reference lists (`in_use`).
3. **Lists load every match** and the page sorts, as in #58. The server searches and filters.
4. **One writer per record, no silent overwrite**, as in #58, for every write to a client, moves on the board included.
5. **Rules read semantics**, never labels. Labels and colours are the user's.
6. **Every error key** of both contracts has a French message, and a test proves it. No name, reason or value in logs.

### Lists

7. `/clients` lists clients, `/prospects` lists prospects. Columns: **Nom, Personne/Société, Statut, Domaine, Dernière activité**
   (« — » when null). All sort; Statut follows the order of its list. The default sort is Nom, which
   reads « Nom Prénom » for a person (`list_name`), like the Personnes list.
8. **Filters**: status, practice area, « Afficher les archivés ». The options are the active values, plus the deactivated ones still
   in use. `converted` is not offered on Prospects, since no prospect can have it.
9. `/prospects?statut={id}` opens the table filtered on that status, whatever the remembered view. The dashboard card uses it.
10. `⌘F`, `⌘N`, `↩`, the « + » menu and the restored search work as in #58. `⌘N` opens « Nouveau client » on Clients and on a
    client's page, « Nouveau prospect » on Prospects and on a prospect's page.

### Kanban

11. **Columns**: one per active status, by `position`, `converted` and `lost` included. A `converted` column holds no card: it is a
    place to drop. A last column « Autres statuts » appears only when a card has a deactivated status; nothing can be dropped there.
12. **Cards**: name, person or company, source, first contact, expected area. Latest first contact first, undated last, then by name.
    There is no manual order inside a column.
13. The search and the practice-area filter also apply to the board. The status filter and the archived switch do not show there:
    an archived prospect is never on the board.
14. **A move**, by mouse or by menu, goes through one function:

    | Target | Effect |
    | --- | --- |
    | the card's own column | nothing |
    | `open` | `client_update` with the status |
    | `lost` | dialog « Motif » (required, 500 characters at most), then `client_update` with the status and the reason; cancelled: the card goes back |
    | `converted` | `prospect_convert` with that status and the version of the card; the card leaves; toast « Prospect converti en client » with a link to the page |

15. **Refusals**: `client.already_converted` → toast « Ce prospect est déjà client », and the board is read again. A billing error
    → the billing dialog, whose button is « Enregistrer et convertir »; cancelled: the card goes back. `conflict.stale` → the
    record is read again, and the move is retried once if its status has not changed, else the board shows the new state and a toast
    says so. Any other error → the card goes back and a toast shows it.
16. The card moves at once and is locked until the server answers.
17. **Drag with pointer events**, like the reorder of #44: no new dependency, and none of the WKWebView traps of HTML5 drag.
    Auto-scroll sideways and inside a column. `Échap` cancels.
18. **Keyboard**: every card has a menu « Déplacer vers… » with the same targets. Moves are announced, and focus follows the card or
    goes to its neighbour when it leaves the board.
19. Long columns are virtualised: 500 prospects on the board stay within the 100 ms of NFR-04.

### Creation

20. **« Nouveau client » and « Nouveau prospect »**. First the contact: search among persons and companies, or « Nouvelle personne » /
    « Nouvelle société » with the fields of the #58 modals. Then, for a prospect: source, first contact (today by default), expected
    area. For a client: expected area, professional or consumer (company → professional), and SIREN and VAT number when professional.
21. A SIREN typed for a **new** company is stored on the company; for an existing contact, on the client's billing profile.
22. **The contact already has a record**, live or archived: said as soon as it is chosen, with « Ouvrir la fiche », and « Créer » is not
    possible. `client.already_exists` gives the same message.
23. `↩` creates, then opens the page. The modals can open with a contact already chosen.

### Client page

24. `/clients/$id` shows clients and prospects; `harvey://client/{id}` already leads there. The breadcrumb, the sidebar and the window
    title follow the stage. The window title never has the client's name.
25. **Tabs**: `/clients/$id` is Aperçu; `/clients/$id/$tab` the others, in this order: Aperçu, Dossiers, Notes, Agenda, Fichiers,
    Facturation, Liens. The seven are fixed. `registerClientTab({ id, component })` replaces a « Bientôt disponible » tab, so #73,
    #78, #80, #105 and #122 do not edit the page.
26. **Header**: name, kind, status badge, primary email and phone, « Convertir en client » (prospects), « Nouveau dossier » (disabled,
    « Bientôt disponible »), and the « … » menu with archive, restore and delete.
27. **Aperçu**:
    - follow-up, autosaved: status, expected area, source, first contact, short code, reason when lost, conversion date (read-only).
      `lost` opens the reason dialog. `converted` is not in the list: conversion has its own button. Source and first contact show
      on a prospect, and on a client only when they have a value;
    - contact: identity summary and contact points, read-only, with a link to the person or company, where they and the notes are
      edited;
    - billing profile: the resolved values, « Modifier » for the dialog. A value that follows the contact is marked as such.
28. **Billing dialog**: professional or consumer, name, address, SIREN, VAT number. An empty field follows the contact and shows its
    value as a hint. Server errors go to their field.
29. **Liens**: the person or company, and its affiliations, read-only, each a link to its page.
30. **There is no way back to prospect**, anywhere.
31. **Archive** (toast with *Annuler*), **restore** and **hard delete** (`ConfirmDialog`, refusal explained) work as in #58. The
    confirmation says that the person or company is kept.

### Persons, companies and dashboard

32. **« Fiche client »** on the person and company pages, before the matter roles and the notes: stage, status and a link; or, without
    a record, « Faire de ce contact un prospect » and « Faire de ce contact un client », which open the modals with the contact chosen.
33. **Dashboard**: section `prospects_by_status`, live prospects per status of semantic `open`, in list order. The card is the donut
    already validated in #45 (`dashboard-ux.md` §6), with « Voir tout » to `/prospects`. It shows its empty line when there is none.
    The default colours of the statuses are not changed.

## Out of scope

Content of the five other tabs, client-archive cascade (#70, #73), E2E (#61), bulk actions, a manual order of cards, editing a
contact from the client page, creating a client from a duplicate without going through its page.

## Tasks (after approval)

| # | Node | Title | Depends on |
| --- | --- | --- | --- |
| 1 | ux | UX spec `design/clients-ux.md`, from `ux-brief.md` | — |
| 2 | ui | Hi-fi frames in Harvey.figcraft, exports, token map | 1 |
| 3 | back (opus, plan first) | `client_create` with a new contact, status of `prospect_convert`, `prospects_by_status`, view setting | — |
| 4 | front | Data layer without screens: queries, writes, move logic, `DERIVED`, error messages | 3 |
| 5 | front | Lists, routes, quick-create modals | 2, 4, **your validation of the design** |
| 6 | front (opus) | Client page: tabs, Aperçu, billing dialog, Liens, archive and delete | 5 |
| 7 | front (opus) | Kanban | 6 |
| 8 | front | « Fiche client » section and dashboard card | 7 |
| 9 | front | Duplicate warning in the two modals, once #60 is in `main` | 8, #60 |

Tasks 5 to 9 are created only once you have validated the frames. Task 4 draws nothing, so it can run during the design.

Ownership: `back` owns `crates/**` and the generated `ui/src/bindings.ts`, plus `docs/SPEC.md` and `docs/architecture.md` where its
changes need it. `front` owns the rest of `ui/**`. `ux` and `ui` write in this feature's `design/`; `ui` also owns
`docs/design-file.md`, `scripts/check-design-file*` and any asset in `brand/`.

## Acceptance criteria

- You have validated the design before task 5 starts.
- Lists: five columns, every sort, each filter alone and combined, quick search, archived switch, more than 500 rows.
- Kanban, by mouse and by menu, table-driven: open → open, → converted, → lost with, without and with a cancelled reason, same column,
  already converted, billing refused then saved, billing refused then cancelled, stale version, other error, deactivated status, two
  `converted` statuses. Archived prospects are absent.
- Page: header, seven tabs, Aperçu and Liens complete, five placeholders replaceable by one registration. No « retour prospect ».
- Billing: each rule of FR-19 shows on its field.
- Creation: with an existing and a new person and company, for both stages; a refused creation writes nothing; a contact that already
  has a record is caught.
- « Fiche client » on both pages, with and without a record. The dashboard card is fed by `dashboard_get`.
- `entity_changed` for `client`, `person`, `company` and `ref_value` refreshes the open list, board, page and card.
- Everything works from the keyboard, with French labels and announcements, in light and dark.
- Vitest with mocked IPC and Rust tests (fake repositories, `FakeClock`, temporary database) for the above; coverage ≥ 90 % on
  `ui`, `harvey-core` and `harvey-db`; CI green.
