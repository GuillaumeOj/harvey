# Persons and companies UX: layout, states, behaviour, keyboard, VoiceOver, copy (#58)

Input to `ui` (frames) and `front` (behaviour). Sources: `spec.md` (settled), `ux-brief.md`, the three `api-contract.md`.
Only what is new is described; anything not restated follows #41 `kit-ux.md`, #43 `general-ux.md`, #44 (reorder), #40
(shell), #52 / #53 (notes).

Typography: U+00A0 before `:` `?` `!` `;` and inside « » (the tables show plain spaces), `’`, `…`. *Vouvoiement*, no
exclamation mark. Sample data is fictitious. *(proposal for ui)* marks a size `ui` may adjust once drawn.

## 0. Decisions

| # | Question | Decision | Reason |
|---|----------|----------|--------|
| D1 | Page layout | **One column**, max 44 rem, centred, for both detail pages. | Fits the 960 px window, text at 200 %, and gives one reading order to Tab and VoiceOver. |
| D2 | Section order | Header, identity, [Siège social], coordonnées, rattachements, [client #59], [rôles dans les dossiers #73], **notes last**. | Notes are unbounded: placed last they push nothing out of reach. |
| D3 | Empty field | Muted « Non renseigné », no border. | Reads as a record, and shows that the value can be typed. |
| D4 | Contact points | **Grouped by kind** (Courriel, Téléphone, Adresses, Autres); reorder inside a group. | Order only means something within a kind (primary, else first). The list is saved as the groups concatenated in that order. |
| D5 | Delete confirmation | **Not typed.** | The server only deletes a record with no linked data; initial focus on « Annuler » is enough. |
| D6 | « Nouvelle … » button | In the page header, right of the `h1`, not in the table toolbar. | The toolbar disappears on an empty list; the button keeps one place. |
| D7 | Short list width | Columns drop (§1.3), never scroll sideways. | The name stays readable. |
| D8 | Primary contact points | The first point of a kind is checked « principal » by default. Removing the primary promotes nothing. | The server allows no primary; the list then shows the first one. |
| D9 | Leaving with an open, changed contact form | Ask « Abandonner la saisie ? ». | A half-typed point cannot be saved (spec 17), and leaving a page loses nothing silently. Quitting drops the form (§5.3). |
| D10 | Return to a list | Focus on the `h1` (#40). Search, filters, switch and sort are restored; scroll is not. | One navigation rule; the restored search already narrows the list. |
| D11 | Primary button on a list | ⌘N and the button open the same modal; a person page opens « Nouvelle personne » on ⌘N, a company page « Nouvelle société ». | ⌘N always means « one more of what I am looking at ». |
| D12 | Archive / delete place | Both in the header « … » menu; « Restaurer » also in the banner. | Rare actions stay out of the record. |

---

## 1. Lists (Personnes, Sociétés)

### 1.1 Layout

```
Personnes                                              [+ Nouvelle personne]   h1 + primary button
[🔍 Rechercher par nom, courriel ou téléphone ⌘F]  (•) Afficher les archivés      248 personnes
Nom ▲            Profession    Courriel              Téléphone       Sociétés
Aubry Hélène     Gérante       h.aubry@exemple.fr    06 12 34 56 78  Atelier Aubry
Benali Karim     Architecte    k.benali@exemple.fr   01 44 55 66 77  Benali Conseil, +2
Castel Inès      —             —                     06 98 76 54 32  —
```

Sociétés adds the « Filtrer » button (legal form) before the switch, and its chips row (#41 §1.6). Page padding
24 px; the table takes the full content width. Window title « Personnes · Harvey » / « Sociétés · Harvey ».

### 1.2 Columns

| View | Column | Width | Content |
|------|--------|-------|---------|
| Personnes (`contacts.persons`) | Nom | `minmax(12rem, 2fr)` | « Nom Prénom » ; « Nom » alone without a first name |
| | Profession | `minmax(8rem, 1fr)` | |
| | Courriel | `minmax(12rem, 1.5fr)` | plain text, not a link (a row click opens the page) |
| | Téléphone | `9.5rem`, tabular | as typed |
| | Sociétés | `minmax(10rem, 1.5fr)` | names of active affiliations |
| Sociétés (`contacts.companies`) | Nom | `minmax(12rem, 2fr)` | |
| | Forme juridique | `9rem` | |
| | SIREN | `8.5rem`, tabular | `732 829 320` |
| | Ville | `minmax(8rem, 1fr)` | |
| | Personnes rattachées | `minmax(12rem, 1.5fr)` | names of active affiliations |

- **Several names in a cell:** first name of the server list, then `contacts.cell.more` : « Benali Conseil, +2 ». The
  first name truncates, « , +2 » never does. A tooltip (kit timing) lists all names, one per line, even when nothing is
  truncated. VoiceOver reads every name, not « +2 ».
- **Empty cell:** muted « — » (`aria-hidden`) with a hidden « Non renseigné ».
- Default sort Nom ascending; empty values sort last in both directions.
- **Archived row** (switch on): muted text and the pill « Archivée » after the name; hidden prefix « Archivée : ».
  The kit says « Archivé » today: `itemNoun` gets the noun's gender and `DataTable` agrees the badge and prefix with it.

### 1.3 Narrow window

By the width of the table (not of the window), so larger text behaves the same *(thresholds: proposal for ui)*:

| View | Dropped, in this order | Always kept |
|------|------------------------|-------------|
| Personnes | Profession (< 52 rem), Courriel (< 44 rem), Téléphone (< 32 rem) | Nom, Sociétés |
| Sociétés | Forme juridique (< 50 rem), SIREN (< 41 rem), Ville (< 32 rem) | Nom, Personnes rattachées |

A list sorted on a column that drops stays sorted. At 960 px and 100 % every column shows. The header button wraps under
the `h1` when both do not fit.

### 1.4 Search, filter, switch

- Server search (spec 3), 250 ms after typing, `maxlength` 200. Previous rows stay while the next search runs.
- Personnes: name, any e-mail, phone in any format. Sociétés: also SIREN and SIRET.
- **Forme juridique** (multi-select): options = the distinct legal forms of all companies (archived included when the
  switch is on), independent of the search, ASCII case ignored (as the server matches), sorted A to Z. A chosen option
  stays listed. No company with a legal form: no « Filtrer » button.
- « Afficher les archivés » : off by default, adds archived records to the live ones.
- Count: « 248 personnes », « 1 société », « 3 sur 248 personnes » (`table.count*` with the nouns of §12; grouped
  digits, « 3 000 »).
- The « sur 248 » total and the empty / only-archived distinction (§1.5) need counts, not rows: Personnes reads `total`
  from a `limit: 1` call. Sociétés needs every row for the legal-form options, so it keeps one list with
  `archived: "include"` and no `query` or `legal_forms`, and takes its counts and its unsearched table from it
  (`archived_at` tells the live rows apart).

### 1.5 States

| State | Frame |
|-------|-------|
| Default | §1.1. |
| Filtered (Sociétés) | Chip « Forme juridique : SARL, SAS », filtered count. |
| Quick search | Field filled with ×, filtered count. |
| Archived shown | Switch on, one archived row among live ones. |
| Empty (no record at all) | Header **without** the button; #41 `empty.personnes.*` / `empty.societes.*` with its action. |
| Only archived records, switch off | #41 compact block `table.empty.archived.*` + « Afficher les archivés ». |
| No result | #41 compact block `table.empty.filtered.*`. |
| Loading | #41 skeleton. Rows appear only when **every page** has arrived (a partial list would re-order under the user). |
| Error (first page or any other) | #41 error block, detail `formatAppError`, « Réessayer ». Never a partial list. |
| 3 000 rows | As default, scroll bar small, count « 3 000 personnes ». |

### 1.6 Behaviour, keyboard, focus

- Click or `↩` on a row opens the page; focus goes to its `h1`. No selection, no checkbox, no bulk action.
- Arriving on a list: focus on the `h1`.
- Tab order: « Nouvelle … » → search → [Filtrer] → switch → [chips] → sortable headers → grid (one stop).
- A record changed elsewhere refreshes the rows; the focused row keeps focus by id, else the row at the same position.

| Key | Effect |
|-----|--------|
| `⌘F` | focus the search field and select its text |
| `⌘N` | open the page's quick-create modal |
| `↓` in the search | first row |
| `↑` `↓` `Début` `Fin` `⇞` `⇟` | move in the grid |
| `↩` | open the row |
| `Échap` | in the search: clear, then go to the grid |

VoiceOver: #41 §1.10. Grid named « Personnes » / « Sociétés »; a row reads e.g. « Ligne 3 sur 249, Benali Karim,
Architecte, k.benali@exemple.fr, 01 44 55 66 77, Benali Conseil, Atelier Aubry, SCI des Tilleuls ».

---

## 2. Detail pages: common frame

```
‹ Personnes                                                        breadcrumb link
┌ Personne archivée le 12/03/2026. Elle est masquée dans les listes.      [Restaurer] ┐   only when archived
└──────────────────────────────────────────────────────────────────────────────────┘
Hélène Aubry  (Archivée)                                                    […]      h1, pill, menu
Madame · Gérante                                                                    subtitle, muted
[sections, D2, each an h2 above a card]
```

- **`h1`:** « Prénom Nom », or the company name. Long names wrap. It shows the stored value, not the draft.
- **Subtitle:** person « {civilité} · {profession} » ; company « {forme juridique} · {ville du siège} ». Absent parts
  are omitted with their separator; nothing at all = no line. The civility is edited in the identity card only.
- **« … » button:** accessible name « Actions sur la personne » / « … sur la société ». Items: « Archiver » (or
  « Restaurer »), separator, « Supprimer définitivement… » (destructive tone).
- **Cards, group titles:** `SettingGroup`, moved to the kit (§13 item 6), 24 px between sections.
- Window title: the list's, never the name (spec 21).

### 2.1 Tab order and focus

Breadcrumb → [Restaurer] → « … » → identity fields (top to bottom) → [settings link] → [Siège social] → coordonnées
(each row: handle, value link, Modifier, « … » ; then « Ajouter une coordonnée ») → rattachements (« Ajouter un
rattachement », then each row: name link, Modifier, Retirer) → notes (focus-mode button, editor). On opening a page,
focus on the `h1`. No page-specific chord besides `⌘N` (D11) and `⇧⌘↩` (notes focus mode).

### 2.2 States

| State | Frame |
|-------|-------|
| New record (only a name) | Header without subtitle; every other field « Non renseigné » ; sections with their empty line (§5, §7); notes placeholder of the editor. |
| Everything filled | §3, §4 samples. |
| Archived | Banner (`--statut-attention-fond`, `archive` icon, `role="status"`), pill next to the `h1`. Everything stays editable. |
| Loading | Breadcrumb, a title bar skeleton, one card skeleton per section (#43 style), `aria-busy`, hidden « Chargement de la fiche ». |
| Read error | Breadcrumb, `h1` « Impossible d’afficher cette fiche », the `formatAppError` text, « Réessayer ». `role="alert"`. A failed refetch keeps the page. |
| Deleted / not found | Centred block (`PageBlock` of `app/shell/pages.tsx`, exported; the window title stays the list's): `h1` « Élément supprimé », « Cette fiche a été supprimée ou n’existe pas. », link « Retour aux personnes » / « Retour aux sociétés ». If it held unsaved notes, also the #52 `AutosaveNotice` in its `deleted` state (« Copier ma version »). Focus on the `h1`. |
| Narrow (960 px) | Unchanged: the 44 rem column fits. |
| Text 150 % / 200 % | Below 32 rem of column width, field labels go above their controls; contact rows put their label and pill on a second line. Draw 150 %. |

---

## 3. Person page

```
IDENTITÉ
  Civilité            Madame
  Prénom              Hélène
  Nom                 Aubry
  Profession          Gérante
  Date de naissance   04/09/1978            only when the setting is on
  Lieu de naissance   Nantes
  Nationalité         Française
COORDONNÉES                                                             (§5)
SOCIÉTÉS                                              [Ajouter un rattachement]   (§7)
RÔLES DANS LES DOSSIERS
  Les rôles dans les dossiers apparaîtront ici.
NOTES                                                     [Enregistré] [⤢]
  (editor)
```

Setting **off**: the three optional fields are not in the DOM; under Profession, a hairline then
« Date de naissance, lieu de naissance et nationalité : champs désactivés. » + link « Activer dans Réglages ›
Général » (opens the settings window at Général). Same text whether or not values are stored. Setting loading or
unreadable: neither fields nor line.

---

## 4. Company page

```
IDENTITÉ
  Nom                 Atelier Aubry
  Forme juridique     SARL                                   combobox (§6)
  SIREN               732 829 320
  SIRET               732 829 320 00074
  N° de TVA           FR44 732 829 320
  Site web            https://www.atelier-aubry.exemple.fr        [↗ Ouvrir]
SIÈGE SOCIAL
  12 rue des Lilas                                                [Modifier] [Supprimer]
  44000 Nantes
COORDONNÉES                                                             (§5)
PERSONNES RATTACHÉES                                  [Ajouter un rattachement]   (§7)
NOTES
```

(No « Rôles dans les dossiers » on a company: spec 15.) The client section (#59) will sit after the affiliated persons;
nothing is drawn for it.

### 4.1 Identifiers and website

- SIREN, SIRET, TVA: exactly #43 (grouped display, save together on blur or `↩`, held note, errors under the named
  field). Placeholders on focus: `123 456 789`, `123 456 789 00012`, `FR12 345 678 901`.
- Website: saved on blur or `↩` only, as the identifiers (a half-typed address is accepted by the server); without a
  scheme, `https://` is added before sending. Once a value is stored, an `ExternalLink` « Ouvrir le site » shows next to
  the field: it brings the icon, the « (ouvre le navigateur) » announcement and, through `openLink`, the error toasts.

### 4.2 « Siège social »

- Empty: « Aucune adresse de siège social. » + « Ajouter l’adresse du siège ».
- Filled: the address on up to 4 lines (country only when not France), « Modifier » and « Supprimer ».
- Editing: the address form of §5.3 **without** the label field and without the « principale » checkbox, in the card,
  with « Annuler » / « Enregistrer ». Saving creates or updates the point labelled « Siège social » (primary if the
  company has no other primary address). Same keyboard, discard, conflict and error rules as §5.
- « Supprimer »: at once, toast « Adresse du siège supprimée » with *Annuler*.
- Focus: after save → « Modifier » ; after cancel → the button that opened; after remove → « Ajouter l’adresse du siège ».
- The first address labelled « Siège social » is left out of « Coordonnées ». A second one stays there. 
- The head-office point belongs to no group of D4: every save puts it first among the addresses, so that a second
  « Siège social » never takes its place.

---

## 5. Contact points

### 5.1 Layout

```
COORDONNÉES
  Courriel
  ⠿ ✉  h.aubry@exemple.fr        Professionnel   (Principal)          [✎] […]
  ⠿ ✉  helene.aubry@exemple.org  Personnel                            [✎] […]
  Téléphone
    ☎  06 12 34 56 78            Mobile          (Principal)          [✎] […]
  Adresses
    ⌂  12 rue des Lilas, 44000 Nantes   Domicile (Principale)         [✎] […]
  [+ Ajouter une coordonnée ▾]
```

- A group shows only when it has points; group names are `h3`: Courriel, Téléphone, Adresses, Autres.
- Row: handle (only with 2 points or more in the group; its column is always reserved), kind icon (`mail`, `phone`,
  `map-pin`, `at-sign`), value, label (muted), pill « Principal » / « Principale » (addresses), edit button, « … ».
- E-mail and phone values are `ExternalLink`s (`mailto:`, `tel:`), names « Écrire à {value} » / « Appeler {value} ». An address is
  text on one line, wrapping; other is text.
- The `href` is not the stored text, because `openLink` refuses any space: `tel:` keeps only the digits and a leading
  `+`, and drops the `(0)` that follows a country code (`+33 (0)6 12 34 56 78` → `tel:+33612345678`). The number starts
  at the first `+` or digit and ends at the first letter, `,`, `;` or `#` after it, so an extension is not dialled
  (`01 44 55 66 77 poste 12` → `tel:0144556677`). A « / » with a space on both sides ends it too, so the first of two
  numbers is dialled (`06 12 34 56 78 / 01 44 55 66 77` → `tel:0612345678`); without spaces it only separates digits
  (`06/12/34/56/78` → `tel:0612345678`). `mailto:` percent-encodes the part before `@`.
- « … » : « Définir comme principal » (« principale » for an address; absent on the primary one), « Supprimer ».
- Actions are always visible, muted.
- Empty section: « Aucune coordonnée. » + the add button.
- At 50 points the add button is `aria-disabled` with the `validation.contact_point.too_many` text under it.

### 5.2 Add menu

« Ajouter une coordonnée » opens a menu: Courriel, Téléphone, Adresse, Autre. The form opens at the end of that group
(the group appears if needed), focus on its first field.

### 5.3 Inline form (in place of the row, or appended)

| Kind | Fields, in Tab order |
|------|----------------------|
| Courriel | Courriel (`type="email"`), Libellé, « Coordonnée principale » (checkbox) |
| Téléphone | Téléphone (`type="tel"`), Libellé, checkbox |
| Adresse | Adresse, Complément d’adresse, Code postal + Ville (side by side), Pays (required-choice combobox, default France), Libellé, « Adresse principale » |
| Autre | Valeur, Libellé, checkbox |

Then « Annuler » and « Enregistrer ».

- **Label:** free-text combobox. Suggestions: courriel `Professionnel, Personnel` ; téléphone `Mobile, Bureau,
  Domicile` ; adresse `Domicile, Bureau, Correspondance` (+ `Siège social` on a company) ; autre `Fax, Messagerie,
  Réseau social`. Field label « Libellé » with the kit's « (facultatif) », no placeholder.
- **One form open at a time.** Opening another one, or leaving the page, with a changed form asks « Abandonner la
  saisie ? » (#41 §2.4 dialog). An unchanged form closes silently. Quitting Harvey drops it: a point is saved only with
  « Enregistrer » (spec 17).
- `↩` in a single-line field saves (in an open combobox: chooses first). `Échap` cancels (closes an open combobox
  first).
- Saving: « Enregistrer » shows `firm.saving`, fields read-only.
- Server error: under the named field (`contact_points.<i>.<field>`), focus on it. An error on another point or
  without a field: banner at the top of the form (`role="alert"`).
- **Conflict** (the point changed elsewhere, before or during the save): notice in the form (#43 §6.5: `error.conflict`,
  `firm.conflict.held`, button `firm.conflict.retry`); the typed values stay. Point deleted elsewhere: notice
  « Cette coordonnée a été supprimée ailleurs. » + « L’ajouter à nouveau ».
- **« Ma saisie »** is what was typed or checked since the form opened. `firm.conflict.retry` writes it over the stored
  point, and every field left untouched keeps its stored value: value, label, « principale ». The address (both lines,
  postal code, city, country) is one: if any of them was touched, the form's whole address is written, else the stored
  one is kept, never a mix of two. The same holds for « Siège social », also when another address took its place.
  « L’ajouter à nouveau » writes the whole form.

### 5.4 Immediate actions

- **Définir comme principal:** applied at once; the pill moves. Announce « {value} : coordonnée principale. »
- **Supprimer:** at once, toast « Coordonnée supprimée » with *Annuler*. Undone message « Suppression annulée ». Undo
  puts the point back at its position (without the primary flag if another took it), as a new point: it is sent without
  its `id`, which the server no longer knows (`not_found`). « L’ajouter à nouveau » (§5.3) and the undo of §4.2 do the same.
- **Reorder:** #44 §5.6 (mouse) and §5.7 (keyboard: `Espace`/`↩` pick up, `↑` `↓` `Début` `Fin`, `Espace`/`↩` drop,
  `Échap`/`Tab` cancel), inside one group, with the `ref.reorder.*` messages (`{list}` = group name, `{label}` =
  value). Failure: the order returns, `ref.reorder.failed` announced, toast with the error.
- Any other failure: error toast; the list shows the stored state.

### 5.5 Focus after each action

| Action | Focus |
|--------|-------|
| Point added | « Ajouter une coordonnée » (adding often chains) |
| Point edited and saved | that row's « Modifier » |
| Cancel | the button that opened the form |
| Set primary | that row's « … » |
| Removed | next row's « Modifier » in the group, else previous, else « Ajouter une coordonnée » |
| Reorder | stays on the handle |

VoiceOver: each row is a list item, « Courriel, h.aubry@exemple.fr, Professionnel, principal ». Buttons: « Modifier
{value} », « Actions sur {value} », « Déplacer {value} ». Save: « Coordonnée enregistrée. » (polite).

---

## 6. Combobox (new kit control)

An input with a chevron button and a popover list as wide as the control, at most 8 rows of 2.25 rem, then scroll.
Two modes:

| | Free text (legal form, contact label) | Required choice (société, personne, pays) |
|---|---|---|
| Value | the typed text | one option |
| Highlight on open | none (until arrows) | first match, or the current value |
| Text matching nothing, then blur or `Tab` | kept | reverts to the last chosen option (empty if none) |
| `Tab` with a highlight | takes it only if reached with the arrows | takes it if the text was typed |

- Opens on click, typing, `↓` or `⌥↓`; not on focus alone. Filter: contains, case and accent ignored; legal forms
  offer SARL, SAS, SASU, SA, SCI, EURL, SELARL, SNC, Association, EI.
- Person / company search: server search, 200 ms, live records only, first 20 by name (empty query included). Option:
  name, then a muted second text (person: profession; company: city) to tell homonyms apart. More than 20 matches: a
  last, non-selectable line « Affinez la saisie pour voir les autres résultats. ».
- Pays: filtered in the window. The options are the ISO 3166-1 alpha-2 codes, a list `front` keeps (the server only
  checks for two letters), named by `Intl.DisplayNames("fr-FR", { type: "region" })` and sorted A to Z.

| Key | List closed | List open |
|-----|-------------|-----------|
| `↓` / `↑` | open | move (no wrap) |
| `↩` | the form's submit | choose the highlight and close (free text without highlight: keep the text, close) |
| `Échap` | the form's cancel | close, text unchanged |
| `Début` / `Fin` | caret | caret |

States to draw: closed (empty, filled), open, filtered, loading (« Recherche… » row with spinner), no result (required
choice: « Aucune société ne correspond. » / « Aucune personne ne correspond. » + « Créez d’abord la fiche depuis le menu
« + ». » ; free text: the list closes), keyboard highlight, search error (« La recherche a échoué. Modifiez votre saisie
pour réessayer. »), error and disabled.

VoiceOver: ARIA combobox pattern (`aria-expanded`, `aria-controls`, `aria-activedescendant`, `aria-autocomplete="list"`),
chevron « Afficher les propositions » (`tabIndex=-1`). Polite, debounced: « 3 résultats », « Aucun résultat ».

On the detail page, the legal form saves when an option is chosen, or as a text field (blur, `↩`, 600 ms) for free text.

---

## 7. Affiliations

### 7.1 Section

```
SOCIÉTÉS                                                  [Ajouter un rattachement]
  En cours
   Atelier Aubry      (Gérant)   Depuis le 01/03/2021        (Contact principal)   [✎] [⊗]
   SCI des Tilleuls   (Associé)                                                    [✎] [⊗]
  Passés
   Benali Conseil     (Salarié · désactivé)  Du 01/09/2015 au 31/08/2019 (Archivée) [✎] [⊗]
```

- « En cours » / « Passés » (`h3`) show only when at least one link is past; server order.
- Row: other side's name (link), role `StatusBadge` (detail size; deactivated = `inactive`), dates, pills « Contact
  principal » and « Archivée » (the other side is archived). On the company page the name is the person.
- Dates: « Depuis le {date} » (« À partir du {date} » when the start is after today), « Jusqu’au {date} », « Du {start}
  au {end} », nothing when both are empty.
- Empty: « Aucune société rattachée. » / « Aucune personne rattachée. ».
- Buttons: « Modifier » (`pencil`, name « Modifier le rattachement : {name}, {role} ») and « Retirer » (`unlink`, name
  « Retirer le rattachement : {name}, {role} »).

### 7.2 Dialog

`QuickCreateModal`. Title « Ajouter un rattachement » / « Modifier le rattachement »; submit « Ajouter » /
« Enregistrer ».

| Field | Person page | Company page | Editing |
|-------|-------------|--------------|---------|
| Other side (required) | Société (combobox) | Personne (combobox) | read-only text |
| Rôle (required) | `RefValuePicker`, default preselected on add; current deactivated role shown « désactivé » | same | same |
| Date de début (facultatif) | `DateField` | same | same |
| Date de fin (facultatif) | `DateField`, help « Laissez vide si le rattachement est en cours. » | same | same |
| Contact principal | checkbox, unchecked | same | current |

- First focus: the combobox on add, Rôle on edit. Tab order: fields → Annuler → submit → ×.
- Required choices empty on submit: `form.required` under each.
- **Primary replacement** (checkbox checked and the company has another primary contact): note under it,
  « Le contact principal actuel de la société, s’il y en a un, sera remplacé. » (`role="status"`). On the person page,
  where the dialog does not know the company's contacts, the note shows whenever the box is checked: nothing is loaded.
- Errors: dates under their field (`validation.affiliation.*`), role under Rôle (`ref.inactive`, `ref.wrong_list`;
  missing value: `validation.reference_missing`). **Duplicate, overlap:** banner with `conflict.affiliation.*`, form
  kept, focus on submit.
- **Stale** (`conflict.stale`): banner `error.conflict`; untouched fields take the stored values. **Deleted elsewhere:** banner « Ce rattachement a
  été supprimé ailleurs. », submit `aria-disabled`. **Other side gone:** « Cette fiche n’existe plus. Choisissez-en une
  autre. » under the combobox.
- Close: #41 dirty rule. Focus: after add or edit → that row's « Modifier » ; after cancel → the opener. Announce
  « Rattachement ajouté. » / « Rattachement enregistré. ».

### 7.3 Removal

`ConfirmDialog`, initial focus « Annuler ».

- Title « Retirer ce rattachement ? »
- « Le rattachement entre {person} et {company} ({role}) sera supprimé. Cette action est irréversible. Pour garder
  l’historique, renseignez plutôt une date de fin. »
- Confirm « Retirer ». No toast (spec 5); announce « Rattachement retiré. ».
- Focus: next row's « Modifier », else previous, else « Ajouter un rattachement ». Cancel → the « Retirer » button.

---

## 8. Fields on the detail page

Each card is a list of rows: label column (muted, 13 px), control after it (sizes: `README.md`). No
« (facultatif) » marker (as #43 D4); « Nom » has `aria-required`.

| State | Look |
|-------|------|
| Rest | plain text, no border, no fill, 8 px inner padding (so nothing moves on focus) |
| Empty at rest | « Non renseigné » muted (placeholder) |
| Hover | `--surface-survol` fill, 1 px border, text cursor |
| Focus | #41 input border and `--ring`; placeholder becomes the format example where one exists, else empty |
| Saving (> 400 ms) | #43: spinner « Enregistrement… » at the row's end |
| Saved | « ✓ Enregistré » at the row's end, 2 s |
| Error | destructive border, message under the control (#41) |
| Conflict | #43 §6.5 notice under the control, user's text kept |
| Held | #43 note `firm.held` / `firm.held.maintenance` |

- Behaviour: spec 6 and #43 (600 ms, blur, `↩`, `Échap` reverts). Civilité (select « Non renseigné » / Madame /
  Monsieur) saves on choice. Dates: `DateField` parsing on blur, then save.
- « Nom » emptied: `validation.person.last_name_required` / `company.name_required` under it; `Échap` restores.
- Refetch: untouched fields update silently; a touched field whose stored value moved shows the conflict notice and is
  not saved (spec 5). Focus is never moved by a save, a refetch or a notice.
- Control widths: `README.md`.
- VoiceOver: « Nom, obligatoire, champ de saisie, Aubry » ; empty: « Profession, champ de saisie, Non renseigné » ;
  saved « {label} : enregistré » (`settings.saved_announce`; several: `firm.saved_announce_many`); errors `role="alert"`.

### 8.1 Notes

#50 / #52 / #53 unchanged: `h2` « Notes », editor `document` variant labelled « Notes », status and focus button above
it, notices sticky. Min height 12 rem, grows with its content, the page scrolls. The focus-mode title is the record's
name.

---

## 9. Quick-create modals

#41 `QuickCreateModal`; registered in the « + » menu (icons `user`, `building-2`). Titles and menu labels reuse
`empty.personnes.action` / `empty.societes.action`.

| Nouvelle personne | Nouvelle société |
|-------------------|------------------|
| Nom (required, first focus) | Nom (required, first focus) |
| Prénom (facultatif) | Forme juridique (facultatif), combobox |
| Civilité (facultatif) | SIREN (facultatif) |
| Profession (facultatif) | Courriel (facultatif) |
| Courriel (facultatif) | Téléphone (facultatif) |
| Téléphone (facultatif) | |

- `↩` creates (in an open combobox it chooses first), then the modal closes, the page opens, focus on its `h1`, toast
  « Personne créée » / « Société créée ». E-mail and phone are sent as primary points with no label.
- Frames: empty; filled; errors (« Nom » empty: `validation.person.last_name_required` /
  `validation.company.name_required` ; SIREN `123 456 788`: `validation.company.siren_invalid` ; bad e-mail under
  Courriel); legal-form list open.
- Server errors on `contact_points.<i>.value` go to Courriel or Téléphone (the one sent at that index).

---

## 10. Archive and delete

**Archive** (menu): at once. Banner and pill appear, toast « Personne archivée » / « Société archivée » with *Annuler*
(undone: « Archivage annulé »). Focus stays on « … ». Banner text: « Personne archivée le {date}. Elle est masquée dans
les listes. » (« Société … »).

**Restaurer** (banner or menu): banner goes, toast « Personne restaurée » / « Société restaurée ». Focus: from the
banner → `h1` ; from the menu → « … ».

**Delete** (`ConfirmDialog`, initial focus « Annuler »):

- Title « Supprimer cette personne ? » / « Supprimer cette société ? »
- « La fiche « {name} », ses coordonnées et ses notes seront supprimées définitivement. Cette action est
  irréversible. », button `confirm.delete_forever`.
- Success: list of the section, focus on its `h1`, toast « Personne supprimée » / « Société supprimée ».
- **Refused** (`*.has_linked_data`): the delete dialog closes and a second `ConfirmDialog` opens, `tone="neutral"`,
  title « Suppression impossible », text `conflict.*.has_linked_data` (§12.9), `cancelLabel` « Fermer » (focus), confirm
  « Archiver à la place » (archives, toast, focus on « … »).
- **Refused, already archived:** the same with `contacts.delete.refused_archived` and « Fermer » only (`ConfirmDialog`
  gets an optional confirm button).
- Other error: #41 §4.1.

---

## 11. Réglages › Général

After « Identifiants », a group:

```
CONTACTS
┌──────────────────────────────────────────────────────────────┐
│ Date et lieu de naissance, nationalité                  (○)  │
│ Masqués par défaut, pour ne recueillir que les données utiles│
│ à vos dossiers. Désactiver ce réglage masque les valeurs     │
│ déjà saisies sans les supprimer.                             │
└──────────────────────────────────────────────────────────────┘
```

#42 `SettingRow` with a switch, off by default, saves at once, « Enregistré », `role="switch"`, help as
`aria-describedby`. Loading, error and maintenance as the rest of the section. Frames: off, on. It is the last stop of
the section's Tab order. Since the intro covered only invoices, `settings.general.intro` changes (§12). Not shown in
onboarding.

**Mentions:** persons (« Prénom Nom ») and companies are added to the `@` search; nothing new to draw (#51).

---

## 12. Copy

Plural pairs are `<key>.one` / `.other`. Rows marked *(change)* replace an existing value.

### 12.1 Reused as they are

`nav.personnes`, `nav.societes`, `page.title_suffix`, `empty.personnes.*`, `empty.societes.*`, `table.*`,
`quick_create.*`, `confirm.*` (`confirm.cancel` for every « Annuler »), `a11y.close` (« Fermer »), `toast.*`, `form.*`, `link.*`, `error.*`, `settings.saved`, `settings.saved_announce`,
`settings.error.*`, `firm.saving`, `firm.held`, `firm.held.maintenance`, `firm.conflict.held`, `firm.conflict.retry`,
`firm.saved_announce_many`, `firm.placeholder.siren|siret|vat_number`,
`firm.field.siren|siret|city|address_line1|address_line2|postal_code|country` (fields, forms and columns), `ref.reorder.*`, `ref.list.affiliation_role`.

### 12.2 New: lists and pages

Column headers reuse the field, kind and group keys: `contacts.field.name|profession|legal_form`,
`contacts.point.kind.email|phone`, `contacts.group.companies|persons`, `firm.field.siren|city`.

| Key | French |
|-----|--------|
| `contacts.persons.search` | Rechercher par nom, courriel ou téléphone |
| `contacts.companies.search` | Rechercher par nom, SIREN, courriel ou téléphone |
| `contacts.persons.noun.one` / `.other` | personne / personnes |
| `contacts.companies.noun.one` / `.other` | société / sociétés |
| `contacts.cell.more` | {name}, +{count} |
| `contacts.archived.badge` | Archivée |
| `contacts.archived.sr_prefix` | Archivée : |
| `contacts.person.actions` | Actions sur la personne |
| `contacts.company.actions` | Actions sur la société |
| `contacts.action.archive` | Archiver |
| `contacts.action.restore` | Restaurer |
| `contacts.action.delete` | Supprimer définitivement… |
| `contacts.action.remove` | Supprimer |
| `contacts.loading` | Chargement de la fiche |
| `contacts.read_error.title` | Impossible d’afficher cette fiche |
| `contacts.gone.title` | Élément supprimé |
| `contacts.gone.text` | Cette fiche a été supprimée ou n’existe pas. |
| `contacts.gone.back_persons` | Retour aux personnes |
| `contacts.gone.back_companies` | Retour aux sociétés |

### 12.3 New: fields

| Key | French |
|-----|--------|
| `contacts.group.identity` | Identité |
| `contacts.group.points` | Coordonnées |
| `contacts.group.companies` | Sociétés |
| `contacts.group.persons` | Personnes rattachées |
| `contacts.group.matter_roles` | Rôles dans les dossiers |
| `contacts.group.notes` | Notes |
| `contacts.matter_roles.empty` | Les rôles dans les dossiers apparaîtront ici. |
| `contacts.field.civility` | Civilité |
| `contacts.civility.madame` | Madame |
| `contacts.civility.monsieur` | Monsieur |
| `contacts.field.first_name` | Prénom |
| `contacts.field.profession` | Profession |
| `contacts.field.birth_date` | Date de naissance |
| `contacts.field.birth_place` | Lieu de naissance |
| `contacts.field.nationality` | Nationalité |
| `contacts.field.name` | Nom |
| `contacts.field.legal_form` | Forme juridique |
| `contacts.field.vat_number` | N° de TVA |
| `contacts.field.website` | Site web |
| `contacts.field.website.open` | Ouvrir le site |
| `contacts.empty_value` | Non renseigné |
| `contacts.identity_hidden.text` | Date de naissance, lieu de naissance et nationalité : champs désactivés. |
| `contacts.identity_hidden.link` | Activer dans Réglages › Général |

### 12.4 New: contact points and head office

| Key | French |
|-----|--------|
| `contacts.point.add` | Ajouter une coordonnée |
| `contacts.point.empty` | Aucune coordonnée. |
| `contacts.point.kind.email` | Courriel |
| `contacts.point.kind.phone` | Téléphone |
| `contacts.point.kind.address` | Adresse |
| `contacts.point.kind.other` | Autre |
| `contacts.point.group.address` | Adresses |
| `contacts.point.group.other` | Autres |
| `contacts.point.value` | Valeur |
| `contacts.point.label` | Libellé |
| `contacts.point.is_primary` | Coordonnée principale |
| `contacts.point.is_primary.address` | Adresse principale |
| `contacts.point.primary` | Principal |
| `contacts.point.primary.address` | Principale |
| `contacts.point.save` | Enregistrer |
| `contacts.point.edit` | Modifier {value} |
| `contacts.point.menu` | Actions sur {value} |
| `contacts.point.move` | Déplacer {value} |
| `contacts.point.make_primary` | Définir comme principal |
| `contacts.point.make_primary.address` | Définir comme principale |
| `contacts.point.write` | Écrire à {value} |
| `contacts.point.call` | Appeler {value} |
| `contacts.point.saved` | Coordonnée enregistrée. |
| `contacts.point.primary_announce` | {value} : coordonnée principale. |
| `contacts.point.removed` | Coordonnée supprimée |
| `contacts.point.undone` | Suppression annulée |
| `contacts.point.deleted_elsewhere` | Cette coordonnée a été supprimée ailleurs. |
| `contacts.point.add_again` | L’ajouter à nouveau |
| `contacts.point.suggest.professional` | Professionnel |
| `contacts.point.suggest.personal` | Personnel |
| `contacts.point.suggest.mobile` | Mobile |
| `contacts.point.suggest.office` | Bureau |
| `contacts.point.suggest.home` | Domicile |
| `contacts.point.suggest.mail` | Correspondance |
| `contacts.point.suggest.fax` | Fax |
| `contacts.point.suggest.messaging` | Messagerie |
| `contacts.point.suggest.social` | Réseau social |
| `contacts.head_office` | Siège social |
| `contacts.head_office.empty` | Aucune adresse de siège social. |
| `contacts.head_office.add` | Ajouter l’adresse du siège |
| `contacts.head_office.edit` | Modifier |
| `contacts.head_office.removed` | Adresse du siège supprimée |

`contacts.head_office` is also the address-label suggestion and must stay exactly « Siège social » (the backend's label).
The legal-form suggestions are names, not catalog strings.

### 12.5 New: combobox

| Key | French |
|-----|--------|
| `combobox.toggle` | Afficher les propositions |
| `combobox.loading` | Recherche… |
| `combobox.empty` | Aucun résultat |
| `combobox.count.one` / `.other` | {count} résultat / {count} résultats |
| `combobox.more` | Affinez la saisie pour voir les autres résultats. |
| `combobox.error` | La recherche a échoué. Modifiez votre saisie pour réessayer. |

### 12.6 New: affiliations

| Key | French |
|-----|--------|
| `contacts.affiliation.add` | Ajouter un rattachement |
| `contacts.affiliation.edit_title` | Modifier le rattachement |
| `contacts.affiliation.submit_add` | Ajouter |
| `contacts.affiliation.submit_edit` | Enregistrer |
| `contacts.affiliation.adding` | Ajout… |
| `contacts.affiliation.saving` | Enregistrement… |
| `contacts.affiliation.active` | En cours |
| `contacts.affiliation.past` | Passés |
| `contacts.affiliation.empty_person` | Aucune société rattachée. |
| `contacts.affiliation.empty_company` | Aucune personne rattachée. |
| `contacts.affiliation.since` | Depuis le {date} |
| `contacts.affiliation.from` | À partir du {date} |
| `contacts.affiliation.until` | Jusqu’au {date} |
| `contacts.affiliation.range` | Du {start} au {end} |
| `contacts.affiliation.primary` | Contact principal |
| `contacts.affiliation.edit` | Modifier le rattachement : {name}, {role} |
| `contacts.affiliation.remove` | Retirer le rattachement : {name}, {role} |
| `contacts.affiliation.field.company` | Société |
| `contacts.affiliation.field.person` | Personne |
| `contacts.affiliation.field.role` | Rôle |
| `contacts.affiliation.field.start_date` | Date de début |
| `contacts.affiliation.field.end_date` | Date de fin |
| `contacts.affiliation.end_help` | Laissez vide si le rattachement est en cours. |
| `contacts.affiliation.no_company` | Aucune société ne correspond. |
| `contacts.affiliation.no_person` | Aucune personne ne correspond. |
| `contacts.affiliation.create_first` | Créez d’abord la fiche depuis le menu « + ». |
| `contacts.affiliation.replaces` | Le contact principal actuel de la société, s’il y en a un, sera remplacé. |
| `conflict.affiliation.deleted_elsewhere` | Ce rattachement a été supprimé ailleurs. |
| `validation.affiliation.party_gone` | Cette fiche n’existe plus. Choisissez-en une autre. |
| `contacts.affiliation.added` | Rattachement ajouté. |
| `contacts.affiliation.saved` | Rattachement enregistré. |
| `contacts.affiliation.removed` | Rattachement retiré. |
| `contacts.affiliation.remove_title` | Retirer ce rattachement ? |
| `contacts.affiliation.remove_text` | Le rattachement entre {person} et {company} ({role}) sera supprimé. Cette action est irréversible. Pour garder l’historique, renseignez plutôt une date de fin. |
| `contacts.affiliation.remove_confirm` | Retirer |

### 12.7 New: creation, archive, delete

| Key | French |
|-----|--------|
| `contacts.person.created` | Personne créée |
| `contacts.company.created` | Société créée |
| `contacts.person.archived` | Personne archivée |
| `contacts.company.archived` | Société archivée |
| `contacts.archive.undone` | Archivage annulé |
| `contacts.person.restored` | Personne restaurée |
| `contacts.company.restored` | Société restaurée |
| `contacts.person.banner` | Personne archivée le {date}. Elle est masquée dans les listes. |
| `contacts.company.banner` | Société archivée le {date}. Elle est masquée dans les listes. |
| `contacts.person.delete_title` | Supprimer cette personne ? |
| `contacts.company.delete_title` | Supprimer cette société ? |
| `contacts.delete.text` | La fiche « {name} », ses coordonnées et ses notes seront supprimées définitivement. Cette action est irréversible. |
| `contacts.person.deleted` | Personne supprimée |
| `contacts.company.deleted` | Société supprimée |
| `contacts.delete.refused_title` | Suppression impossible |
| `contacts.delete.archive_instead` | Archiver à la place |
| `contacts.delete.refused_archived` | Cette fiche est liée à d’autres données, par exemple un rattachement. Elle ne peut pas être supprimée. Elle est déjà archivée, donc masquée dans les listes. |

The refusal of a live record is the `conflict.*.has_linked_data` text of §12.9.

### 12.8 Réglages

| Key | French |
|-----|--------|
| `settings.general.intro` *(change)* | Les informations du cabinet figurent sur vos factures. Tous les champs sont facultatifs et s’enregistrent au fur et à mesure. |
| `settings.general.group.contacts` | Contacts |
| `settings.contacts.identity.label` | Date et lieu de naissance, nationalité |
| `settings.contacts.identity.help` | Masqués par défaut, pour ne recueillir que les données utiles à vos dossiers. Désactiver ce réglage masque les valeurs déjà saisies sans les supprimer. |

### 12.9 Server errors: one message per key of the three contracts

`validation` keys are shown under the field (`validation.<key>`).

| Server key | Catalog key | French |
|------------|-------------|--------|
| `person.last_name_required` | `validation.person.last_name_required` | Saisissez le nom. |
| `person.too_long` | `validation.person.too_long` | Ce texte est trop long. |
| `person.birth_date_invalid` | `validation.person.birth_date_invalid` | Cette date n’existe pas. Saisissez-la au format jj/mm/aaaa. |
| `person.birth_date_future` | `validation.person.birth_date_future` | La date de naissance ne peut pas être dans le futur. |
| `person.limit_invalid` | `validation.person.limit_invalid` | La liste n’a pas pu être chargée. Réessayez. |
| `company.name_required` | `validation.company.name_required` | Saisissez le nom de la société. |
| `company.too_long` | `validation.company.too_long` | Ce texte est trop long. |
| `company.siren_invalid` | `validation.company.siren_invalid` | Ce SIREN n’est pas valide. Il comporte 9 chiffres. |
| `company.siret_invalid` | `validation.company.siret_invalid` | Ce SIRET n’est pas valide. Il comporte 14 chiffres. |
| `company.siret_siren_mismatch` | `validation.company.siret_siren_mismatch` | Les 9 premiers chiffres du SIRET doivent être le SIREN. |
| `company.vat_number_invalid` | `validation.company.vat_number_invalid` | Ce numéro de TVA n’est pas valide. Il commence par le code du pays ; en France : FR, une clé de 2 chiffres, puis le SIREN. |
| `company.vat_siren_mismatch` | `validation.company.vat_siren_mismatch` | Les 9 derniers chiffres du numéro de TVA doivent être le SIREN. |
| `company.website_invalid` | `validation.company.website_invalid` | Saisissez une adresse en https://, par exemple https://www.exemple.fr. |
| `company.limit_invalid` | `validation.company.limit_invalid` | La liste n’a pas pu être chargée. Réessayez. |
| `contact_point.too_many` | `validation.contact_point.too_many` | Une fiche ne peut pas avoir plus de 50 coordonnées. |
| `contact_point.duplicate_id` | `validation.contact_point.duplicate_id` | Une coordonnée apparaît deux fois. Rouvrez la fiche, puis réessayez. |
| `contact_point.too_long` | `validation.contact_point.too_long` | Ce texte est trop long. |
| `contact_point.value_required` | `validation.contact_point.value_required` | Ce champ est obligatoire. |
| `contact_point.email_invalid` | `validation.contact_point.email_invalid` | Saisissez une adresse e-mail valide. |
| `contact_point.phone_invalid` | `validation.contact_point.phone_invalid` | Saisissez un numéro avec au moins un chiffre. |
| `contact_point.address_required` | `validation.contact_point.address_required` | Saisissez au moins l’adresse, le code postal ou la ville. |
| `contact_point.country_invalid` | `validation.contact_point.country_invalid` | Ce pays n’est pas valide. |
| `contact_point.multiple_primary` | `validation.contact_point.multiple_primary` | Une seule coordonnée principale par type est possible. |
| `affiliation.date_invalid` | `validation.affiliation.date_invalid` | Cette date n’existe pas. Saisissez-la au format jj/mm/aaaa. |
| `affiliation.end_before_start` | `validation.affiliation.end_before_start` | La date de fin ne peut pas précéder la date de début. |
| `ref.inactive` | `validation.ref.inactive` | Ce rôle est désactivé. Choisissez-en un autre. |
| `ref.wrong_list` | `validation.ref.wrong_list` (exists) | Cette valeur n’est pas disponible pour ce champ. |
| `conflict.stale` | `error.conflict` (exists; no `conflict.conflict.stale`) | Cet élément a été modifié entre-temps. |
| `person.has_linked_data` | `conflict.person.has_linked_data` | Cette personne est liée à d’autres données, par exemple un rattachement. Elle ne peut pas être supprimée. Vous pouvez l’archiver : elle sera masquée dans les listes et vous pourrez la restaurer. |
| `company.has_linked_data` | `conflict.company.has_linked_data` | Cette société est liée à d’autres données, par exemple un rattachement. Elle ne peut pas être supprimée. Vous pouvez l’archiver : elle sera masquée dans les listes et vous pourrez la restaurer. |
| `affiliation.duplicate` | `conflict.affiliation.duplicate` | Ce rattachement existe déjà, avec le même rôle et la même date de début. |
| `affiliation.overlap` | `conflict.affiliation.overlap` | Cette personne a déjà ce rôle dans cette société sur une partie de la période. Changez les dates ou modifiez le rattachement existant. |
| `ref.in_use` | `conflict.ref.in_use` (exists) | (unchanged; reached from Réglages only) |
| `rich_text.too_deep` | `validation.rich_text.too_deep` (exists) | Ce texte est trop imbriqué. |
| `rich_text.too_large` | `validation.rich_text.too_large` | Ces notes sont trop longues. |
| `rich_text.table_too_large` | `validation.rich_text.table_too_large` | Un tableau de ces notes est trop grand. |
| `rich_text.unsupported_block`, `.unsupported_inline` | `validation.rich_text.<key>` | Ces notes contiennent un élément que Harvey ne sait pas enregistrer. |
| `rich_text.invalid_json`, `.invalid_block_id`, `.invalid_date`, `.invalid_heading_level`, `.invalid_mention`, `.invalid_props`, `.invalid_table` | `validation.rich_text.<key>` | Ces notes contiennent un élément non valide et ne peuvent pas être enregistrées. |

`not_found` (any entity) → `error.not_found`, or the specific notices above; `permission_denied` →
`error.permission_denied`; unknown keys → `error.<kind>`.

---

## 13. Kit changes for `front`

1. `Combobox` (§6).
2. `DataTable`:
   - `itemNoun` carries a gender, for « Archivée »;
   - `ColumnDef.fullText(row)` for a cell that shows a summary (several names): it feeds the tooltip on hover and row
     focus and the accessible name;
   - hiding a column by table width (§1.3) while it stays declared, so that its sort is kept;
   - the empty and only-archived states of §1.5 derived from `totalCount` and an archived count, in both modes (replaces
     the `archivedMayHide` guess);
   - grouped digits in the count, for every list;
   - `maxlength` on the search field, and a wider field: 26 rem, down to 24.5 rem at 960 px (`TableToolbar` fixes it at
     20 rem, capped at 24 rem).
3. `QuickCreateModal`: one submit verb (label and busy label; the footer hint follows it), so that editing does not say
   « Créer » or « Création… » (« Enregistrer », `firm.saving`); submit can be `aria-disabled` (§7.2). After a
   successful submit the caller chooses where focus goes (today it always returns to the opener): the `h1` of the new
   page (§9), the « Modifier » of the affiliation's row (§7.2).
4. `ConfirmDialog`: the confirm button is optional (§10).
5. `formatAppError` tries the key's message (`keyMessage`) before the kind's, so banners, dialogs and toasts all get it.
6. Move to the kit (spec 6): `settings/SavedFeedback.tsx`, `settings/InlineError.tsx`, the held and conflict notes of
   `FirmProfileForm.tsx`; `settings/SettingGroup.tsx`, with a slot for the title's action and optional dividers and
   margin (it replaces `GROUP_TITLE` and `GROUP_CARD` on these pages); the error banner inside `QuickCreateModal`, for the
   inline forms; also the reorder helpers of `settings/reference/reorder.ts` and the row handle of #44 (§5.4).
7. Mount an `AnnounceContext` provider and its live region (`useLiveRegion`) in the main window, and move `settings/context.ts`'s
   `useAnnounce` out of the settings: only `SettingsApp` provides it today, and its default does nothing, so every
   « Announce » of this file would be silent.
