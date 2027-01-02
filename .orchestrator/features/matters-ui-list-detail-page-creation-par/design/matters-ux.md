# Matters UX: layout, states, behaviour, keyboard, VoiceOver, copy (#73)

Input to `ui` (frames) and `front` (behaviour). Sources: `spec.md` (settled), `api-contract.md`, `ux-brief.md`, the
contracts of #70 and #71. Only what differs is described. Anything not restated follows, in this order: `clients-ux.md`
(#59), `contacts-ux.md` (#58), `kit-ux.md` (#41), #52 / #53 (notes, autosave, focus mode).

Typography: U+00A0 before `:` `?` `!` `;` and inside « » (tables show plain spaces), `’`, `…`. *Vouvoiement*, no
exclamation mark. Sample data is fictitious. *(proposal for ui)* marks a size `ui` may adjust once drawn.
§1 to §13 are the brief's list; §14 is what surrounds them, §15 the copy.

## 0. Decisions

| # | Question | Decision | Reason |
|---|----------|----------|--------|
| D1 | Column widths, drop order | §1.1. Dropped in this order: Ouvert le, Domaine, Statut, Client. | Reference and title identify a matter; the client does so better than the status, which the « Ouverts / Clos » switch already narrows. |
| D2 | Where « Ouverts / Clos » lives | A segmented control in the toolbar, « Tous · Ouverts · Clos », beside « Filtrer ». Statut stays in the popover. | One click for the most frequent question. Outside the popover, the family « Clos » is not mistaken for the status « Clos ». |
| D3 | Header of the matter page | Reference line (with slots and « … »), title, then a row of labelled values: Client, Statut, Domaine, Ouvert le, Clos le. | Five values need names; a dotted line of bare words does not say what « Clos » is. |
| D4 | Empty header slots | Nothing is drawn and no room is kept: the « … » button sits alone at the right of the reference line. | Spec 17. The line has its height from the « … » button, so filling a slot moves nothing vertically. |
| D5 | What a party line shows | Shown: name, role, « Archivée », juridiction, chambre, n° RG, one line of other references. Folded: notes. | Court and RG number are looked up at a glance; notes are long. |
| D6 | Reference field | One block of fixed place, last in the form: a value line and a hint line that always says why. §3. | The user must see why there is no reference and what to do, without an error before they did anything. |
| D7 | Practice area at creation | Not preselected, even if the list has a default. | A silently chosen area would go into the reference for good. |
| D8 | Client at creation | Under the field: « Le client ne pourra pas être modifié ensuite. » | Said once, where the choice is made. The page says nothing and offers nothing. |
| D9 | Switching the party kind | Each kind keeps its own owner until the dialog closes; only the shown one is sent. | A new kind starts empty (spec 25), and switching back by mistake loses nothing. |
| D10 | `⌘N` on a matter page | « Nouveau dossier », on every tab of this feature. | #73 asks for it. A later tab can take the chord for its own records, as #78 does for notes. |
| D11 | Client › Dossiers « Nouveau dossier » | The header button serves the tab; the tab repeats it in its empty state only. | Two equal buttons on one screen add a Tab stop and no choice. |
| D12 | Page width | 47rem, as the client page; the Résumé editor fills it. | Readable lines; seven tabs fit at 960 px and 150 %. |

---

## 1. List (`/dossiers`)

### 1.1 Layout and columns

```
Dossiers                                                                  [+ Nouveau dossier]
[🔍 Rechercher par référence ou intitulé ⌘F] [Tous|Ouverts|Clos] [Filtrer] (○) Afficher les archivés   42 dossiers
Référence ▼   Intitulé                  Client          Statut            Domaine               Ouvert le
2027-0012     Divorce Aubry             Aubry Hélène    (Audience fixée)  Droit de la famille   04/01/2027
2027-0011     Bail commercial Lilas     Benali Conseil  (Ouvert)          Droit commercial      03/01/2027
2026-0148     Licenciement Castel       Castel Inès     (Clos)            Droit du travail      12/09/2026
```

| Column | Width | Content | Drops below (table width) |
|--------|-------|---------|---------------------------|
| Référence | `9rem` | mono, truncates | never |
| Intitulé | `minmax(12rem, 2.5fr)` | `corps-fort`, truncates, tooltip | never |
| Client | `minmax(9rem, 1.5fr)` | `list_name`; sorts by it | 30rem |
| Statut | `minmax(10rem, 1fr)` | `StatusBadge` (deactivated = `inactive`); sorts by list order | 40rem |
| Domaine | `minmax(9rem, 1fr)` | label; empty: « — » + hidden « Non renseigné » | 49rem |
| Ouvert le | `7.5rem`, tabular | `jj/mm/aaaa` | 56.5rem |

All six show at 1200 px; at 960 px (collapsed sidebar, about 50rem) « Ouvert le » drops. A list sorted on a dropped column
stays sorted. Default sort: Référence, descending. Window title « Dossiers · Harvey ».

### 1.2 Toolbar, search, filters

- Order: search → « Tous · Ouverts · Clos » → « Filtrer » → « Afficher les archivés » → count. It wraps as the kit's.
- **Search:** by the server, on reference and title, 250 ms, `maxlength` 200.
- **Ouverts / Clos:** segmented control (the switch of #59 §2), named « Dossiers ouverts ou clos », « Tous » at first. It
  reads the status semantic. One Tab stop, `←` `→` `↑` `↓` select at once. It has no chip. It counts as a filter for
  « 3 sur 42 dossiers », and « Effacer les filtres » puts it back to « Tous ».
- **Filtrer** (popover), in order: **Statut** (multi), **Domaine** (multi), **Client** (one). Statut and Domaine offer the
  active values plus deactivated ones still in use (« désactivé » after the label), in list order.
- **Client** is a combobox in the popover (server search by name, clients and prospects, archived ones included with the
  pill « Archivé »). Choosing one applies at once. Chip « Client : Hélène Aubry ».
- Filters add up. The button counts Statut, Domaine and Client only (« Filtrer, 2 filtres actifs »).
- Search, segment, filters, archived switch and sort are restored on return, as in #58.

### 1.3 States

| State | Frame |
|-------|-------|
| Default | §1.1 |
| Ouverts / Clos | segment selected, count « 30 sur 42 dossiers » |
| Each filter, combined | chips « Statut : Ouvert, En appel », « Domaine : Droit du travail », « Client : Inès Castel », « Tout effacer » |
| Quick search | field with ×, filtered count |
| Archived shown | switch on; archived row muted, pill « Archivé », hidden prefix « Archivé : » |
| Empty (no matter at all) | header without the button; `empty.dossiers.*` with « Nouveau dossier »; no toolbar |
| Only archived, switch off | `table.empty.archived.*` + « Afficher les archivés » |
| No result | `table.empty.filtered.*` |
| Loading | skeleton; rows only when every page has arrived |
| Error | `table.error.*` with `formatAppError` detail, « Réessayer » |
| Long titles, references | one line, « … », tooltip with the full text |
| Narrow window / 150 % | columns dropped per §1.1, toolbar on two lines |

### 1.4 Keys, focus, VoiceOver

As #58 §1.6. `⌘N` and the header button open « Nouveau dossier »; `↩` or a click opens the matter, focus on its `h1`.
Tab order: « Nouveau dossier » → search → segmented → « Filtrer » → switch → chips → headers → grid (one stop).
Grid named « Dossiers ». A row reads « Ligne 2 sur 43, 2027-0012, Divorce Aubry, Aubry Hélène, Audience fixée, Droit de
la famille, 04/01/2027 ».

## 2. « Nouveau dossier »

### 2.1 Layout

`QuickCreateModal`, title « Nouveau dossier », submit « Créer ». Body scrolls when the window is short.

```
Nouveau dossier                                                    ×
Client
  [ Nom d’un client ou d’un prospect                           ▾ ]
  Le client ne pourra pas être modifié ensuite.
Intitulé
  [                                                             ]
Domaine (facultatif)                 Statut
  [ Choisir…              ▾ ]          [ ● Ouvert            ▾ ]
Date d’ouverture
  [ 04/01/2027 ]
Référence
  —
  Choisissez un client : la référence sera calculée.
                                              [Annuler] [Créer]
```

| Field | Rules |
|-------|-------|
| Client | required. §2.2 |
| Intitulé | required, 200, counter from 160 |
| Domaine | `RefValuePicker`, clearable, not preselected (D7) |
| Statut | `RefValuePicker` of every active value. Preselected: the list default if `open`, else the first active `open` one |
| Date d’ouverture | `DateField`, today. Emptied on submit: `form.required` |
| Référence | §3 |

Domaine and Statut sit side by side, stacked below 28rem.

### 2.2 Client field

- Combobox (#58 §6, required choice), server search of live clients **and** prospects, 200 ms, first 10 of each under the
  group headings « Clients » and « Prospects ». Option: `user` / `building-2`, name, muted « Personne » / « Société ».
  Read « Hélène Aubry, prospect, personne ».
- **No match:** the list says « Aucun client ni prospect ne correspond. » and a secondary button « Nouveau client »
  appears under the field (outside the list, reached with `Tab`). It asks « Abandonner la saisie ? », then closes this
  modal and opens « Nouveau client ».
- **Chosen:** a row: icon, name, « Client » / « Prospect », « Changer » (back to the search, text kept). The help line
  stays. « Changer » recomputes the reference.
- **Opened with a client** (client page): chosen row shown, focus on « Intitulé ».

### 2.3 Submitting, success, errors

- Keys, submitting and refusal: kit §2.2 and §2.5.
- Success: the modal closes, the page opens, focus on its `h1`, toast « Dossier créé ». If no reference was sent, a preview
  was shown and the returned reference differs: « Dossier créé avec la référence 2027-0013. » instead.

| Refusal | Where |
|---------|-------|
| `matter.client_archived`, client `not_found` | under Client |
| `matter.title_required`, `matter.too_long` (title) | under Intitulé |
| `ref.inactive`, `ref.wrong_list` | under Domaine or Statut |
| `matter.opened_date_invalid` | under Date d’ouverture |
| `matter.reference_taken`, `matter.too_long` (reference) | under Référence |
| `numbering.*` | the Référence block in its error tone (§3.2); focus on Domaine if the cause is the area, else on the block's button (the field, in manual mode) |
| storage, internal, permission, maintenance | banner at the top, focus on « Créer » |

### 2.4 Focus, VoiceOver

Tab order: Client (or « Changer ») → [« Nouveau client »] → Intitulé → Domaine → Statut → Date → reference block (button,
then link, or field then « Revenir… ») → « Annuler » → « Créer » → ×. First focus: Client.
VoiceOver: « Nouveau dossier, fenêtre de dialogue » ; « Client, obligatoire, liste déroulante avec saisie, Le client ne
pourra pas être modifié ensuite » ; « 3 résultats ».

## 3. Reference block

### 3.1 States

Label « Référence ». Value in JetBrains Mono. The button sits at the right of the value line.

| State | Value line | Hint under it | Button |
|-------|-----------|---------------|--------|
| No client chosen | « — » | Choisissez un client : la référence sera calculée. | « Saisir la référence » |
| First calculation (> 400 ms) | spinner « Calcul de la référence… » | none | « Saisir la référence » |
| Preview | `2027-0012` | Aperçu. La référence définitive est attribuée à la création. | « Modifier » |
| Recalculating (> 400 ms) | previous value at 60 % + spinner | unchanged | unchanged |
| Area needed, none chosen | « — » | Choisissez un domaine : la référence en dépend. | « Saisir la référence » |
| Area without a code | « — » | Le domaine « Droit rural » n’a pas de code. Ajoutez-en un dans les listes de choix, ou saisissez la référence. + link « Ouvrir les listes de choix » | « Saisir la référence » |
| Client without a short code | « — » | Hélène Aubry n’a pas de code court. Ajoutez-en un sur sa fiche, ou saisissez la référence. + link « Ouvrir sa fiche » | « Saisir la référence » |
| Both codes missing | « — » | the two lines, area first, each with its link | « Saisir la référence » |
| Preview failed | « — » | La référence n’a pas pu être calculée. + button « Réessayer » | « Saisir la référence » |
| Manual, edited | text field | Cette référence sera enregistrée telle quelle. | « Revenir à la référence automatique » (under the field) |
| Manual, not edited or empty | text field | that of the automatic state (preview, or what is missing, with its link) | same |
| Taken | text field in error | Erreur : Cette référence est déjà utilisée. | same |

- The hints are neutral (muted, `info` icon): nothing is wrong yet. « Créer » stays enabled.
- Before a client is chosen the preview is not asked for, even if the pattern needs no client (spec 13).
- The client or area lines follow the choices: the preview is asked again on a change of client or area, and on
  `entity_changed` (a code added in Réglages clears the hint without reopening the modal).
- « Ouvrir les listes de choix » opens Réglages › Listes de choix; the modal stays. « Ouvrir sa fiche » leaves the modal
  (« Abandonner la saisie ? ») and opens the client page.

### 3.2 After a refused creation

A `numbering.*` answer to « Créer » shows the same hint in the destructive tone with the alert icon (`role="alert"`). It
goes back to neutral as soon as the area or the client changes.

### 3.3 Automatic and manual

- « Modifier » / « Saisir la référence » replaces the value line by a text field (200, mono), pre-filled with the preview
  or empty, focused, text selected.
- The text is **sent only once edited and non-empty**. Until then the field follows the preview, the server allocates and
  the automatic hint stays. Once edited, a change of client or area leaves the field alone.
- « Revenir à la référence automatique » restores the preview line and drops the typed text. Focus on « Modifier ».

### 3.4 VoiceOver

The field or value is described by the hint. A polite announcement when the state changes (debounced 400 ms):
« Référence prévue : 2027-0012. » or the hint itself. « Calcul… » is not announced. « Modifier » is named « Modifier la
référence ».

## 4. Matter page header

### 4.1 Layout

```
‹ Dossiers
[archived banner]                                                              [Restaurer]
2027-0012  (Archivé)                                   [timer slot] [pin slot] […]
Divorce Aubry                                                                   h1, edited in place
Client              Statut               Domaine               Ouvert le        Clos le
👤 Hélène Aubry     (● Audience fixée ▾) Droit de la famille ▾ 04/01/2027       —
─────────────────────────────────────────────────────────────────────────────
Résumé   Parties
```

- Column 47rem max, centred. Breadcrumb « Dossiers » (also when the matter was opened from a client or a contact).
- **Reference line:** mono, muted, selectable, not editable here. Right: `timer` slot, `pin` slot, « … » named
  « Actions sur le dossier ». Empty slots: nothing (D4). Filled frames: a secondary button « Démarrer le chrono » and a
  `pin` icon button, as stand-ins for #74 and #85 *(proposal for ui; not catalog strings)*.
- **Title:** `titre-page`, in the `h1`, a wrapping field that reads as text (#58 §8), no line breaks. Saves on blur
  or `↩`, not while typing (a half-typed title would show in every list); `Échap` reverts. 200 characters, counter from 160. Long titles wrap; never truncated.
- **Values row:** label above value (`legende`), `gap` 24px, wraps.

| Label | Value |
|-------|-------|
| Client | icon, name as a link; « Prospect » pill for a prospect; « Archivé » pill for an archived client |
| Statut | `RefValuePicker` (detail badge), saves on choice |
| Domaine | `RefValuePicker`, clearable; empty « Non renseigné » |
| Ouvert le | `DateField`, saves on blur; cannot be emptied |
| Clos le | read-only date; **the whole column is absent** while the matter is open |

- The Client value is plain text with a link: no hover fill, no caret. That is what tells it from the fields.
- Changing the area does not change the reference, and nothing says it would.
- Field states (saving, saved, error, conflict, held): #58 §8.

### 4.2 « … » menu

« Modifier la référence… », [actions of `registerMatterAction`, here « Dupliquer » later], separator, « Archiver » or
« Restaurer ». No « Supprimer ».

### 4.3 States

| State | Frame |
|-------|-------|
| Open | §4.1 without « Clos le » |
| Closed | « Clos le 12/01/2027 » ; the status badge is the user's closed value |
| Archived | banner (`--statut-attention-fond`, `archive`, `role="status"`), pill « Archivé ». Everything stays editable |
| Prospect's matter | « Prospect » pill after the client |
| Archived client | « Archivé » pill after the client name |
| No practice area | « Non renseigné » |
| 200-character title | wraps on 3 or 4 lines |
| Title being edited | input border and ring, counter |
| Title error | « Saisissez l’intitulé du dossier. » under it; `Échap` restores |
| Loading | breadcrumb; bars for reference, title and values; tabs; one card skeleton; hidden « Chargement du dossier » |
| Read error | `h1` « Impossible d’afficher ce dossier », `formatAppError`, « Réessayer » (`role="alert"`) |
| Deleted or unknown id | `h1` « Élément supprimé », « Ce dossier a été supprimé ou n’existe pas. », « Retour aux dossiers ». With an unsaved summary: the `deleted` `AutosaveNotice` (« Copier ma version ») |
| Narrow 960 px | unchanged: the column fits |
| Text 150 % | values wrap to two rows; at 200 % one per row. Slots and « … » wrap under the reference |

### 4.4 Behaviour, focus, VoiceOver

- Closing and reopening are status changes, without confirmation. Announce « Dossier clos le {date}. » when « Clos le »
  appears, « Dossier rouvert. » when it goes. Focus stays on the picker.
- On opening, focus on the `h1` (not in the field).
- Tab order: breadcrumb → [Restaurer] → [timer] → [pin] → « … » → title → client link → Statut → Domaine → Ouvert le →
  tabs → panel.
- VoiceOver: « Référence : 2027-0012 » ; « titre niveau 1, Divorce Aubry » ; « Intitulé, obligatoire, champ de saisie » ;
  « Client, Hélène Aubry, lien » ; « Statut, Audience fixée, bouton » ; saved « Statut : enregistré ».
- Window title « Dossiers · Harvey », never the title or the client.

## 5. Tabs

As #59 §7.2, named « Sections du dossier ». New: an unknown id shows the first tab and corrects the address.

- Now: **Résumé**, **Parties**. No count, no icon.
- Proof frame, seven tabs: Résumé, Parties, Notes, Agenda, Fichiers, Temps, Facturation, on one row at 960 px; at 150 %
  one row *(check)*, and at 200 % a second row rather than a menu (#59 D7).

## 6. Résumé

```
Résumé   Parties
                                                       [✓ Enregistré] [⤢]
┌───────────────────────────────────────────────────────────────────────┐
│ (document editor, grows with its content; the page scrolls)            │
└───────────────────────────────────────────────────────────────────────┘
```

- The editor of #50, `document` variant, labelled « Résumé du dossier », with save status, focus-mode button (`⇧⌘↩`),
  sticky notices and toolbar as on a person (#58 §8.1). Minimum height 20rem, **no maximum**. No `h2` on screen: the tab
  names it (a hidden `h2` « Résumé » keeps the heading list).
- The focus-mode title is the matter's title.
- Leaving the tab, the page or the window saves first. A summary and a title saved together are no conflict (spec 4).

| State | Frame |
|-------|-------|
| Empty | the editor's own placeholder |
| Short | a few blocks, card at minimum height |
| Very long | 50 pages: the header and tabs scroll away, editor toolbar and notices stay |
| Saving | « Enregistrement… » (#52) |
| Conflict, append and other change | the #52 notices, unchanged |
| Refused (`rich_text.*`) | the #52 error notice with the message |
| Focus mode | #53, unchanged |

Tab order: tabs → [notice buttons] → focus-mode button → editor. `Tab` inside the editor indents as in #50; `Échap`
leaves it.

## 7. Parties

### 7.1 Layout

```
PARTIES                                                          [Ajouter une partie]
  👤 Marc Adam (Défendeur)                                                    [✎] [⊗]
     Tribunal judiciaire de Nantes · 2e chambre · RG 26/04567
     Autres références : Portalis DBYS-W-B7I-1234
     ▸ Notes
  🏢 SCI des Tilleuls (Archivée) (Partie adverse)                             [✎] [⊗]
  ✎ Maître Durand, confrère (Avocat adverse)                                  [✎] [⊗]
```

- One `SettingGroup` card, `h2` « Parties », the add button in its head. Lines in the server's order, no reordering.
- **Line 1:** kind icon (`user`, `building-2`, `pen-line` for a free name, each with hidden text « Personne » /
  « Société » / « Nom libre »), name, [pill « Archivée »], role badge (`StatusBadge`, detail size; deactivated =
  `inactive`, « désactivé »). A person or a company is a link to its page; a free name is plain text. Long names wrap.
- **Line 2,** muted: juridiction · chambre · « RG {n° RG} ». Absent parts are omitted with their separator.
- **Line 3,** muted, one line, truncated with tooltip: « Autres références : … ».
- **Notes:** a disclosure « Notes » (`chevron-right`), closed at each visit; opened, the read-only compact editor.
- **Party with no detail:** line 1 only.
- **Actions,** always visible, muted: edit (`pencil`), remove (`unlink`).

### 7.2 States

| State | Frame |
|-------|-------|
| Empty | « Aucune partie. » + « Ajoutez les personnes, les sociétés et les juridictions liées à ce dossier. Le client n’y figure pas automatiquement. » |
| One | one line with every detail, notes open |
| Many | 10 lines of the three kinds, long names, an archived contact, a deactivated role, one without detail |
| Loading | 3 skeleton lines |
| Error | « Impossible d’afficher les parties », `formatAppError`, « Réessayer » |

### 7.3 Keys, focus, VoiceOver

Tab order: « Ajouter une partie » → per line: name link → edit → remove → « Notes » (and the links inside opened notes).
`⌘N` opens « Nouveau dossier » (D10). A list « Parties », each item read « Marc Adam, personne, Défendeur, Tribunal judiciaire de Nantes,
2e chambre, RG 26/04567 ». Buttons « Modifier la partie {name}, {role} », « Retirer la partie {name}, {role} ». Notes:
« Notes, réduit, bouton ».

## 8. Party dialog and removal

### 8.1 Layout

`QuickCreateModal`. « Ajouter une partie » / « Ajouter » ; « Modifier la partie » / « Enregistrer ».

| # | Field | Rules |
|---|-------|-------|
| 1 | Type de partie | radio, horizontal: Personne (default) · Société · Nom libre |
| 2 | Personne / Société / Nom | required. §8.2 |
| 3 | Rôle | required, `RefValuePicker`, « Choisir… » on add: nothing preselected, even if the list has a default (a party recorded as « Demandeur » by mistake would mislead) |
| 4 | Juridiction (facultatif) | 200 |
| 5 | Chambre (facultatif) | 200 |
| 6 | N° RG (facultatif) | 200, mono |
| 7 | Autres références (facultatif) | textarea 2 lines, 500, counter from 400 |
| 8 | Notes (facultatif) | compact editor; `↩` is a new line |

First focus: the owner field on add, « Rôle » on edit. Tab order: type → owner (→ « Nouvelle … ») → the rest in order →
« Annuler » → submit → ×.

### 8.2 Owner, by kind

- **Personne / Société:** combobox (#58 §6, required choice), live records, « Aucune personne ne correspond. » / « Aucune
  société ne correspond. ». Under the field, always: « Nouvelle personne » / « Nouvelle société ».
- **Nom libre:** text field « Nom », 200, help « Ce nom n’est pas ajouté à vos personnes ni à vos sociétés. ».
- **Chosen** (and on edit): row with icon, name, pill « Archivée » if so, « Changer ».
- **New person / company,** inside the dialog (#59 §11.1): `h3` « Nouvelle personne » / « Nouvelle société », link button
  « Chercher une personne existante » / « Chercher une société existante », then the fields of #58 §9, Nom pre-filled from
  the search text and focused. The duplicate warning of #60 sits directly under these fields: « Utiliser ce contact »
  chooses it and returns to the chosen row; « Ouvrir la fiche » leaves the dialog (dirty rule). While it shows
  candidates, the submit reads « Créer quand même ».

### 8.3 Switching kind after typing

The new kind shows its own owner, empty the first time (D9). Role, court, references and notes stay. No confirmation.
Focus stays on the radio group.

### 8.4 Submit and errors

- New contact: the person or company is created first, then the party. If the party is refused, the contact stays chosen,
  the banner starts with « La fiche de {name} a été créée, mais la partie n’a pas été enregistrée. » followed by the
  reason, and a retry creates nothing twice.
- Success: dialog closes, focus on that line's edit button, announce « Partie ajoutée. » / « Partie enregistrée. ».
- Close: kit dirty rule.

| Case | Where and what |
|------|----------------|
| Owner empty | `form.required` under the owner field |
| Role empty | `form.required` under Rôle |
| `party.owner_required`, `party.free_name_required` | under the owner field |
| `party.too_long`, `ref.*`, `rich_text.*` | under the field; new contact keys as in #58, under their field |
| `party.duplicate` | banner; form kept, focus on submit |
| `conflict.stale` | banner `error.conflict`; **every field shows the stored values again** (spec 26), focus on « Rôle » |
| Party removed elsewhere | banner « Cette partie a été retirée ailleurs. », submit `aria-disabled` |
| Contact gone (`not_found`) | « Cette fiche n’existe plus. Choisissez-en une autre. » under the field |
| Role gone | `validation.reference_missing` under Rôle |

### 8.5 Removal

`ConfirmDialog`, focus « Annuler ». Title « Retirer cette partie ? » ; text §15 (`matters.party.remove_text.*`): says that
court details and notes are lost and that the person or company is kept. Confirm « Retirer ». No toast. Announce « Partie
retirée. ». Focus: next line's edit button, else previous, else « Ajouter une partie » ; cancel: the remove button.

## 9. « Modifier la référence… »

`QuickCreateModal`, title « Modifier la référence », submit « Enregistrer ».

- One field « Référence » (mono, 200), filled with the current one, **selected**. Help: « Elle doit être unique parmi tous
  vos dossiers, archivés compris. ».
- Taken: « Cette référence est déjà utilisée. » under the field, focus on it, text kept. Empty: « Saisissez la
  référence. ». Unchanged: the dialog closes and writes nothing. Stale: banner `error.conflict`, the field takes the stored
  value if untouched.
- Success: focus back on « … », announce « Référence enregistrée. ». No toast: the header shows it.
- Tab order: field → « Annuler » → « Enregistrer » → ×. VoiceOver: « Modifier la référence, fenêtre de dialogue ».

## 10. Client page › Dossiers

```
[● archived switch, only when archived matters exist]            Afficher les archivés
Ouverts
  2027-0012   Divorce Aubry                          (Audience fixée)   04/01/2027
Clos
  2025-0031   Succession Aubry  (Archivé)            (Clos)             12/03/2025
```

- Replaces the placeholder (`registerClientTab`). Two lists headed « Ouverts » and « Clos » (`h2`, shown only when the
  group has rows); latest opened first. Each row is one link: reference (mono, 9rem), title (truncates, tooltip), status
  badge, opening date. Below 36rem, badge and date go on a second line.
- Archived rows: muted, pill « Archivé », only with the switch on (off at each visit).
- « Nouveau dossier »: the header button, now working, opens the modal with this client; so does `⌘N` on this tab.

| State | Frame |
|-------|-------|
| Empty | « Aucun dossier pour ce client. » + « Nouveau dossier » |
| Open and closed | as above |
| With archived | switch on, one archived row |
| Only archived, switch off | `table.empty.archived.*` + « Afficher les archivés » |
| Loading / error | 3 skeleton rows / `table.error.*` + « Réessayer » |
| Archived client | both « Nouveau dossier » buttons `aria-disabled`, focusable, tooltip and description « Ce client est archivé. Restaurez sa fiche pour ouvrir un dossier. » (prospect variant). `⌘N` announces that sentence |

Tab order: tabs → switch → rows. A row reads « 2027-0012, Divorce Aubry, Audience fixée, ouvert le 04/01/2027, lien ».

## 11. « Rôles dans les dossiers » (person, company)

`SettingGroup` `h2`, after « Fiche client » on both pages, before « Notes ».

```
RÔLES DANS LES DOSSIERS
  2027-0012  Divorce Aubry                                     (Défendeur)
  2027-0012  Divorce Aubry                                     (Témoin)
  2025-0031  Succession Castel  (Archivé)                      (Demandeur)
```

- One line per `party_id`, server order, each line one link to the matter: reference, title (wraps to 2 lines, then
  tooltip), pill « Archivé », role badge.
- The same matter twice shows twice.
- Empty: « Aucun rôle dans un dossier. ».
- Loading and error are the page's. VoiceOver: list « Rôles dans les dossiers » ; « 2027-0012, Divorce Aubry, Défendeur,
  lien ».

## 12. Client archive dialog

No open matter: archived at once, as today. One or more: `ConfirmDialog`, `tone="neutral"`, for clients and prospects.
The same goes for « Archiver à la place » of a refused deletion (where a client with a matter lands): it never archives
without asking. With open matters, the refusal closes and this dialog opens.

```
Archiver ce client ?
La fiche de Hélène Aubry sera masquée dans les listes. Vous pourrez la restaurer.
☐ Archiver aussi les dossiers ouverts (3)
  Les dossiers clos restent visibles.
                                                      [Annuler] [Archiver]
```

- Checkbox **not ticked**. One open matter: « Archiver aussi le dossier ouvert (1) ».
- Focus on « Annuler » ; `⇧Tab` reaches the checkbox. Order: checkbox → « Annuler » → « Archiver ». `Échap` cancels.
- Busy: kit §4.1. Error: inline under the text, box state kept. The count cannot be read: error toast, nothing archived.
- VoiceOver: « Archiver ce client ?, alerte » ; « Archiver aussi les dossiers ouverts (3), case à cocher, non cochée ».

**After:** banner and pill as today, focus on « … ». Toast with *Annuler*:

| Archived | Toast | After *Annuler* |
|----------|-------|-----------------|
| client alone | Client archivé | Archivage annulé |
| with 1 matter | Client archivé avec 1 dossier | Archivage annulé : le client et son dossier sont restaurés |
| with n matters | Client archivé avec 3 dossiers | Archivage annulé : le client et ses 3 dossiers sont restaurés |

The count is that of `matter_ids`, not of the dialog. A refused undo restores nothing: `toast.undo.failed` and the error.
« Restaurer » later restores the client alone, with the usual « Client restauré ».

## 13. Matter archive

At once. Banner, pill, toast « Dossier archivé » with *Annuler* (then « Archivage annulé »). Focus stays on « … ».
Restore (banner or menu): toast « Dossier restauré » ; focus from the banner on the `h1`, from the menu on « … ».
Banner: « Dossier archivé le 12/01/2027. Il est masqué dans les listes. » + « Restaurer ».

## 14. Around

- **« + » menu:** entry « Nouveau dossier » (`empty.dossiers.action`), worded as the entries already there; glyph « matter ».
- **Glyph:** replaces `folder-open` in the sidebar, the « + » menu and mention chips and results. Decorative everywhere:
  the text names the thing.
- **Mentions:** group « Dossiers » of the `@` menu, « référence · titre » cut at 200 with « … », live ones first. An
  archived one is marked as other archived mentions.
- **Restore preview:** one more line, « 12 dossiers clients ». « dossiers » alone would read as folders there.

## 15. Copy

Plurals are `<key>.one` / `.other`. *(change)* replaces an existing value. `front` writes U+00A0 where the typography
rule asks.

### 15.1 Reused as they are

`nav.dossiers|agenda|temps|facturation`, `page.title_suffix`, `empty.dossiers.action|title|text`,
`empty.clients.action`, `empty.personnes.action`, `empty.societes.action`, `table.*`, `quick_create.*`, `confirm.*`,
`toast.*`, `form.*`, `combobox.*`, `error.*`, `link.*`, `firm.saving`, `firm.held*`, `firm.conflict.*`,
`settings.saved_announce`, `contacts.empty_value`, `contacts.gone.title`, `contacts.archive.undone`,
`contacts.duplicates.*`, `contacts.point.save` (« Enregistrer »), `contacts.field.name|first_name|civility|profession|legal_form`,
`contacts.civility.*`, `contacts.point.kind.email|phone`, `firm.field.siren`, `contacts.group.notes` (« Notes »),
`contacts.group.matter_roles`, `contacts.action.archive|restore`, `contacts.affiliation.field.person|company|role`,
`contacts.affiliation.submit_add` (« Ajouter »), `contacts.affiliation.remove_confirm` (« Retirer »),
`contacts.affiliation.no_person|no_company`, `clients.tab.files` (« Fichiers »), `clients.stage.client|prospect`,
`clients.column.area` (« Domaine »), `clients.field.status` (« Statut »), `clients.create.change` (« Changer »),
`clients.billing.edit` (« Modifier »), `clients.archived.client|prospect`, `clients.restored.*`,
`validation.affiliation.party_gone`, `validation.reference_missing`, `validation.ref.wrong_list|inactive`,
`validation.rich_text.*`, `error.conflict`.

Under another name in this file: segment « Tous » = `table.filter.all` ; segment and group « Clos » =
`ref.semantic.closed` ; filter « Client » = `clients.stage.client` ; search groups « Clients » / « Prospects » =
`nav.clients|prospects`. One key for one text: « Référence » = `matters.column.reference`, « Intitulé » =
`matters.column.title`, « Ouvert le » = `matters.column.opened` (list and header), segment and group « Ouverts » =
`matters.filter.open`, and `matters.new.client_placeholder` also serves the « Client » filter, « Parties » = `matters.tab.parties` (tab and card).

### 15.2 List and creation

| Key | French |
|-----|--------|
| `matters.search` | Rechercher par référence ou intitulé |
| `matters.noun.one` / `.other` | dossier / dossiers |
| `matters.column.reference` | Référence |
| `matters.column.title` | Intitulé |
| `matters.column.opened` | Ouvert le |
| `matters.filter.state` | Dossiers ouverts ou clos |
| `matters.filter.open` | Ouverts |
| `matters.new.client_placeholder` | Nom d’un client ou d’un prospect |
| `matters.new.client_fixed` | Le client ne pourra pas être modifié ensuite. |
| `matters.new.no_client` | Aucun client ni prospect ne correspond. |
| `matters.field.opened` | Date d’ouverture |
| `matters.created` | Dossier créé |
| `matters.created.other_reference` | Dossier créé avec la référence {reference}. |

### 15.3 Reference

| Key | French |
|-----|--------|
| `matters.reference.waiting_client` | Choisissez un client : la référence sera calculée. |
| `matters.reference.loading` | Calcul de la référence… |
| `matters.reference.preview_hint` | Aperçu. La référence définitive est attribuée à la création. |
| `matters.reference.preview_announce` | Référence prévue : {reference}. |
| `matters.reference.area_required` | Choisissez un domaine : la référence en dépend. |
| `matters.reference.area_without_code` | Le domaine « {area} » n’a pas de code. Ajoutez-en un dans les listes de choix, ou saisissez la référence. |
| `matters.reference.open_lists` | Ouvrir les listes de choix |
| `matters.reference.client_without_code` | {name} n’a pas de code court. Ajoutez-en un sur sa fiche, ou saisissez la référence. |
| `matters.reference.open_client` | Ouvrir sa fiche |
| `matters.reference.failed` | La référence n’a pas pu être calculée. |
| `matters.reference.enter` | Saisir la référence |
| `matters.reference.edit_label` | Modifier la référence |
| `matters.reference.manual_hint` | Cette référence sera enregistrée telle quelle. |
| `matters.reference.automatic` | Revenir à la référence automatique |
| `matters.reference.unique_hint` | Elle doit être unique parmi tous vos dossiers, archivés compris. |
| `matters.reference.saved` | Référence enregistrée. |

The dialog title is `matters.reference.edit_label`; the menu item is `matters.action.reference`.

### 15.4 Page, Résumé, archive

| Key | French |
|-----|--------|
| `matters.actions` | Actions sur le dossier |
| `matters.action.reference` | Modifier la référence… |
| `matters.header.reference_sr` | Référence : {reference} |
| `matters.header.closed` | Clos le |
| `matters.announce.closed` | Dossier clos le {date}. |
| `matters.announce.reopened` | Dossier rouvert. |
| `matters.tabs.label` | Sections du dossier |
| `matters.tab.summary` | Résumé |
| `matters.tab.parties` | Parties |
| `matters.summary.label` | Résumé du dossier |
| `matters.loading` | Chargement du dossier |
| `matters.read_error.title` | Impossible d’afficher ce dossier |
| `matters.gone.text` | Ce dossier a été supprimé ou n’existe pas. |
| `matters.gone.back` | Retour aux dossiers |
| `matters.archived` | Dossier archivé |
| `matters.restored` | Dossier restauré |
| `matters.banner` | Dossier archivé le {date}. Il est masqué dans les listes. |

### 15.5 Parties

| Key | French |
|-----|--------|
| `matters.party.add` | Ajouter une partie |
| `matters.party.edit_title` | Modifier la partie |
| `matters.party.empty` | Aucune partie. |
| `matters.party.empty_hint` | Ajoutez les personnes, les sociétés et les juridictions liées à ce dossier. Le client n’y figure pas automatiquement. |
| `matters.party.read_error` | Impossible d’afficher les parties |
| `matters.party.kind` | Type de partie |
| `matters.party.kind.free` | Nom libre |
| `matters.party.free_help` | Ce nom n’est pas ajouté à vos personnes ni à vos sociétés. |
| `matters.party.search_person` | Chercher une personne existante |
| `matters.party.search_company` | Chercher une société existante |
| `matters.party.court` | Juridiction |
| `matters.party.chamber` | Chambre |
| `matters.party.case_number` | N° RG |
| `matters.party.case_number_line` | RG {number} |
| `matters.party.other_references` | Autres références |
| `matters.party.other_references_line` | Autres références : {value} |
| `matters.party.edit` | Modifier la partie {name}, {role} |
| `matters.party.remove` | Retirer la partie {name}, {role} |
| `matters.party.added` | Partie ajoutée. |
| `matters.party.saved` | Partie enregistrée. |
| `matters.party.removed` | Partie retirée. |
| `matters.party.contact_created` | La fiche de {name} a été créée, mais la partie n’a pas été enregistrée. |
| `matters.party.deleted_elsewhere` | Cette partie a été retirée ailleurs. |
| `matters.party.remove_title` | Retirer cette partie ? |
| `matters.party.remove_text.contact` | La partie « {name} » ({role}) sera retirée du dossier, avec ses informations de procédure et ses notes. La fiche est conservée. Cette action est irréversible. |
| `matters.party.remove_text.free` | La partie « {name} » ({role}) sera retirée du dossier, avec ses informations de procédure et ses notes. Cette action est irréversible. |

The « Personne » and « Société » segments reuse `contacts.affiliation.field.person|company`.

### 15.6 Client, person, company, backup

| Key | French |
|-----|--------|
| `matters.client_tab.empty` | Aucun dossier pour ce client. |
| `matters.client_tab.row_opened` | ouvert le {date} |
| `matters.client_tab.client_archived` | Ce client est archivé. Restaurez sa fiche pour ouvrir un dossier. |
| `matters.client_tab.prospect_archived` | Ce prospect est archivé. Restaurez sa fiche pour ouvrir un dossier. |
| `contacts.matter_roles.empty` *(change)* | Aucun rôle dans un dossier. |
| `clients.archive.title.client` | Archiver ce client ? |
| `clients.archive.title.prospect` | Archiver ce prospect ? |
| `clients.archive.text` | La fiche de {name} sera masquée dans les listes. Vous pourrez la restaurer. |
| `clients.archive.matters.one` / `.other` | Archiver aussi le dossier ouvert ({count}) / Archiver aussi les dossiers ouverts ({count}) |
| `clients.archive.matters_help` | Les dossiers clos restent visibles. |
| `clients.archived_with.client.one` / `.other` | Client archivé avec {count} dossier / Client archivé avec {count} dossiers |
| `clients.archived_with.prospect.one` / `.other` | Prospect archivé avec {count} dossier / Prospect archivé avec {count} dossiers |
| `clients.unarchived_with.client.one` / `.other` | Archivage annulé : le client et son dossier sont restaurés / Archivage annulé : le client et ses {count} dossiers sont restaurés |
| `clients.unarchived_with.prospect.one` / `.other` | Archivage annulé : le prospect et son dossier sont restaurés / Archivage annulé : le prospect et ses {count} dossiers sont restaurés |
| `settings.backup.restore.count.matter.one` / `.other` | {count} dossier client / {count} dossiers clients |
| `conflict.person.has_linked_data` *(change)* | Cette personne est liée à d’autres données, par exemple un rattachement, une fiche client ou un dossier. Elle ne peut pas être supprimée. Vous pouvez l’archiver : elle sera masquée dans les listes et vous pourrez la restaurer. |
| `conflict.company.has_linked_data` *(change)* | Cette société est liée à d’autres données, par exemple un rattachement, une fiche client ou un dossier. Elle ne peut pas être supprimée. Vous pouvez l’archiver : elle sera masquée dans les listes et vous pourrez la restaurer. |
| `conflict.client.has_linked_data` *(change)* | Cette fiche est liée à d’autres données, par exemple un dossier. Elle ne peut pas être supprimée. Vous pouvez l’archiver : elle sera masquée dans les listes et vous pourrez la restaurer. |
| `contacts.delete.refused_archived` *(change)* | Cette fiche est liée à d’autres données, par exemple un rattachement ou un dossier. Elle ne peut pas être supprimée. Elle est déjà archivée, donc masquée dans les listes. |

### 15.7 Server errors: one message per key of the two contracts

| Server key | Catalog key | French |
|------------|-------------|--------|
| `matter.client_archived` | `validation.matter.client_archived` | La fiche de ce client est archivée. Restaurez-la pour ouvrir un dossier. |
| `matter.client_immutable` | `validation.matter.client_immutable` | Le client d’un dossier ne peut pas être modifié. |
| `matter.title_required` | `validation.matter.title_required` | Saisissez l’intitulé du dossier. |
| `matter.too_long` | `validation.matter.too_long` | Ce texte est trop long. |
| `matter.reference_required` | `validation.matter.reference_required` | Saisissez la référence. |
| `matter.opened_date_invalid` | `validation.matter.opened_date_invalid` | Saisissez la date d’ouverture au format jj/mm/aaaa. |
| `matter.limit_invalid` | `validation.matter.limit_invalid` | La liste n’a pas pu être chargée. Réessayez. |
| `numbering.area_code_missing` | `validation.numbering.area_code_missing` | La référence automatique demande un domaine qui a un code. Choisissez-en un, ou saisissez la référence. |
| `numbering.client_short_code_missing` | `validation.numbering.client_short_code_missing` | La référence automatique demande le code court du client. Ajoutez-le sur sa fiche, ou saisissez la référence. |
| `matter.reference_taken` | `conflict.matter.reference_taken` | Cette référence est déjà utilisée. |
| `party.owner_required` | `validation.party.owner_required` | Indiquez la partie : une personne, une société ou un nom. |
| `party.free_name_required` | `validation.party.free_name_required` | Saisissez le nom. |
| `party.too_long` | `validation.party.too_long` | Ce texte est trop long. |
| `party.duplicate` | `conflict.party.duplicate` | Cette personne ou cette société a déjà ce rôle dans ce dossier. |
| `ref.wrong_list` | `validation.ref.wrong_list` (exists) | unchanged |
| `ref.inactive` | `validation.ref.inactive` (exists) | unchanged |
| `rich_text.*` | `validation.rich_text.*` (exist) | unchanged |
| `conflict.stale` | `error.conflict` (exists) | unchanged |

The two `numbering.*` messages show where no block gives the precise case (toast, banner); in the modal the block says
`matters.reference.area_required`, `.area_without_code` or `.client_without_code` instead. `not_found` →
`error.not_found` or the notices above; `permission_denied` → `error.permission_denied`; unknown keys → `error.<kind>`.

## 16. Kit changes for `front`

1. `DataTable`: a `select` filter placed in the toolbar (`placement: "toolbar"`), drawn as a `SegmentedControl` with
   « Tous » first. It lives in the filter values like any other, so it counts, clears and is restored with them; the
   popover, its badge and the chips leave it out. `SegmentedControl`: segments without an icon (`icon` is required today).
2. `DataTable`: a filter of type « one record, by search » (combobox in the popover, named chip).
3. `ConfirmDialog`: a free slot between the text and the buttons; the client archive puts its checkbox there and holds its
   state.
4. Header slot and action registries (spec 17) and the tab registry (spec 18), as `registerClientTab`.
5. Share, do not copy: move `ContactSearch`, `ChosenContact` and `NewContactHeading`
   (`features/clients/create/ContactPicker.tsx`) to `features/contacts`, with the field, the allowed kinds and the labels
   as props. The party dialog (one kind, that of the radio) and « Nouveau client » use them; the chosen client of
   « Nouveau dossier » has the same row. The new-contact fields and the duplicate advice are embedded as
   `NewClientModal` does today.
6. `TableToolbar`: when it holds a segmented control, the search field is 19.25rem wide instead of 26rem, so that the
   count stays on the same line. A rule of the kit, not a class of the matters page.

Where the frames and the kit differ on the look of an existing part, the kit wins: see « Rules for the code » and the
tables of [`README.md`](README.md).

## 17. Frames for `ui`

Page **Matters**, light and dark, 1200 × 800 unless said. Names `matters-NN`.

- **List** `01..12`: default; « Clos » selected; filters popover with the client combobox; filters combined; quick search;
  archived shown; empty; only archived; no result; loading; error; long titles at 960 px.
- **Creation** `20..27`: empty; client search (clients and prospects); no match; client chosen; filled with preview;
  submitting; server error; opened with a client.
- **Reference** `30`, one sheet: every row of §3.1 and the refused state of §3.2.
- **Header** `40..52`: open (slots empty); slots filled; closed; archived; prospect and no area; archived client;
  200-character title; title edited; title error; loading; read error; deleted; 960 px and 150 %.
- **Tabs** `55`: two tabs; seven at 960 px and at 150 %.
- **Résumé** `60..64`: empty, short, very long, saving and conflict, focus mode.
- **Parties** `70..73`: empty, one, many, error.
- **Party dialog** `80..88`: add person; company search and no match; free name; new person; new company with the
  duplicate warning; edit; errors sheet; duplicate and changed elsewhere; removal.
- **Reference dialog** `90`: default, taken, empty.
- **Other surfaces** (their pages): Client › Dossiers (empty, open and closed, archived, archived client); « Rôles dans
  les dossiers » (none, several with the same matter twice, archived, long title); client archive dialog (one, several
  ticked, error) and its toasts; matter archive toast.
- **Components:** party line, values row, reference block, glyph « matter » (14, 16, 20 beside `folder-open`).
