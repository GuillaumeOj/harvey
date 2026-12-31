# Clients and prospects: frames and tokens (#59)

How the screens of [`clients-ux.md`](clients-ux.md) look. Behaviour, keyboard, VoiceOver and every French string are
there; this file maps each element to its token or class, and its sizes win over the spec's. Each frame exists in light
and dark: dark uses the same classes, only the token values change.

## Source file

The frames are in the shared **`Harvey.figcraft`** (Google Drive, never in the repo): pages **Clients** and
**Prospects**, the section « Client record » of **People** and **Companies**, and the section « Prospects by status » of
**Dashboard**. Masters are on **Components**: `Client / …` in « Clients and prospects », `Control / Segmented` and
`Control / Tab` in « Controls and forms », `Toast / Success with action` with the other toasts, and the new Lucide
icons `table-2`, `kanban`, `user-check` and `link` in « Icons · Lucide ». Rules: `docs/design-file.md`.

Sample data is fictitious. The window frames are 1200 × 800, with these exceptions:

- The record pages are drawn at full height.
- The tall dialogs are drawn in a taller window, given in the frame name. At 800 high, the dialog body scrolls between
  its header and its footer, as in the kit.

Conventions of the « text 150 % » and « sheet » frames: `docs/design-file.md`, « Exports ».

## Rules for the code

- Type: the rules of the #58 README, including « Aide » (12 / 16, regular), which is `text-[0.75rem]/[1rem]`.
- Use the existing constants, not new class strings: `LIST_PALETTE[color].dot` for a status dot (add `size-2 shrink-0
  rounded-full`), `ICON_BUTTON` and `SMALL_ICON_BUTTON` for icon buttons, `TEXT_BUTTON` for text buttons, `CONTROL` for a
  field box.
- Lists, record header, sections, fields, contact points, affiliations, dialogs and banners look like those of #58. Its
  [README](../../persons-and-companies-ui-lists-detail-pa/design/README.md) has their sizes; only what is new is below.
- No new colour token.
- Icon to label: 8 px (4 px on line 1 of a card, before the arrow of « Ouvrir la fiche » and in field messages).

## Lists

| Element | Token or class |
| --- | --- |
| Name column | « Nom Prénom », `corps-fort` |
| Kind column | `user` / `building-2` 16 `text-muted-foreground`, then `corps` |
| Status | `StatusBadge`, `size="table"`, in its list colour |
| Missing value | `Value` of the #58 lists (`—` and its hidden text) |
| Archived row | every text in `text-muted-foreground` + pill « Archivé » after the name; the badge keeps its colour |
| Header, Prospects | switch, then the primary button, `gap-2` |

Column widths: `clients-ux.md` §1.1, drawn as specified.

### Switch (`Control / Segmented`)

| Element | Token or class |
| --- | --- |
| Box | 32 high, `rounded-(--rayon-petit) border border-input bg-card`, padding 3, `gap-0.5` |
| Segment | icon 16 (`table-2`, `kanban`) + `corps`, `px-2 gap-2`, `text-muted-foreground` |
| Selected | `bg-accent text-accent-foreground`, icon and label |
| Focus | the `ring` outline around the whole box, not around a segment |

## Kanban

| Element | Token or class |
| --- | --- |
| Board | fills the height, columns `gap-2`; the scroll bar is always visible while the board overflows |
| Column header | 44 high, `px-2 py-1 gap-1.5`; status dot 8, label `corps-fort` on 2 lines at most, count `corps text-muted-foreground tabular-nums`; 4 px above the body |
| Column body | `bg-surface-separateur rounded-(--rayon-moyen)`, padding 4, `gap-2` between cards; never the status colour |
| Empty column | « Aucun prospect », `corps text-muted-foreground`, centred, 12 px from the top |
| Converted column | `user-check` 20 + hint, `corps text-muted-foreground`, centred, 24 px from the top |
| « Autres statuts » | no dot; hint in « Aide » size, muted, above the cards |
| Loading | header bars, then white cards with 3 bars `h-3 bg-surface-separateur` |

### Card (`Client / Kanban card`)

`rounded-(--rayon-petit) border border-border bg-card p-2 gap-1`.

| Element | Token or class |
| --- | --- |
| Line 1 | kind icon 16 muted, name `corps-fort` (2 lines, then truncated), « … » `SMALL_ICON_BUTTON` with `rounded-(--rayon-petit)`; `gap-1`, aligned to the top |
| Lines 2 to 4 | `corps text-muted-foreground`, one line each, truncated; the date is `tabular-nums`; a missing value leaves no line |
| « Autres statuts » | `StatusBadge` `inactive`, `size="table"` |

| State | Look |
| --- | --- |
| Hover | border `surface/bordure-controle` |
| Focus | 2 px `ring`, inside the card so the column does not cut it |
| Dragged | border `marque/primaire` + `shadow-(--ombre-flottant)` |
| Dragged over a converted column | the same + badge « Conversion »: 20 high, `rounded-full bg-primary text-primary-foreground etiquette`, `user-check` 14 |
| Waiting | 60 % opacity, `loader-circle` 16 in place of « … » |
| Place left empty | same height, no fill, 1 px dashed `surface/bordure-controle` |

At 960 px the name has about 66 px: « Transports » just fits. Use `overflow-wrap: anywhere` for a
longer word.

### Column under the pointer

| Column | Body | Strip (`Client / Drop strip`) |
| --- | --- | --- |
| `open` | `bg-marque-primaire-teinte`, 2 px **dashed** `ring` | « Déposer ici », `bg-primary text-primary-foreground corps-fort` |
| `lost` | the same | « Déposer pour marquer comme perdu », the same |
| `converted` | `bg-marque-primaire-teinte-appuye`, 2 px **solid** `ring` | the same colours; `user-check` 24, title `corps-fort`, « La conversion est définitive. » in `corps` |
| « Autres statuts » | unchanged fill; header and cards at 60 % | « Impossible de déposer ici », `bg-card text-foreground border border-input`, full opacity |

The strip is laid over the top of the body, 4 px from its edges, `rounded-(--rayon-petit) p-2`, centred text. Draw the
2 px border inside the body (inset `outline`), so nothing moves.

### « Déplacer vers… » menu

16 rem (256), the kit menu. Each status has its 8 px dot. The current status is at 50 % with `check`. « Converti
(convertir en client) » is alone between two separators, then « Ouvrir la fiche ».

## Client page

| Element | Token or class |
| --- | --- |
| Header | `titre-page`; line 2 « Client · Personne » `corps text-muted-foreground` + `StatusBadge` `size="detail"`; line 3 first e-mail and phone, icon 16 + link, `gap-6` |
| Actions | « Convertir en client » primary with `user-check`, « Nouveau dossier » secondary, « … » 32 px; `gap-2`; under the name at 150 % |
| Tab list | bottom border 1 px `border-border`, `gap-2` |
| Tab (`Control / Tab`) | 36 high, `px-2 corps text-muted-foreground` |
| Selected tab | `corps-fort text-foreground` + 2 px `marque/primaire` over the bottom border |
| Section action | « Ouvrir la fiche » `corps-fort text-primary` + `arrow-up-right` 14, or a 32 px secondary button « Modifier » |

### Aperçu

| Element | Token or class |
| --- | --- |
| Suivi | `Record / Field` of #58; the status field shows its 8 px dot before the label |
| Field widths | status, area and source 16 rem (256), first contact and short code 10 rem (160), reason full width |
| Contact, Profil de facturation | `Client / Read-only row`: 30 high at least, label column 10.5 rem (168) + 16, `corps`; no hover, no box |
| « Suit la fiche » | `link` 14 + `corps text-muted-foreground`, at the right end; right after the value below 32 rem |
| Contact points | the row of #58 without its handle and its actions |
| Incomplete billing profile | clients only (`clients-ux.md` §8.3): `triangle-alert` 16 `statut/attention` + `corps text-muted-foreground`, last line of the card (`record-28`) |

« Bientôt disponible »: `titre-section` + `corps text-muted-foreground`, centred, 96 px under the tabs.

## Dialogs

| Element | Token or class |
| --- | --- |
| Billing, creation, reason | the 30 rem (480) `QuickCreateModal` |
| Footer | the « ↩ » hint is left out when the submit label is long: « Marquer comme perdu », « Enregistrer et convertir », « Créer quand même » |
| Billing address | `fieldset`, legend `corps-fort`, help in « Aide » size; postcode 150 px next to the city, country 18 rem (288) |
| Chosen contact | 48 high, `bg-background border border-border rounded-(--rayon-petit) pl-3 pr-1 gap-2`; name `corps-fort`, kind muted, « Changer » in `TEXT_BUTTON` |
| Contact options | `Menu / Group header` for « Personnes » and « Sociétés »; option 36 high, as the kit `Combobox` |
| Search without a result | the list closes; « Aucun contact ne correspond. » in `corps text-muted-foreground` is under the field (`role="status"`), above the two « Nouvelle … » buttons, so they stay visible |
| Contact with a record | `bg-statut-attention-fond rounded-(--rayon-petit)`, `triangle-alert` 16 `statut/attention`, `corps`, link « Ouvrir la fiche » under the text; the submit button is disabled |
| Refused conversion | the same box in `bg-statut-info-fond`, `info` 16 `statut/info`; focus is on the first field in error |
| Reason | textarea of 4 lines (90 px), the box of `CONTROL`; counter in « Aide » size, right; error at the left of the same line |
| Both notices | one shared part with a tone: extend the kit `FormBanner`, which has this box for errors |
| New contact | `titre-carte` « Nouvelle personne » + text button; hairline before the client fields |
| Similar contact (#60) | `Form / Duplicate warning`, under the fields of the new contact |

## Other pages

- **« Fiche client »** on a person or a company: a section card between the affiliations and « Rôles dans les dossiers »
  or « Notes ». One line: stage `corps-fort`, `StatusBadge` `size="detail"`, pill « Archivée », link at the right.
  Without a record: muted text, then two secondary buttons.
- **Dashboard card**: the donut of #45 with four statuses. The welcome banner is hidden as soon as a client or a
  prospect exists (`dashboard-90`).
- **Toast after a conversion**: the kit success toast, with « Ouvrir la fiche » in place of « Annuler ».

## Contrast (WCAG 2.2 AA)

Text needs 4.5, non-text needs 3. Computed from the values of the variables in the design file. All pairs pass.

| Use | Pair | Needs | Light | Dark |
| --- | --- | --- | --- | --- |
| « Ouvrir la fiche » in a section head, « Changer », underline of the selected tab | `marque/primaire` on `surface/fond` | 4.5 | 9.13 | 8.06 |
| « Ouvrir la fiche » in the notice | `marque/primaire` on `statut/attention-fond` | 4.5 | 8.54 | 6.64 |
| Notice of a refused conversion | `texte/principal` on `statut/info-fond` | 4.5 | 13.83 | 12.44 |
| Badge « Contacté », « Ancien client » | `liste/ardoise` on `liste/ardoise-fond` | 4.5 | 4.83 | 5.32 |
| Badge « Proposition envoyée », « Inactif » | `liste/ocre` on `liste/ocre-fond` | 4.5 | 4.99 | 6.27 |
| Badge « Converti », « Actif » | `liste/sauge` on `liste/sauge-fond` | 4.5 | 5.04 | 6.43 |
| Badge « Perdu » | `liste/taupe` on `liste/taupe-fond` | 4.5 | 4.91 | 5.43 |
| Badge of « Autres statuts », deactivated | `liste/prune` on `surface/barre-laterale` | 4.5 | 5.06 | 5.97 |
| Status dot « Nouveau », column header | `liste/indigo` on `surface/fond` | 3 | 8.25 | 5.73 |
| Status dot « Contacté », column header | `liste/ardoise` on `surface/fond` | 3 | 5.18 | 6.82 |
| Status dot « Rendez-vous fixé », column header | `liste/pin` on `surface/fond` | 3 | 5.06 | 10.03 |
| Status dot « Proposition envoyée », column header | `liste/ocre` on `surface/fond` | 3 | 5.15 | 8.45 |
| Status dot « Converti », column header | `liste/sauge` on `surface/fond` | 3 | 5.20 | 8.68 |
| Status dot « Perdu », column header | `liste/taupe` on `surface/fond` | 3 | 5.25 | 6.97 |
| Dashed border of a column under the pointer, against its tint | `marque/accent` on `marque/primaire-teinte` | 3 | 4.22 | 6.79 |
| Solid border of a converted column, against its stronger tint | `marque/accent` on `marque/primaire-teinte-appuye` | 3 | 3.67 | 5.89 |
| Empty slot, dashed | `surface/bordure-controle` on `surface/separateur` | 3 | 3.13 | 3.80 |
| Information icon of the notice | `statut/info` on `statut/info-fond` | 3 | 5.58 | 7.12 |

Only the pairs that the #58 table does not have. The others (text, fields, primary button, errors, archived banner, focus
ring) are in its [README](../../persons-and-companies-ui-lists-detail-pa/design/README.md#contrast-wcag-22-aa).
A disabled control and a waiting card are exempt (1.4.3). The cards of a forbidden column (60 %) are inactive during the
drag; its strip keeps full opacity.

## Files (PNG @2x)

`<name>-<frame number>-<frame name>-{light,dark}.png`, lossless. The number and the name are those of the frame in the
design file.

| Files | Page › section |
| --- | --- |
| `clients-01` to `12` | Clients › List |
| `record-20` to `31` | Clients › Client page |
| `record-40` to `45` | Clients › Billing |
| `record-50`, `51` | Clients › Links and placeholder |
| `clients-60` to `69` (`68a` to `68c`) | Clients › Create |
| `record-70` to `72` (`71a`, `71b`) | Clients › Archive and delete |
| `prospects-01`, `02`, `15` | Prospects › Table |
| `prospects-20` to `32` | Prospects › Kanban |
| `prospects-40` to `47` | Prospects › Drag |
| `prospects-50` to `58` (`55a`, `55b`) | Prospects › After the drop |
| `prospects-60` to `62` | Prospects › Cards without a mouse |
| `prospects-70` to `72` | Prospects › Create |
| `record-80`, `81` | People › Client record |
| `record-82`, `83` | Companies › Client record |
| `dashboard-90`, `91` | Dashboard › Prospects by status |
