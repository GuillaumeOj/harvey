# Clients and prospects UX: layout, states, behaviour, keyboard, VoiceOver, copy (#59)

Input to `ui` (frames) and `front` (behaviour). Sources: `spec.md`, `api-contract.md`, the #57 contract, `ux-brief.md`.
Only what differs is described. Anything not restated follows, in this order: `contacts-ux.md` (#58: list, record page,
field autosave, archive, delete), `kit-ux.md` (#41), `dashboard-ux.md` §6, the reorder of #44.

Typography: U+00A0 before `:` `?` `!` `;` and inside « » (tables show plain spaces), `’`, `…`. *Vouvoiement*, no
exclamation mark. Sample data is fictitious. *(proposal for ui)* marks a size `ui` may adjust once drawn.
Section numbers §1 to §14 are those of the brief's list.

## 0. Decisions

| # | Question | Decision | Reason |
|---|----------|----------|--------|
| D1 | Where the Tableau / Kanban switch goes | In the page header, left of « Nouveau prospect ». | The toolbar differs between views and disappears on an empty list; the switch keeps one place. |
| D2 | Column width | `minmax(8.5rem, 1fr)`, at most 18rem, gap 0.5rem. | The 6 default columns fit at 1200 px and at 960 px (collapsed sidebar, 856 px of content), so every drop target is in view without scrolling. |
| D3 | Card: order | Name (with kind icon), expected area, first contact, source. | What the matter is about and how old the lead is decide what to do next; the source rarely does. |
| D4 | Card: missing value | The line is left out, no « — ». | Narrow cards; a dash says nothing without its label. |
| D5 | Keyboard on the board | One card in the Tab order, arrows move between cards and columns, `D` opens « Déplacer vers… ». | A board of 500 cards must not be 500 Tab stops. `D` only acts on a focused card (WCAG 2.1.4). |
| D6 | Header of the client page | Name; « Prospect · Société » + status badge; primary e-mail and phone; actions at the right of the name. | The stage is not readable from a status label, which is the user's. |
| D7 | Tabs | One row, 0.5rem of side padding, no overflow menu; wraps to a second row if it does not fit. | Seven short labels fit at 960 px and 150 %; a hidden tab would be a forgotten tab. |
| D8 | Aperçu order | Suivi, Contact, Facturation. | Status is what changes most; the header already has e-mail and phone; billing is set once. |
| D9 | Conversion from the page | No dialog, like the board (spec point 3). The button's description says it is definitive. | Same action, same rule. |
| D10 | Consumer in the billing dialog | SIREN and N° de TVA are hidden, unless the client has its own value for either: then both show. | Nothing that would be printed on an invoice stays out of sight. |
| D11 | « Follows the contact » | The words « Suit la fiche », and in the dialog « Laissez vide pour reprendre : {valeur} ». | No agreement to get wrong, and visible while typing (a placeholder is not). |
| D12 | New contact in a creation modal | The typed search text pre-fills « Nom ». | No retyping after « no result ». |

**Accepted limit** (`lead`): in « Nouveau client », a **foreign professional** whose contact has no address cannot be
created: the server takes a missing address for France and requires SIREN and VAT number, and the modal has no address.
The modal says how to do it (§11.4).

---

## 1. Lists (Clients, Prospects)

### 1.1 Layout

```
Clients                                                              [+ Nouveau client]
[🔍 Rechercher par nom ⌘F]  [Filtrer]  (•) Afficher les archivés          42 clients
Nom ▲                Personne/Société   Statut        Domaine                Dernière activité
Aubry Hélène         Personne           (Actif)       Droit de la famille    —
Benali Conseil       Société            (Inactif)     Droit des affaires     —

Prospects                                  [▤ Tableau | ▥ Kanban]    [+ Nouveau prospect]
```

Columns:

| Column | Width | Content |
|--------|-------|---------|
| Nom | `minmax(12rem, 2fr)` | `list_name` (« Nom Prénom », or the company name), like Personnes in #58; sorts by it |
| Personne/Société | `9rem` | icon `user` / `building-2` + « Personne » / « Société » |
| Statut | `minmax(9rem, 1fr)` | `StatusBadge` (deactivated = `inactive`); sorts by list order |
| Domaine | `minmax(10rem, 1.5fr)` | label; empty: « — » + hidden « Non renseigné » |
| Dernière activité | `10rem`, tabular | `jj/mm/aaaa`; empty: « — » + hidden « Aucune activité » |

Dropped by table width, in order: Dernière activité (< 50rem), Personne/Société (< 40rem), Domaine (< 31rem). Nom and
Statut always stay. At 960 px and 100 % all five show. Default sort: Nom ascending. The page never orders names by
comparing `display_name`, which starts with the first name. Cards, pages and messages keep `display_name`.

### 1.2 Filters and states

- « Filtrer » (#41 §1.6): **Statut** (multi) and **Domaine** (multi). Options: active values, plus deactivated ones still
  in use (label followed by « désactivé »), in list order. Prospects never offers a `converted` value.
- `/prospects?statut={id}`: table view, that status chip applied, remembered view unchanged. An unknown id is ignored.
- Search: by name only, 250 ms, `maxlength` 200.
- Archived row: pill « Archivé », prefix « Archivé : » (masculine).

| State | Frame |
|-------|-------|
| Default | §1.1 |
| Each filter | chip « Statut : Actif, Inactif », « Domaine : Droit du travail »; count « 3 sur 42 clients » |
| Quick search | field with ×, filtered count |
| Archived shown | switch on, one archived row |
| Empty | header **without** « Nouveau … » (the switch stays on Prospects); `empty.clients.*` / `empty.prospects.*` with its action |
| Only archived, switch off | `table.empty.archived.*` + « Afficher les archivés » |
| No result | `table.empty.filtered.*` |
| Loading | skeleton; rows only when every page has arrived |
| Error | `table.error.*` with `formatAppError` detail, « Réessayer » |
| Narrow window | 960 px, rail sidebar; and 150 % with columns dropped |

Keys, focus and VoiceOver as #58 §1.6. Tab order: [Tableau/Kanban] → « Nouveau … » → search → Filtrer → switch → chips
→ headers → grid. A row reads « Ligne 2 sur 43, Aubry Hélène, Personne, Actif, Droit de la famille, Aucune activité ».

## 2. Tableau / Kanban switch (Prospects)

- A radio group named « Affichage », two segments: `table-2` « Tableau », `kanban` « Kanban ». Selected: filled segment,
  `aria-checked`. One Tab stop; `←` `→` `↑` `↓` select at once; focus stays on the switch.
- Changing it saves `ui.prospects_view`. A failed save: error toast, the view still changes.
- Until the setting is read, neither view renders (no flash of the other one). Only the rendering waits: the list and
  reference reads start at once, and both views read the same unfiltered `client_list` query.

| Toolbar element | Tableau | Kanban |
|-----------------|---------|--------|
| Search | yes | yes, same value |
| Filtrer: Domaine | yes | yes, same value |
| Filtrer: Statut, its chip | yes | hidden; the value is kept for the table |
| Afficher les archivés | yes | hidden |
| Count | « 12 prospects » | « 12 prospects » : cards on the board |

Sorting has no effect on the board. `⌘F` and `⌘N` work in both.

## 3. Kanban at rest

### 3.1 Layout

```
● Nouveau   3 │ ● Contacté  2 │ ● Rendez-vous │ ● Proposition │ ● Converti    │ ● Perdu     1
              │               │   fixé      1 │   envoyée   4 │               │
┌───────────┐ │ ┌───────────┐ │               │               │  ⊕            │ ┌───────────┐
│👤 Inès    […]│ │🏢 Benali […]│               │               │  Déposez un   │ │👤 Marc    │
│ Castel     │ │ Conseil     │ │               │               │  prospect ici │ │ Adam      │
│ Droit de la│ │ Droit des…  │ │               │               │  pour le      │ └───────────┘
│ famille    │ │ 02/03/2026  │ │               │               │  convertir en │
│ 12/03/2026 │ └───────────┘ │               │               │  client.      │
│ Bouche à…  │               │               │               │               │
└───────────┘ │               │               │               │               │
```

- The board fills the height under the toolbar. Column headers stay; **each column scrolls** its cards. The page itself
  does not scroll.
- Columns: one per active status by position, then « Autres statuts » when a card has a deactivated status.
- Narrower than D2 allows (7 columns or more, 150 %): the **board scrolls sideways**, scroll bar always visible while it
  overflows; a cut column at the edge shows that there is more. No snap.
- **Header:** 8px dot in the status colour, label (wraps to 2 lines, then truncates with tooltip), count at the right
  (tabular, muted). `converted` has no count. « Autres statuts » has no dot.
- **Column body:** `--surface-separateur`-like neutral fill, never the status colour *(proposal for ui)*.

### 3.2 Card

`--surface` card, 1px border, 8px padding, 4px between lines. Line 1: kind icon (`user` / `building-2`), name in
`corps-fort` (2 lines, then tooltip), « … » button at the top right (visible always, muted). Then, muted, one line each,
truncated: expected area ; first contact (`jj/mm/aaaa`, tabular, hidden text « Premier contact le ») ; source (hidden
text « Source : »). Missing: left out (D4). In « Autres statuts » a fifth line: the `StatusBadge` `inactive`.
Cards differ in height: the virtualised columns measure them.
Order in a column: latest first contact first, undated last, then by `list_name`.

### 3.3 States

| State | Frame |
|-------|-------|
| At rest, 1200 px | 6 columns, seeded statuses |
| Narrow, 960 px | rail sidebar, 6 columns of 8.5rem, names wrap |
| 150 % | board scrolls sideways, cards grow in height |
| Many cards | one column scrolled, header fixed |
| Empty column | muted « Aucun prospect » at the top of the body |
| `converted` column | never has a card: `user-check` icon + `clients.board.convert_hint` |
| `lost` column | cards as elsewhere (the reason is on the client page) |
| « Autres statuts » | last; hint under its header `clients.board.other_hint` |
| Two `converted` statuses | two hint columns, 7 columns, sideways scroll at 960 px |
| Filtered | filtered counts, chip « Domaine : … »; empty columns say « Aucun prospect » |
| No result | the columns are replaced by `table.empty.filtered.*` |
| No prospect at all | no board: `empty.prospects.*` with its action; the switch stays |
| Only archived prospects | the board with empty columns |
| Loading | 6 column skeletons with 2, 1, 1, 2, 0, 1 card skeletons, `aria-busy` |
| Error | `dashboard.card.error` is not reused: block `clients.board.error_title`, `formatAppError`, « Réessayer » |

A click on a card (pointer moved less than 4px) opens the page. A refetch keeps scroll and focus (by card id).

## 4. Drag

Pointer events, on the whole card except « … ». Starts after 4px. Locked cards cannot be picked up.

| Moment | Look |
|--------|------|
| Picked up | the card follows the pointer (`shadow-flottant`, `grabbing`); its place stays as a dashed empty slot of the same height |
| Over its own column | no change: dropping does nothing |
| Drop strips (below) | laid over the top of the column body, sticky, taking no layout space: cards never move |
| Over an `open` column | tinted body (`--marque-primaire-teinte`), 2px dashed `--ring` border, strip « Déposer ici » at the top |
| Over a `lost` column | same, strip « Déposer pour marquer comme perdu » |
| Over a `converted` column | 2px **solid** `--ring` border, stronger tint, large `user-check`, « Déposer pour convertir en client » and under it « La conversion est définitive. ». The dragged card also carries the badge « Conversion » |
| Over « Autres statuts » (forbidden) | column at 60 %, `not-allowed` cursor, strip « Impossible de déposer ici » |
| Outside every column | card follows, no highlight; release = cancel |
| Auto-scroll | pointer within 3rem of the left or right edge of the board, or the top or bottom of a column body: scroll, faster near the edge |
| Cancel (`Échap`, release outside, pointer lost) | the card returns to its slot (120 ms) |
| Waiting for the server | the card is already in the target column at its sorted place (for `converted`, it stays where it was), 60 %, spinner at the top right in place of « … », `aria-busy`, not draggable |

**Reduced motion:** no transition on lift, return, drop or highlight; auto-scroll stays.
Text is not selectable while dragging. Announce on cancel: `clients.move.cancelled`.

## 5. After the drop

The same function serves drag, menu and, for conversion, the page button.

| Case | What happens | Focus (§6.3) |
|------|--------------|--------------|
| `open`, success | card stays; announce `clients.move.done` | follows the card |
| `converted`, success | card leaves; success toast « Prospect converti en client » with the link « Ouvrir la fiche » (named « Ouvrir la fiche de {name} »). **No « Annuler »** | neighbour |
| `lost` | the card shows in the column, locked, and the reason dialog opens | |
| `client.already_converted` | error toast `conflict.client.already_converted`, board read again | neighbour |
| Billing refused | card goes back; billing dialog (§9.4), « Enregistrer et convertir » | dialog, then card or neighbour |
| `conflict.stale`, status unchanged | silent retry | |
| `conflict.stale`, status changed | board shows the new state; toast `clients.move.changed` | follows the card |
| `not_found` | toast `error.not_found`, board read again | neighbour |
| Other error | card goes back; error toast (`formatAppError`) | back to the card |

Moving between two `lost` statuses opens no dialog: the reason is kept.

### 5.1 Reason dialog

`QuickCreateModal`, title « Marquer comme perdu », text « {name} passera au statut « {status} ». », one textarea
**Motif** (required, 4 lines, `maxlength` 500, counter `form.counter`), submit « Marquer comme perdu »
(busy `firm.saving`). `↩` is a new line, `⌘↩` submits. Focus: Motif → Annuler → submit → ×.
Empty submit: `validation.prospect.lost_reason_required`.
Cancel (`Échap`, ×, Annuler; a typed reason asks « Abandonner la saisie ? »): the card goes back, announce
`clients.move.cancelled`. Submit keeps the card there, announce `clients.move.done`.
While the dialog is open, a refetch never closes it or drops the typed reason. Submit then follows the rows of §5; only
« status changed » differs: the dialog stays, with the `error.conflict` banner, and submitting again records the loss.

## 6. Cards without a mouse

### 6.1 Keys (focus on a card)

| Key | Effect |
|-----|--------|
| `Tab` | the card's « … » button, then out of the board |
| `↑` `↓` | previous / next card of the column (no wrap) |
| `←` `→` | the card at the same rank in the nearest column that has cards, else its last one |
| `Début` `Fin` | first / last card of the column |
| `↩` | open the client page |
| `D` (or `⇧F10`, right click) | open « Déplacer vers… » |

The board has one card in the Tab order: the last focused one, else the first. Focusing a card scrolls it, and its
column, into view. `Tab` order of the page: switch → « Nouveau prospect » → search → Filtrer → chips → card → its « … ».

### 6.2 Menu

Heading « Déplacer vers… », one item per active status in column order, with its colour dot. The current status is
checked and `aria-disabled`. `converted` items come after a separator: « {status} (convertir en client) ». Then a
separator and « Ouvrir la fiche ». `↑` `↓`, `↩`, `Échap` (back to the trigger), first-letter typing: the kit menu.

### 6.3 Focus after a move

- Card stays on the board: the card in its new column.
- Card leaves: next card of the original column, else previous, else the first card of the nearest column that has
  one, else the `h1`.
- Cancel, or error: the card where it was.
- A toast never takes focus; `⌥⌘T` reaches « Ouvrir la fiche ».

### 6.4 VoiceOver

- Board: region « Kanban des prospects », described by `clients.board.help`.
- Column: `h2` « Contacté, 2 prospects » (converted: « Converti, colonne de conversion »), then a list.
- Card: list item with a link named « {name}, {Personne|Société}, {area}, premier contact le {date}, source : {source} »,
  absent parts left out. Button « Déplacer {name} vers… ».
- Waiting: « {name}, déplacement en cours ».
- Announcements (polite): `clients.move.done`, `.cancelled`; toasts say the rest.

## 7. Client page

### 7.1 Frame

```
‹ Prospects
[archived banner]                                                        [Restaurer]
Benali Conseil                    [Convertir en client] [Nouveau dossier] […]
Prospect · Société  (Contacté)
✉ contact@benali.exemple.fr    ☎ 01 44 55 66 77
Aperçu  Dossiers  Notes  Agenda  Fichiers  Facturation  Liens
─────────────────────────────────────────────────────────────
[tab panel]
```

- Column: max 47rem, centred, as #58. Breadcrumb « Clients » or « Prospects » after the stage; sidebar and window title
  too (never the name).
- Actions wrap under the name when they do not fit (960 px at 150 %).
- « Convertir en client » (primary, `user-check`): prospects only, lost ones included. Tooltip and description:
  « La conversion est définitive. ». While running: spinner, « Conversion… ». Success: toast
  `clients.converted` (no link), breadcrumb becomes « Clients », focus to the `h1`. Billing refused: §9.4.
- « Nouveau dossier » (secondary): `aria-disabled`, focusable, tooltip and description « Bientôt disponible ».
- « … » named « Actions sur le prospect » / « … le client »: « Archiver » or « Restaurer », separator, « Supprimer
  définitivement… ».
- E-mail and phone: the primary one, else the first; `ExternalLink` as #58 §5.1. Neither: the line is left out.
- A contact that is itself archived: muted « Fiche personne archivée » / « Fiche société archivée » after the kind.

### 7.2 Tabs

ARIA tabs named « Sections de la fiche », automatic activation: one Tab stop, `←` `→` (wrap) `Début` `Fin` move and
show. Selected: 2px `--primaire` underline and strong text. Each tab is a route; switching **replaces** the history
entry, so back returns to where the page was opened from. The panel is focusable only when it has no control.

### 7.3 Tab order

Breadcrumb → [Restaurer] → « Convertir en client » → « Nouveau dossier » → « … » → e-mail → phone → tabs → panel
(Aperçu: Statut, Motif, Domaine envisagé, Source, Premier contact, Code court, « Ouvrir la fiche … », contact links,
« Modifier » billing). On opening, focus on the `h1`. Conversion date is text, not a stop.

### 7.4 States

| State | Frame |
|-------|-------|
| Client | header without « Convertir »; Suivi with conversion date |
| Prospect | §7.1 |
| Lost prospect | badge « Perdu », Motif in Suivi, « Convertir en client » present |
| Archived | banner `clients.banner.*`, pill « Archivé », everything stays usable |
| New record, almost nothing | no e-mail line, « Non renseigné » fields, `contacts.point.empty`, billing with name only |
| Loading | breadcrumb, title skeleton, tabs, three card skeletons, hidden `contacts.loading` |
| Read error | `contacts.read_error.title`, `formatAppError`, « Réessayer » |
| Deleted | `contacts.gone.*` block, link « Retour aux clients » (to `/clients`: the stage is unknown) |
| Narrow 960 px, 150 % | §7.1 and D7; field labels above controls below 32rem; two tab rows at 200 % |

## 8. Aperçu

Three `SettingGroup` cards, 24px apart (D8).

### 8.1 Suivi (editable, record fields of #58 §8, autosaved)

| Field | Control | Notes |
|-------|---------|-------|
| Statut | `RefValuePicker` | current stage's list, no `converted`. Choosing a `lost` status from another opens §5.1; cancel puts the value back |
| Motif | textarea, 500 | only when lost; saved on blur or `⌘↩` |
| Domaine envisagé | `RefValuePicker`, clearable | |
| Source | `RefValuePicker`, clearable | prospect always; client only with a value |
| Premier contact | `DateField`, clearable | same rule as Source |
| Code court | text, uppercased, 10 | help `clients.field.short_code.help` |
| Converti le | read-only text | client with `converted_at` |

### 8.2 Contact (read-only)

The contact is one cached query (`person_get` / `company_get`, key `["person"|"company", id]`) that also feeds §9 and
§10. Header and Suivi render from `client_get` alone; only this card shows a skeleton while the contact loads.

Plain text, no hover fill, no border: that is what tells it from the fields above. Header action: link
« Ouvrir la fiche » (`arrow-up-right`, name « Ouvrir la fiche de {name} »). Rows: Nom ; then person: Profession ;
company: Forme juridique, SIREN ; then the contact points grouped as #58 §5.1 with pill « Principal », no handle, no
edit, no menu. Under them, muted: `clients.contact.edit_hint.person` / `.company`. Empty: `contacts.point.empty`.

### 8.3 Profil de facturation (read-only, dialog)

Header action « Modifier » (name « Modifier le profil de facturation »). Rows: Type de client, Nom, Adresse, SIREN,
N° de TVA: the resolved `billing` values. A value with no own value on the client has a muted « Suit la fiche » after
it (icon `link`, the words are the marker). Missing: « Non renseigné ». A professional client in France missing SIREN
or VAT number (the company lost it): muted note `clients.billing.incomplete` with `triangle-alert`.

## 9. Billing dialog

`QuickCreateModal`, title « Profil de facturation », submit « Enregistrer » (`contacts.point.save`, busy `firm.saving`).

| Field | Rules |
|-------|-------|
| Type de client | radio, horizontal: « Professionnel » / « Particulier ». First focus on the checked one |
| Nom de facturation | help: « Laissez vide pour reprendre : {contact name} » |
| Adresse, Complément, Code postal + Ville, Pays | group « Adresse de facturation », one help above it: « Laissez vide pour reprendre l’adresse de la fiche : {one line} » or `clients.billing.no_contact_address`. Pays: combobox of #58, default France. No line, postal code or city = follows the contact, Pays ignored |
| SIREN | professional. Company with a SIREN: help « Laissez vide pour reprendre : 732 829 320 » |
| N° de TVA | professional; same help |

- « (facultatif) » shows on Nom and the address fields, and on SIREN and N° de TVA **unless** client (or converting) +
  professional + billing country France or no address. The country is that of the own address, else the contact's.
  The marker updates as type and country change.
- An empty field that follows a contact value counts as filled.
- Errors under their field; `vat_siren_mismatch` under N° de TVA. Focus on the first. `conflict.stale`: banner
  `error.conflict`, untouched fields take stored values.
- Professional → Particulier keeps stored SIREN and VAT visible (D10) until emptied. A hidden field is not sent.
- Hints come from the query of §8.2. The contact’s address is `billing.address` when the client has no own one. When it
  has, one tested function in `ui/src/features/contacts` mirrors the server’s choice (primary, else a company’s « Siège
  social », else the first), used here and in §11.4.
- After save: announce `clients.billing.saved`, focus on « Modifier ».

### 9.4 From a refused conversion

An information notice at the top of the dialog body: `clients.billing.convert_banner`. The returned error is already under its field, which
has focus. Submit « Enregistrer et convertir » (busy `clients.converting`): saves, then converts to the status asked for.
A second billing refusal shows on its field. Another conversion error shows in the banner; what was saved stays saved.
Cancel: nothing converted, card back to its column (board) or focus on « Convertir en client » (page).

## 10. Liens tab, « Bientôt disponible » tabs

```
PERSONNE (or SOCIÉTÉ)
  👤 Hélène Aubry                                  (link)
SOCIÉTÉS (or PERSONNES RATTACHÉES)
  Atelier Aubry     (Gérant)   Depuis le 01/03/2021   (Contact principal)
```

Read-only rows of #58 §7.1 without buttons; « En cours » / « Passés » as there. Empty:
`contacts.affiliation.empty_person` / `_company`. Each name is a link to its page.
The five other tabs: centred block `page.placeholder.title` (`h2`) + `page.placeholder.body`, until
`registerClientTab` replaces one.

## 11. « Nouveau client » and « Nouveau prospect »

`QuickCreateModal`, submit « Créer ». Registered in the « + » menu (icons `users`, `user-plus`).

### 11.1 Parts, in order

1. **Contact** (search, chosen contact, or new contact)
2. *[slot for the #60 duplicate warning, directly under the new contact's fields]*
3. The record's fields

**Search:** required combobox « Contact », placeholder « Nom d’une personne ou d’une société ». Server search of both,
200 ms, live only, first 10 of each, under the group headings « Personnes » and « Sociétés », each option with its icon,
name and muted second text (profession / city), so the two are told apart by heading, icon and read « {name}, personne ».
No result: `clients.create.no_contact`. Under the field, always: « Nouvelle personne » and « Nouvelle société »
(secondary buttons).

**Chosen:** a row with icon, name, « Personne » / « Société », and « Changer » (returns to the search, text kept).
An archived contact has the « Archivée » pill after its name, whatever the way it was chosen; it can still be used.
« Changer » keeps what was typed; the type, SIREN and N° de TVA belong to their contact and are emptied when another one (chosen or new) takes its place.

**New person / company:** `h3` « Nouvelle personne » / « Nouvelle société », link button « Chercher un contact
existant », then the fields of #58 §9. Nom pre-filled from the search text (D12), focus on it. Going back keeps both the
search text and what was typed.

### 11.2 Record fields

| Prospect | Client |
|----------|--------|
| Source (facultatif) | Domaine envisagé (facultatif) |
| Premier contact (today; can be emptied) | Type de client: Professionnel / Particulier (company → Professionnel, person → Particulier; follows the contact until the user picks) |
| Domaine envisagé (facultatif) | SIREN (professional) |
| | N° de TVA (professional) |

A **new company** has its own SIREN field already: the client SIREN field is not shown, and that one loses
« (facultatif) » when the client is professional. A **new person** or an existing contact shows the client SIREN field
(sent as `billing_siren`). On an existing company, SIREN and N° de TVA have the « reprendre » help when the company has
the value, and an empty field then counts as filled (§9).

### 11.3 Contact that already has a record

As soon as it is chosen (`person_get` / `company_get`), a notice under it (`role="alert"`):
`clients.create.exists.{person|company}.{client|prospect}`, plus `clients.create.exists.archived` when the record is
archived, and the link « Ouvrir la fiche » (closes the modal, opens the page). The record fields are hidden, « Créer » is `aria-disabled` and
described by the notice. `client.already_exists` from the server shows the same notice.

### 11.4 Errors, required numbers, keys

- No contact on submit: `validation.client.contact_required` under « Contact ».
- `new_person.*` / `new_company.*` errors go to the field named after the prefix, with the #58 messages.
- With a new company, `client.professional_requires_siren` (field `billing_siren`) goes under the company's SIREN
  field, the only one shown.
- Professional client, French (or no address): SIREN and N° de TVA have no « (facultatif) ». Help under N° de TVA:
  `clients.create.foreign_help` (see `lead` note in §0). A contact with a foreign address: both optional.
- `↩` creates (in an open combobox it chooses first). Then: modal closes, page opens, focus on the `h1`, toast
  « Client créé » / « Prospect créé ».
- Tab order: Contact → Nouvelle personne → Nouvelle société → record fields → Annuler → Créer → ×.
- Opened with a contact (§12): chosen row shown, focus on the first record field.
- VoiceOver: « 4 résultats » (`combobox.count`); the notice is read on appearing.

## 12. « Fiche client » on a person and a company

`SettingGroup` `h2` « Fiche client », after coordonnées and rattachements, before « Rôles dans les dossiers » (person) or
notes (company).

| State | Content | Actions |
|-------|---------|---------|
| No record | « Aucune fiche client. » | « Faire de ce contact un prospect », « Faire de ce contact un client » (secondary, open §11 with the contact) |
| Prospect | « Prospect » + status badge | link « Ouvrir la fiche prospect » |
| Client | « Client » + status badge | link « Ouvrir la fiche client » |
| Archived | same + pill « Archivée » | same link |

Buttons wrap. They follow rattachements in the Tab order. An archived contact keeps both buttons.

## 13. Dashboard card « Prospects actifs par statut »

`dashboard-ux.md` §6 unchanged. Data: `prospects_by_status`. Seeded sample: Nouveau 4, Contacté 3, Rendez-vous fixé 2,
Proposition envoyée 3 (indigo, ardoise, pin, ocre: unchanged, the legend carries the meaning). « Voir tout » →
`/prospects`. Each legend row links to `/prospects?statut={id}`, except « Autres », which is plain text. A deactivated
status keeps its name. Empty: « Aucun prospect actif. ». `null`: `dashboard.card.error` + « Réessayer ». Loading:
`dashboard-ux.md` §6.3.

## 14. Archive and delete

- **Archive:** at once; banner, pill « Archivé », toast « Client archivé » / « Prospect archivé » with *Annuler*
  (`contacts.archive.undone`). Focus stays on « … ».
- **Restore:** toast « Client restauré » / « Prospect restauré ». Focus as #58 §10.
- **Delete:** `ConfirmDialog`, focus « Annuler ». Title `clients.delete_title.*`, text `clients.delete.text.*` (says the
  person or company is kept), button `confirm.delete_forever`. Success: the list of the stage, focus on `h1`, toast
  « Client supprimé » / « Prospect supprimé ».
- **Refused** (`client.has_linked_data`): the neutral dialog of #58 §10: `contacts.delete.refused_title`,
  `conflict.client.has_linked_data`, « Fermer », « Archiver à la place ». Already archived:
  `contacts.delete.refused_archived`, « Fermer » only.

---

## 15. Copy

Plurals are `<key>.one` / `.other`. *(change)* replaces an existing value.

### 15.1 Reused as they are

`nav.clients`, `nav.prospects`, `page.title_suffix`, `page.placeholder.*`, `empty.clients.*`, `empty.prospects.*`
(their `action` is the button, menu entry and modal title), `empty.personnes.action`, `empty.societes.action`,
`table.*`, `quick_create.*`, `confirm.*`, `toast.*`, `form.*`, `combobox.*`, `error.*`, `link.*`, `dashboard.see_all*`,
`dashboard.card.*`, `firm.saving`, `firm.field.siren|postal_code|city|country|address_line1|address_line2`,
`contacts.field.name|profession|legal_form|vat_number`, `contacts.empty_value`, `contacts.loading`,
`contacts.read_error.title`, `contacts.gone.title|text`, `contacts.action.*`, `contacts.archive.undone`,
`contacts.delete.refused_title|archive_instead`, `contacts.point.*`, `contacts.group.companies|persons|points`,
`contacts.affiliation.*`, `a11y.close`.
Under another name in this file: « Personne » / « Société » = `contacts.affiliation.field.person|company`; tabs
« Dossiers », « Agenda », « Facturation » = `nav.dossiers|agenda|facturation`; « Notes » = `contacts.group.notes`;
« Nouveau dossier » = `empty.dossiers.action`; « Bientôt disponible » = `page.placeholder.title`. Column « Statut » =
`clients.field.status`; group « Profil de facturation » = `clients.billing.title`; the submit « Marquer comme perdu » =
`clients.lost.title`. The dashboard's screen-reader « prospects » = `clients.noun.prospect.*`.

### 15.2 Lists and board

| Key | French |
|-----|--------|
| `clients.search` | Rechercher par nom |
| `clients.noun.client.one` / `.other` | client / clients |
| `clients.noun.prospect.one` / `.other` | prospect / prospects |
| `clients.column.kind` | Personne/Société |
| `clients.column.area` | Domaine |
| `clients.column.last_activity` | Dernière activité |
| `clients.no_activity` | Aucune activité |
| `clients.view.label` | Affichage |
| `clients.view.table` | Tableau |
| `clients.view.board` | Kanban |
| `clients.board.label` | Kanban des prospects |
| `clients.board.help` | Flèches pour passer d’une carte à l’autre, Entrée pour ouvrir la fiche, D pour déplacer. |
| `clients.board.column.one` / `.other` | {status}, {count} prospect / {status}, {count} prospects |
| `clients.board.column.convert` | {status}, colonne de conversion |
| `clients.board.other` | Autres statuts |
| `clients.board.other_hint` | Statuts désactivés. Vous ne pouvez rien y déposer. |
| `clients.board.empty_column` | Aucun prospect |
| `clients.board.convert_hint` | Déposez un prospect ici pour le convertir en client. |
| `clients.board.error_title` | Impossible d’afficher le kanban |
| `clients.card.first_contact` | Premier contact le {date} |
| `clients.card.source` | Source : {source} |
| `clients.card.pending` | {name}, déplacement en cours |
| `clients.card.move` | Déplacer {name} vers… |

### 15.3 Drag and moves

| Key | French |
|-----|--------|
| `clients.drop.here` | Déposer ici |
| `clients.drop.lost` | Déposer pour marquer comme perdu |
| `clients.drop.convert` | Déposer pour convertir en client |
| `clients.drop.convert_final` | La conversion est définitive. |
| `clients.drop.convert_badge` | Conversion |
| `clients.drop.forbidden` | Impossible de déposer ici |
| `clients.move.menu_title` | Déplacer vers… |
| `clients.move.menu_convert` | {status} (convertir en client) |
| `clients.move.done` | Prospect {name} déplacé vers {status}. |
| `clients.move.cancelled` | Déplacement annulé. |
| `clients.move.changed` | Le statut de {name} a été modifié entre-temps. Le kanban a été mis à jour. |
| `clients.open_record` | Ouvrir la fiche |
| `clients.open_record_of` | Ouvrir la fiche de {name} |
| `clients.converted` | Prospect converti en client |
| `clients.converting` | Conversion… |
| `clients.lost.title` | Marquer comme perdu |
| `clients.lost.text` | {name} passera au statut « {status} ». |

### 15.4 Client page

| Key | French |
|-----|--------|
| `clients.stage.client` | Client |
| `clients.stage.prospect` | Prospect |
| `clients.contact_archived.person` | Fiche personne archivée |
| `clients.contact_archived.company` | Fiche société archivée |
| `clients.action.convert` | Convertir en client |
| `clients.actions.client` | Actions sur le client |
| `clients.actions.prospect` | Actions sur le prospect |
| `clients.tabs.label` | Sections de la fiche |
| `clients.tab.overview` | Aperçu |
| `clients.tab.files` | Fichiers |
| `clients.tab.links` | Liens |
| `clients.group.follow_up` | Suivi |
| `clients.group.contact` | Contact |
| `clients.group.record` | Fiche client |
| `clients.field.status` | Statut |
| `clients.field.lost_reason` | Motif |
| `clients.field.area` | Domaine envisagé |
| `clients.field.source` | Source |
| `clients.field.first_contact` | Premier contact |
| `clients.field.short_code` | Code court |
| `clients.field.short_code.help` | 1 à 10 lettres majuscules ou chiffres. |
| `clients.field.converted_at` | Converti le |
| `clients.contact.edit_hint.person` | Les coordonnées et les notes se modifient sur la fiche de la personne. |
| `clients.contact.edit_hint.company` | Les coordonnées et les notes se modifient sur la fiche de la société. |
| `clients.banner.client` | Client archivé le {date}. Il est masqué dans les listes. |
| `clients.banner.prospect` | Prospect archivé le {date}. Il est masqué dans les listes et dans le kanban. |
| `clients.gone.back` | Retour aux clients |

Archived pill and row prefix: `table.archived.badge`, `table.archived.sr_prefix` (client, prospect);
`table.archived.badge.feminine` in « Fiche client ».

### 15.5 Billing

| Key | French |
|-----|--------|
| `clients.billing.edit` | Modifier |
| `clients.billing.edit_label` | Modifier le profil de facturation |
| `clients.billing.title` | Profil de facturation |
| `clients.billing.type` | Type de client |
| `clients.billing.professional` | Professionnel |
| `clients.billing.consumer` | Particulier |
| `clients.billing.name` | Nom de facturation |
| `clients.billing.address` | Adresse de facturation |
| `clients.billing.follows` | Suit la fiche |
| `clients.billing.fallback` | Laissez vide pour reprendre : {value} |
| `clients.billing.fallback_address` | Laissez vide pour reprendre l’adresse de la fiche : {address} |
| `clients.billing.no_contact_address` | La fiche n’a pas d’adresse. |
| `clients.billing.incomplete` | Il manque le SIREN ou le numéro de TVA. Complétez-les avant de facturer ce client. |
| `clients.billing.saved` | Profil de facturation enregistré. |
| `clients.billing.convert_banner` | Complétez le profil de facturation pour convertir ce prospect en client. |
| `clients.billing.submit_convert` | Enregistrer et convertir |

### 15.6 Creation, « Fiche client », dashboard, archive and delete

| Key | French |
|-----|--------|
| `clients.create.contact` | Contact |
| `clients.create.contact_placeholder` | Nom d’une personne ou d’une société |
| `clients.create.no_contact` | Aucun contact ne correspond. |
| `clients.create.change` | Changer |
| `clients.create.search_instead` | Chercher un contact existant |
| `clients.create.exists.person.client` | Cette personne a déjà une fiche client. |
| `clients.create.exists.person.prospect` | Cette personne a déjà une fiche prospect. |
| `clients.create.exists.company.client` | Cette société a déjà une fiche client. |
| `clients.create.exists.company.prospect` | Cette société a déjà une fiche prospect. |
| `clients.create.exists.archived` | La fiche est archivée. |
| `clients.create.foreign_help` | SIREN et numéro de TVA sont obligatoires en France. Pour un client étranger, créez d’abord un prospect, saisissez son adresse de facturation, puis convertissez-le. |
| `clients.created.client` | Client créé |
| `clients.created.prospect` | Prospect créé |
| `clients.record.none` | Aucune fiche client. |
| `clients.record.make_prospect` | Faire de ce contact un prospect |
| `clients.record.make_client` | Faire de ce contact un client |
| `clients.record.open_prospect` | Ouvrir la fiche prospect |
| `clients.record.open_client` | Ouvrir la fiche client |
| `dashboard.prospects_by_status.title` | Prospects actifs par statut |
| `dashboard.prospects_by_status.total.one` / `.other` | actif / actifs |
| `dashboard.prospects_by_status.empty` | Aucun prospect actif. |
| `dashboard.prospects_by_status.other` | Autres |
| `dashboard.prospects_by_status.row.one` / `.other` | {status}, {count} prospect, {share} % / {status}, {count} prospects, {share} % |
| `clients.archived.client` | Client archivé |
| `clients.archived.prospect` | Prospect archivé |
| `clients.restored.client` | Client restauré |
| `clients.restored.prospect` | Prospect restauré |
| `clients.deleted.client` | Client supprimé |
| `clients.deleted.prospect` | Prospect supprimé |
| `clients.delete_title.client` | Supprimer ce client ? |
| `clients.delete_title.prospect` | Supprimer ce prospect ? |
| `clients.delete.text.person` | Le suivi et le profil de facturation de « {name} » seront supprimés définitivement. La personne, ses coordonnées et ses notes sont conservées. Cette action est irréversible. |
| `clients.delete.text.company` | Le suivi et le profil de facturation de « {name} » seront supprimés définitivement. La société, ses coordonnées et ses notes sont conservées. Cette action est irréversible. |

### 15.7 Server errors: one message per key of the two contracts

| Server key | Catalog key | French |
|------------|-------------|--------|
| `client.contact_required` | `validation.client.contact_required` | Choisissez un contact ou créez-en un. |
| `client.cannot_revert_to_prospect` | `validation.client.cannot_revert_to_prospect` | Un client ne peut pas redevenir prospect. |
| `prospect.convert_required` | `validation.prospect.convert_required` | Pour ce prospect, utilisez « Convertir en client ». |
| `client.status_wrong_stage` | `validation.client.status_wrong_stage` | Ce statut ne convient pas à cette fiche. Choisissez-en un autre. |
| `ref.wrong_list` | `validation.ref.wrong_list` (exists) | Cette valeur n’est pas disponible pour ce champ. |
| `ref.inactive` | `validation.ref.inactive` *(change: it spoke of a « rôle »)* | Cette valeur est désactivée. Choisissez-en une autre. |
| `prospect.status_not_converted` | `validation.prospect.status_not_converted` | Ce statut ne permet pas de convertir un prospect. Choisissez-en un autre. |
| `prospect.lost_reason_required` | `validation.prospect.lost_reason_required` | Saisissez le motif. |
| `client.too_long` | `validation.client.too_long` | Ce texte est trop long. |
| `client.first_contact_date_invalid` | `validation.client.first_contact_date_invalid` | Cette date n’existe pas. Saisissez-la au format jj/mm/aaaa. |
| `client.short_code_invalid` | `validation.client.short_code_invalid` | Saisissez de 1 à 10 lettres ou chiffres, sans accent ni espace. |
| `client.country_invalid` | `validation.client.country_invalid` | Ce pays n’est pas valide. |
| `client.siren_invalid` | `validation.client.siren_invalid` | Ce SIREN n’est pas valide. Il comporte 9 chiffres. |
| `client.vat_number_invalid` | `validation.client.vat_number_invalid` | Ce numéro de TVA n’est pas valide. Il commence par le code du pays ; en France : FR, une clé de 2 chiffres, puis le SIREN. |
| `client.vat_siren_mismatch` | `validation.client.vat_siren_mismatch` | Les 9 derniers chiffres du numéro de TVA doivent être le SIREN. |
| `client.professional_requires_siren` | `validation.client.professional_requires_siren` | Le SIREN est obligatoire pour un client professionnel en France. |
| `client.professional_requires_vat` | `validation.client.professional_requires_vat` | Le numéro de TVA est obligatoire pour un client professionnel en France. |
| `client.limit_invalid` | `validation.client.limit_invalid` | La liste n’a pas pu être chargée. Réessayez. |
| `conflict.stale` | `error.conflict` (exists) | Cet élément a été modifié entre-temps. |
| `client.already_exists` | `conflict.client.already_exists` | Ce contact a déjà une fiche client ou prospect. |
| `client.already_converted` | `conflict.client.already_converted` | Ce prospect est déjà client. |
| `client.short_code_taken` | `conflict.client.short_code_taken` | Ce code est déjà utilisé par une autre fiche. |
| `client.has_linked_data` | `conflict.client.has_linked_data` | Cette fiche est liée à d’autres données. Elle ne peut pas être supprimée. Vous pouvez l’archiver : elle sera masquée dans les listes et vous pourrez la restaurer. |
| `person.has_linked_data` | `conflict.person.has_linked_data` *(change)* | Cette personne est liée à d’autres données, par exemple un rattachement ou une fiche client. Elle ne peut pas être supprimée. Vous pouvez l’archiver : elle sera masquée dans les listes et vous pourrez la restaurer. |
| `company.has_linked_data` | `conflict.company.has_linked_data` *(change)* | Cette société est liée à d’autres données, par exemple un rattachement ou une fiche client. Elle ne peut pas être supprimée. Vous pouvez l’archiver : elle sera masquée dans les listes et vous pourrez la restaurer. |

`contacts.delete.refused_archived` *(change, now also for clients)*: « Cette fiche est liée à d’autres données. Elle ne
peut pas être supprimée. Elle est déjà archivée, donc masquée dans les listes. »
The `person.*`, `company.*` and `contact_point.*` keys reached through `new_person` / `new_company` have their #58
messages. `not_found` (client, person, company, ref_value) → `error.not_found`, or `validation.reference_missing` under
a list field; `permission_denied` → `error.permission_denied`; unknown keys → `error.<kind>`.

## 16. Kit changes for `front`

Reuse the #58 record parts (`DetailFrame`, `RecordActions`, `GonePage`, the pills, `SkeletonRows`, `lists/cells`), made to
accept a client (spec decision 1).

1. A segmented control as a variant of the radio-group primitive (§2); a shared tab list (§7.2).
2. The undo toast’s action becomes a general one (label + run, reached with `⌥⌘T`), « Annuler » being one. A toast with an
   action is never collapsed (today two equal success messages within 1 s make one, which would drop the second link).
3. A list frame (toolbar, chips, states, query state) taken out of `DataTable`, with a table or a board as its body.
4. The pointer-drag core taken out of `useRowReorder`, for rows and cards.
5. Combobox: group headings (§11.1).
6. `openQuickCreate` accepts opening arguments, handed to the modal; here the chosen contact (§12).

## 17. Frames for `ui`

Each in light and dark, 1200 × 800 unless said. This is the only frame list. Names: `clients-*`, `prospects-*`, `record-*`, `dashboard-*`.

**Page Clients**
- `clients-01..10` list: default, status filter, area filter, search, archived shown, empty, only archived, no result,
  loading, error; `clients-11` narrow 960; `clients-12` text 150 %
- `record-20..29` page: client, prospect, lost prospect, archived, new and almost empty, loading, read error, deleted,
  narrow 960, text 150 %; `record-30` « … » menu; `record-31` lost-reason field
- `record-40` billing dialog: professional following the contact; `-41` consumer; `-42` own values; `-43` errors sheet (SIREN invalid, VAT invalid, mismatch, SIREN required, VAT required, too long);
  `-44` foreign client; `-45` refused conversion
- `record-50` Liens; `-51` « Bientôt disponible »
- `clients-60..69` « Nouveau client »: empty, search open, no result, new person (#60 slot), new company, contact chosen
  professional, existing record, existing archived record, errors (with SIREN and VAT required), opened with a contact
- `record-70` archive banner and toast; `-71` delete dialog (person, company); `-72` both refusals, one sheet

**Page Prospects**
- `prospects-01` table default (switch, button); `-02` Statut filter open (no `converted`). Other states are as Clients
- `prospects-15` switch sheet (both states, focus)
- `prospects-20..32` kanban: at rest, 960, 150 %, many cards, empty column, « Autres statuts », two `converted`,
  filtered, no result, no prospect, only archived, loading, error
- `prospects-40..47` drag: picked up, over open, lost, converted, forbidden, auto-scroll, cancelled, waiting
- `prospects-50..55` after drop: converted toast, reason dialog empty / filled / error / conflict banner, already converted, status changed
- `prospects-58` other error toast
- `prospects-60` card focus; `-61` « Déplacer vers… » menu; `-62` cards sheet (all values, only a name, long name, company,
  deactivated status, pending)
- `prospects-70..72` « Nouveau prospect »: empty, contact chosen, existing record

**Other pages**
- People and Companies: `record-80..83` « Fiche client »: none, prospect, client, archived
- Dashboard: `dashboard-90` filled (four statuses), `-91` empty (loading and error are #45’s)
- Components: segmented switch, tab list, kanban column, kanban card, drop strip, toast with action
