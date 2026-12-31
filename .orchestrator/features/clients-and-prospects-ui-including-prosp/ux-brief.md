# UX brief: clients and prospects (#59)

The lawyer's main working lists. Same user and same feel as #58: a lawyer who works from the keyboard, sober, warm, native Mac, French
with *vouvoiement*, accessible (NFR-07).

Read first: `spec.md` (settled; tell `lead` if a decision does not work) and `api-contract.md`. Then, under
`.orchestrator/features/`:

- `persons-and-companies-ui-lists-detail-pa/design/contacts-ux.md`: lists, page frame, record fields, modals, archive, delete. **Same
  patterns here.** Describe only what differs.
- `shared-ui-components-data-table-quick-cr/design/kit-ux.md`: table, modal, toasts, form kit, `StatusBadge`
- `reference-lists-settings-ui-add-rename-r/design/`: mouse and keyboard drag
- `dashboard-shell-card-framework-and-dashb/design/dashboard-ux.md` §6: the donut, already validated
- `firm-profile-table-service-commands-and/design/`: SIREN and VAT fields

Fields, limits and error keys: `clients-and-prospects-backend-stages-bil/api-contract.md`.

## Deliverable of `ux`: `design/clients-ux.md`

Layout, states, behaviour, focus order, keyboard map, VoiceOver announcements, and **every French string as a catalog key and its
text**, including one message per error key of the client contracts. Then hand off to `ui`. Fictitious, realistic data.

## Deliverable of `ui`

Frames in the shared **Harvey.figcraft** on Google Drive (rules in `docs/design-file.md`; never a file in the repository), on two new pages,
**Clients** and **Prospects**, after Dashboard. The « Fiche client » section goes on People and Companies, the dashboard card on Dashboard.
New masters go on Components. Add the pages to `docs/design-file.md`, the Read me page and `scripts/check-design-file.ts` with its
test, then run the check. Export PNGs to `design/`, light and dark, and write `design/README.md`: element → token or class, sizes,
Lucide icons, and a WCAG AA contrast table for both themes. Names in English, UI copy in French.

## Screens and states

1. **Lists** (Clients, Prospects): default, each filter, quick search, archived shown, empty, no result, loading, error, narrow window.
2. **Table / Kanban switch** on Prospects: its place, its keyboard use, and what the toolbar keeps in each view.
3. **Kanban at rest**: 6 columns at 1200 px, narrow window (how the board scrolls), many cards in a column, empty column, `converted`
   column (never has cards), `lost` column, « Autres statuts », filtered, no prospect at all, loading, error, text at 150 %. Column header:
   label, colour, count. Settle column width, the card's order of information and its missing values.
4. **Drag**: picked up, over an `open`, `lost`, `converted` and forbidden column, auto-scroll, cancelled, waiting for the server. The
   `converted` column must make clear, before the drop, that the prospect becomes a client. Reduced motion.
5. **After the drop**: converted (toast with link), reason dialog (empty, filled, error, cancelled), already converted, billing
   profile missing, status changed elsewhere, other error.
6. **Card without a mouse**: how focus moves between cards and columns, the menu « Déplacer vers… », announcements, focus after each move.
7. **Client page**: client, prospect, lost prospect, archived, new record with almost nothing, loading, read error, deleted, narrow,
   text at 150 %. Settle the header (status, primary contact points, « Convertir en client », disabled « Nouveau dossier », « … ») and the
   tabs: seven of them must fit at 960 px and at 150 %.
8. **Aperçu**: order of the three blocks, read-only against editable fields, a value that follows the contact, the way to the person or
   company page.
9. **Billing dialog**: professional and consumer, values that follow the contact, own values, each error, foreign client (SIREN and VAT number
   optional), opened by a refused conversion (says why; « Enregistrer et convertir »).
10. **Liens** tab, and the « Bientôt disponible » tab.
11. **Modals « Nouveau client » and « Nouveau prospect »**: contact search (persons and companies told apart), no result, new person, new
    company, going back to the search without losing the text, contact already chosen, contact that already has a record (live, archived),
    errors, SIREN and VAT number required. **Keep room for the duplicate warning of #60** under the fields of the new contact.
12. **« Fiche client » section** on a person and a company: no record, prospect, client, archived.
13. **Dashboard card**: as in `dashboard-ux.md` §6, with the four default `open` statuses.
14. **Archive and delete**: the texts, which say that the person or company is kept.

## Points to watch

- Colours come from the user's list: two statuses can share one. The label always carries the meaning.
- « client » and « prospect » are masculine, « fiche », « personne » and « société » feminine: check every agreement.
- The error texts talk about the action (« Ce prospect est déjà client »), never about a semantic or a stage.
- A conversion cannot be undone: no *Annuler* on its toast.
- Nothing suggests that a client can become a prospect again.
