# Persons and companies: frames and tokens (#58)

How the screens of [`contacts-ux.md`](contacts-ux.md) look. Behaviour, keyboard, VoiceOver and every French string are
there; this file maps each element to its token or class. Each frame exists in light and dark: dark uses the same
classes, only the token values change.

## Source file

The frames are in the shared **`Harvey.figcraft`** (Google Drive, never in the repo), on the pages **People** and
**Companies**, plus the section « Combobox » of **UI kit** and the section « Contacts » of **Settings · General**.
Masters are on **Components**, section « Records and combobox » (`Record / …`, `Combobox…`); `Toast / Success` is with
the other toasts and six Lucide icons are in « Icons · Lucide ». Rules: `docs/design-file.md`.

Sample data is fictitious. The window frames are 1200 × 800, except the detail pages, which are drawn at full height.
The « text 150 % » frames are drawn at ÷ 1.5 and exported ×3, so the PNG is a 1200 px window. Captions on the « sheet »
frames are notes, not UI copy.

## Rules for the code

- Type: only the brand utilities (`titre-page`, `titre-section`, `titre-carte`, `corps`, `corps-fort`, `libelle`,
  `etiquette`, `legende`, `note-titre`, `note-corps`). `text-sm`, `text-xs` and `font-medium` produce no CSS. The
  « Aide » style of the design file (12 / 16, regular) has no utility: use `text-[0.75rem]/[1rem]`, as `SettingRow`.
- Reuse the kit parts as they are: `DataTable`, `Dialog`, `ConfirmDialog`, toasts, form `Field`, `StatusBadge`,
  `EmptyState`, the external link component, `AutosaveNotice`. Only what is under « New parts » is new.
- No new colour and no new size token: everything below uses existing ones.

## Lists

| Element | Token or class |
| --- | --- |
| Page | `p-6`, `gap-4` between header, toolbar, chips and grid; the grid takes the remaining height |
| Header | `titre-page` left, primary button `plus` + « Nouvelle personne » / « Nouvelle société » right (32 px) |
| Search field | **26 rem** (416) so the long placeholders fit; 24.5 rem (392) at 960 px; full width on its own line at 150 % |
| Toolbar | search, « Filtrer » (companies only), switch, then the count at the far right; `gap-2` |
| Table | kit rows (`--kit-tableau-ligne`, `--kit-tableau-entete`), no checkbox column |
| Several names | first name truncates, `, +2` never does (`shrink-0`); tooltip with one name per line, `corps-fort` |
| Missing value | `—`, `text-muted-foreground` |
| Archived row | every text in `text-muted-foreground` + pill « Archivée » after the name |

Column widths (minimum, share of what is left), from the width of the table:

| Persons | | Companies | |
| --- | --- | --- | --- |
| Nom | 192, 2 fr | Nom | 192, 2 fr |
| Profession | 128, 1 fr | Forme juridique | 144 |
| Courriel | 192, 1.5 fr | SIREN | 136 |
| Téléphone | 152 | Ville | 128, 1 fr |
| Sociétés | 160, 1.5 fr | Personnes rattachées | 192, 1.5 fr |

## Detail page

| Element | Token or class |
| --- | --- |
| Column | one, 44 rem (704) at most, centred; `pt-6 pb-8`, 24 px side margin at least; `gap-6` between sections |
| Breadcrumb | `chevron-left` 14 + `corps text-muted-foreground`, `gap-1` |
| Header | `titre-page`, wraps; pill « Archivée »; « … » 32 px icon button, top right; subtitle `corps text-muted-foreground` |
| Archived banner | `bg-statut-attention-fond rounded-(--rayon-moyen)`, padding 8 / 8 / 8 / 16, `archive` 16 `statut/attention`, « Restaurer » secondary button; between the breadcrumb and the `h1` |
| Section title (`h2`) | `legende text-muted-foreground`; its action, if any, is a 32 px secondary button at the right end |
| Section card | `rounded-(--rayon-moyen) border border-border bg-card`, 8 px under the title |
| Identity-fields hint | top hairline `surface/separateur`, 12 / 16 muted text, then the link « Activer dans Réglages › Général » |
| Notes | the document editor in a card, padding 20 / 24, 12 rem high at least; save status and « Mode concentration » in the section head |
| Loading | the real section titles with bars `h-3 bg-surface-separateur`; the `h1` is a 260 × 28 bar |

Sections, in order. Person: Identité, Coordonnées, Sociétés, Rôles dans les dossiers, Notes. Company: Identité, Siège
social, Coordonnées, Personnes rattachées, Notes.

### Field that reads as a record (`Record / Field`)

Card padding 8 / 16. Row: label column **10.5 rem** (168) + 8, control, 8, then a **7.5 rem** (120) slot always reserved
for « Enregistrement… » / « Enregistré ». The control is 36 high with 8 px inner padding **in every state**, so nothing
moves; draw the borders with an inset `box-shadow` or `outline`.

| State | Look |
| --- | --- |
| Rest | no border, no fill, `corps`; label `corps text-muted-foreground` |
| Empty | « Non renseigné » in `text-muted-foreground`; a field with a format shows its example on focus |
| Hover | `bg-surface-survol` + 1 px `surface/bordure-controle`; a choice field shows its chevron |
| Focus | `bg-card` + 2 px `marque/accent` |
| Error | 1 px `statut/erreur`, message under it (`Form / Field message`) |
| Conflict | 1 px `statut/attention`, `Form / Conflict notice` under it |
| Held | rest look, « Pas encore enregistré… » under it |

Control widths: civility and legal form 16 rem (256), SIREN and date 10 rem (160), SIRET and VAT 14 rem (224), website
16 rem (256) with « Ouvrir le site » 8 px after it, others full width. Below 32 rem of column width, the label goes above
the control and the card padding becomes 8 / 8, so the text lines up with the other cards.

### Contact points (`Record / Contact point`)

Card padding 12 / 8. Kind title `corps-fort`, 8 px in. Row, 36 high at least, `gap-2`:

| Column | Width | Look |
| --- | --- | --- |
| Handle | 28, always reserved | `grip-vertical`, only when the group has two points or more |
| Kind icon | 16 | `mail`, `phone`, `map-pin`, `at-sign`, `text-muted-foreground` |
| Value | the rest | link for an e-mail or a phone, text for the others; wraps (`overflow-wrap: anywhere`) |
| Label | 112 | `corps text-muted-foreground` |
| Pill | 78 | `h-5 px-2 rounded-full bg-marque-accent-teinte etiquette text-foreground` |
| Actions | 60 | `pencil` and `ellipsis`, 28 px ghost buttons, always visible |

Picked row and drop line: same as the choice lists (#44). At 150 %, label and pill go on a second line under the value.
The inline form is an inset box: `bg-background border border-border rounded-(--rayon-moyen) p-4`, `gap-4`; label
combobox and country 18 rem (288), postcode 8.75 rem (140) next to the city.

### Affiliations (`Record / Affiliation`)

Two lines, 76 high: name link + pills « Contact principal » / « Archivée », then the role badge (`StatusBadge`,
`size="detail"`, in its list colour) + dates `corps text-muted-foreground tabular-nums`. Actions `pencil` and `unlink`,
28 px, centred on the row. Hairline `surface/separateur` between rows. « En cours » / « Passés » in `corps-fort`, only
when there are past links.

## New parts

- **`Combobox`**: same box as `Input` (36, `--rayon-petit`, `border-input`) + `chevron-down` 16. Popover as wide as the
  control, 4 px under it, `rounded-(--rayon-moyen) border border-border bg-popover p-1 shadow-(--ombre-flottant)`, 8 rows
  then scroll. Option 36 high, `px-2 gap-2 rounded-(--rayon-petit)`, name `corps`, detail muted. Highlight:
  `bg-accent text-accent-foreground` for both texts. Current value: `check` 16 `text-primary`.
- **`Record / Menu button`**: secondary button, `plus` + label + `chevron-down`, `gap-2`.
- **`Record / Form banner`**: `bg-statut-erreur-fond rounded-(--rayon-petit) p-3 gap-2`, `circle-alert` 16, `corps`.
- **Dialogs**: 30 rem create and affiliation modals, 26 rem confirmations, as in the kit. « Fermer » alone when the
  record is already archived.
- **Settings**: group « Contacts » after « Identifiants », a `SettingRow` with the 36 × 20 switch.

New icons (Lucide, stroke 1.5): `pencil`, `unlink`, `mail`, `phone`, `map-pin`, `at-sign`. Icon to label: 8 px (4 px for
the breadcrumb, the sort arrow and field messages).

## Contrast (WCAG 2.2 AA)

Text needs 4.5, non-text needs 3. Computed from the values of the variables in the design file.

| Use | Pair | Needs | Light | Dark |
| --- | --- | --- | --- | --- |
| Field value, table cell | `texte/principal` on `surface/surface` | 4.5 | 16.68 | 13.56 |
| `h1`, label of an inline form | `texte/principal` on `surface/fond` | 4.5 | 14.93 | 14.77 |
| Field value, hover | `texte/principal` on `surface/survol` | 4.5 | 11.89 | 12.57 |
| Table row, hover | `texte/principal` on `surface/separateur` | 4.5 | 13.42 | 12.09 |
| « Principal » pill | `texte/principal` on `marque/accent-teinte` | 4.5 | 13.72 | 11.24 |
| Archived banner | `texte/principal` on `statut/attention-fond` | 4.5 | 13.96 | 12.17 |
| Form banner | `texte/principal` on `statut/erreur-fond` | 4.5 | 13.52 | 12.37 |
| Field label, « Non renseigné », dates, row actions | `texte/secondaire` on `surface/surface` | 4.5 | 6.63 | 6.50 |
| Subtitle, breadcrumb, section titles | `texte/secondaire` on `surface/fond` | 4.5 | 5.94 | 7.08 |
| « Non renseigné », hover | `texte/secondaire` on `surface/survol` | 4.5 | 4.73 | 6.02 |
| Icon of a hovered ghost button | `texte/secondaire` on `surface/separateur` | 4.5 | 5.34 | 5.79 |
| Links, option check, picked row, drop line | `marque/primaire` on `surface/surface` | 4.5 | 10.20 | 7.39 |
| Highlighted option, both texts | `marque/primaire-teinte-texte` on `marque/primaire-teinte` | 4.5 | 9.37 | 9.35 |
| Primary button | `marque/sur-primaire` on `marque/primaire` | 4.5 | 10.20 | 8.12 |
| Field error, destructive item | `statut/erreur` on `surface/surface` | 4.5 | 6.24 | 7.35 |
| Error in an inline form | `statut/erreur` on `surface/fond` | 4.5 | 5.59 | 8.00 |
| Destructive item, highlighted | `statut/erreur` on `marque/primaire-teinte` | 4.5 | **4.47** | 6.48 |
| Role badge « Gérant » | `liste/bordeaux` on `liste/bordeaux-fond` | 4.5 | 5.69 | 4.84 |
| Role badge « Associé » | `liste/pin` on `liste/pin-fond` | 4.5 | 5.00 | 7.07 |
| Role badge « Salarié » | `liste/indigo` on `liste/indigo-fond` | 4.5 | 7.17 | 4.93 |
| Role badge, deactivated | `liste/indigo` on `surface/barre-laterale` | 4.5 | 7.41 | 5.72 |
| « désactivé » | `texte/secondaire` on `surface/barre-laterale` | 4.5 | 5.34 | 7.08 |
| Control border, archived pill | `surface/bordure-controle` on `surface/surface` | 3 | 3.88 | 4.25 |
| Control border in an inline form | `surface/bordure-controle` on `surface/fond` | 3 | 3.48 | 4.63 |
| Hovered field, border against its fill | `surface/bordure-controle` on `surface/survol` | 3 | **2.77** | 3.95 |
| Focus ring | `marque/accent` on `surface/surface` | 3 | 5.88 | 7.70 |
| Focus ring in an inline form | `marque/accent` on `surface/fond` | 3 | 5.26 | 8.39 |
| Conflict border | `statut/attention` on `surface/surface` | 3 | 5.57 | 8.21 |
| Archive icon of the banner | `statut/attention` on `statut/attention-fond` | 3 | 4.66 | 7.37 |
| Icon of the toast and of « Enregistré » | `statut/succes` on `surface/surface` | 3 | 5.56 | 7.90 |

- **One value is under the threshold in light**: the destructive menu item, highlighted, is at 4.47 for 4.5. It is the
  existing `Menu / Item` of the kit, reused unchanged. To settle for the whole kit, not here.
- The border of a hovered field is at 2.8 against its own fill in light. It passes against the card around it (3.9),
  which is the edge that shows the control.
- A disabled control (50 % opacity) is exempt (1.4.3).

## Files (PNG @2x)

Lossless compression. The order inside a page is the numbering of the frames.

| File (`-light.png`, `-dark.png`) | Page › section › frame |
| --- | --- |
| `people-01-list-default-1200` | People › List › 01 · List · default · 1200 |
| `people-02-list-several-companies-tooltip-on-hover-or-row-focus-1200` | People › List › 02 · List · several companies, tooltip on hover or row focus · 1200 |
| `people-03-list-quick-search-1200` | People › List › 03 · List · quick search · 1200 |
| `people-04-list-archived-shown-1200` | People › List › 04 · List · archived shown · 1200 |
| `people-05-list-empty-1200` | People › List › 05 · List · empty · 1200 |
| `people-06-list-only-archived-records-switch-off-1200` | People › List › 06 · List · only archived records, switch off · 1200 |
| `people-07-list-no-result-1200` | People › List › 07 · List · no result · 1200 |
| `people-08-list-loading-1200` | People › List › 08 · List · loading · 1200 |
| `people-09-list-error-1200` | People › List › 09 · List · error · 1200 |
| `people-10-list-3000-rows-scrolled-1200` | People › List › 10 · List · 3 000 rows, scrolled · 1200 |
| `people-11-list-narrow-window-960` | People › List › 11 · List · narrow window · 960 |
| `people-12-list-text-150-columns-dropped-1200` | People › List › 12 · List · text 150 %, columns dropped · 1200 (drawn ÷1.5, export ×3) |
| `people-20-person-filled-identity-fields-hidden-1200` | People › Person page › 20 · Person · filled, identity fields hidden · 1200 |
| `people-21-person-identity-fields-shown-1200` | People › Person page › 21 · Person · identity fields shown · 1200 |
| `people-22-person-new-record-only-a-name-1200` | People › Person page › 22 · Person · new record, only a name · 1200 |
| `people-23-person-archived-1200` | People › Person page › 23 · Person · archived · 1200 |
| `people-24-person-actions-menu-open-1200` | People › Person page › 24 · Person · actions menu open · 1200 |
| `people-25-person-loading-1200` | People › Person page › 25 · Person · loading · 1200 |
| `people-26-person-read-error-1200` | People › Person page › 26 · Person · read error · 1200 |
| `people-27-person-deleted-elsewhere-unsaved-notes-1200` | People › Person page › 27 · Person · deleted elsewhere, unsaved notes · 1200 |
| `people-28-person-narrow-window-960` | People › Person page › 28 · Person · narrow window · 960 |
| `people-29-person-text-150-1200` | People › Person page › 29 · Person · text 150 % · 1200 (drawn ÷1.5, export ×3) |
| `people-30-person-long-content-1200` | People › Person page › 30 · Person · long content · 1200 |
| `people-35-fields-all-states-sheet` | People › Fields › 35 · Fields · all states · sheet |
| `people-40-contact-points-rows-menus-reorder-sheet` | People › Contact points › 40 · Contact points · rows, menus, reorder · sheet |
| `people-41-contact-points-edit-in-place-1200` | People › Contact points › 41 · Contact points · edit in place · 1200 |
| `people-42-contact-points-one-form-per-kind-sheet` | People › Contact points › 42 · Contact points · one form per kind · sheet |
| `people-43-contact-points-form-states-sheet` | People › Contact points › 43 · Contact points · form states · sheet |
| `people-44-contact-point-removed-toast-with-undo-1200` | People › Contact points › 44 · Contact point removed, toast with undo · 1200 |
| `people-45-leaving-with-a-changed-form-1200` | People › Contact points › 45 · Leaving with a changed form · 1200 |
| `people-50-new-person-empty-1200` | People › Create › 50 · New person · empty · 1200 |
| `people-51-new-person-filled-1200` | People › Create › 51 · New person · filled · 1200 |
| `people-52-new-person-errors-1200` | People › Create › 52 · New person · errors · 1200 |
| `people-53-new-person-created-1200` | People › Create › 53 · New person · created · 1200 |
| `people-60-affiliations-section-sheet` | People › Affiliations › 60 · Affiliations · section · sheet |
| `people-61-affiliation-add-1200` | People › Affiliations › 61 · Affiliation · add · 1200 |
| `people-62-affiliation-company-combobox-open-1200` | People › Affiliations › 62 · Affiliation · company combobox open · 1200 |
| `people-63-affiliation-edit-primary-contact-replaced-1200` | People › Affiliations › 63 · Affiliation · edit, primary contact replaced · 1200 |
| `people-64-affiliation-edit-deactivated-role-1200` | People › Affiliations › 64 · Affiliation · edit, deactivated role · 1200 |
| `people-65a-affiliation-required-field-1200` | People › Affiliations › 65a · Affiliation · required field · 1200 |
| `people-65b-affiliation-date-error-1200` | People › Affiliations › 65b · Affiliation · date error · 1200 |
| `people-65c-affiliation-duplicate-1200` | People › Affiliations › 65c · Affiliation · duplicate · 1200 |
| `people-65d-affiliation-overlap-1200` | People › Affiliations › 65d · Affiliation · overlap · 1200 |
| `people-65e-affiliation-deleted-elsewhere-1200` | People › Affiliations › 65e · Affiliation · deleted elsewhere · 1200 |
| `people-66-affiliation-removal-confirmation-1200` | People › Affiliations › 66 · Affiliation · removal confirmation · 1200 |
| `people-70-archived-just-now-toast-with-undo-1200` | People › Archive and delete › 70 · Archived just now, toast with undo · 1200 |
| `people-71-delete-confirmation-1200` | People › Archive and delete › 71 · Delete confirmation · 1200 |
| `people-72-delete-refused-linked-data-1200` | People › Archive and delete › 72 · Delete refused, linked data · 1200 |
| `people-73-delete-refused-already-archived-1200` | People › Archive and delete › 73 · Delete refused, already archived · 1200 |
| `people-74-deleted-back-on-the-list-1200` | People › Archive and delete › 74 · Deleted, back on the list · 1200 |
| `companies-01-list-default-1200` | Companies › List › 01 · List · default · 1200 |
| `companies-02a-list-legal-form-filter-open-1200` | Companies › List › 02a · List · legal-form filter open · 1200 |
| `companies-02b-list-legal-form-filter-applied-1200` | Companies › List › 02b · List · legal-form filter applied · 1200 |
| `companies-03-list-quick-search-1200` | Companies › List › 03 · List · quick search · 1200 |
| `companies-04-list-archived-shown-1200` | Companies › List › 04 · List · archived shown · 1200 |
| `companies-05-list-empty-1200` | Companies › List › 05 · List · empty · 1200 |
| `companies-06-list-only-archived-records-switch-off-1200` | Companies › List › 06 · List · only archived records, switch off · 1200 |
| `companies-07-list-no-result-1200` | Companies › List › 07 · List · no result · 1200 |
| `companies-08-list-loading-1200` | Companies › List › 08 · List · loading · 1200 |
| `companies-09-list-error-1200` | Companies › List › 09 · List · error · 1200 |
| `companies-10-list-3000-rows-scrolled-1200` | Companies › List › 10 · List · 3 000 rows, scrolled · 1200 |
| `companies-11-list-narrow-window-960` | Companies › List › 11 · List · narrow window · 960 |
| `companies-12-list-text-150-columns-dropped-1200` | Companies › List › 12 · List · text 150 %, columns dropped · 1200 (drawn ÷1.5, export ×3) |
| `companies-20-company-filled-1200` | Companies › Company page › 20 · Company · filled · 1200 |
| `companies-22-company-new-record-only-a-name-1200` | Companies › Company page › 22 · Company · new record, only a name · 1200 |
| `companies-23-company-archived-1200` | Companies › Company page › 23 · Company · archived · 1200 |
| `companies-24-company-loading-1200` | Companies › Company page › 24 · Company · loading · 1200 |
| `companies-25-company-read-error-1200` | Companies › Company page › 25 · Company · read error · 1200 |
| `companies-26-company-deleted-elsewhere-1200` | Companies › Company page › 26 · Company · deleted elsewhere · 1200 |
| `companies-28-company-narrow-window-960` | Companies › Company page › 28 · Company · narrow window · 960 |
| `companies-29-company-text-150-1200` | Companies › Company page › 29 · Company · text 150 % · 1200 (drawn ÷1.5, export ×3) |
| `companies-35-identifiers-website-legal-form-sheet` | Companies › Identifiers and head office › 35 · Identifiers, website, legal form · sheet |
| `companies-36-head-office-sheet` | Companies › Identifiers and head office › 36 · Head office · sheet |
| `companies-50-new-company-empty-1200` | Companies › Create › 50 · New company · empty · 1200 |
| `companies-51-new-company-filled-1200` | Companies › Create › 51 · New company · filled · 1200 |
| `companies-52-new-company-errors-1200` | Companies › Create › 52 · New company · errors · 1200 |
| `companies-53-new-company-legal-form-combobox-open-1200` | Companies › Create › 53 · New company · legal-form combobox open · 1200 |
| `companies-54-new-company-created-1200` | Companies › Create › 54 · New company · created · 1200 |
| `companies-61-affiliation-add-1200` | Companies › Affiliations › 61 · Affiliation · add · 1200 |
| `companies-62-affiliation-person-combobox-open-1200` | Companies › Affiliations › 62 · Affiliation · person combobox open · 1200 |
| `companies-63-affiliation-edit-primary-contact-replaced-1200` | Companies › Affiliations › 63 · Affiliation · edit, primary contact replaced · 1200 |
| `companies-66-affiliation-removal-confirmation-1200` | Companies › Affiliations › 66 · Affiliation · removal confirmation · 1200 |
| `companies-70-archived-just-now-toast-with-undo-1200` | Companies › Archive and delete › 70 · Archived just now, toast with undo · 1200 |
| `companies-71-delete-confirmation-1200` | Companies › Archive and delete › 71 · Delete confirmation · 1200 |
| `companies-72-delete-refused-linked-data-1200` | Companies › Archive and delete › 72 · Delete refused, linked data · 1200 |
| `companies-73-delete-refused-already-archived-1200` | Companies › Archive and delete › 73 · Delete refused, already archived · 1200 |
| `companies-74-deleted-back-on-the-list-1200` | Companies › Archive and delete › 74 · Deleted, back on the list · 1200 |
| `kit-70-combobox-all-states-sheet` | UI kit › Combobox › 70 · Combobox · all states · sheet |
| `general-11a-contacts-identity-fields-off-760-wide-whole-section` | Settings · General › Contacts › 11a · Contacts · identity fields off · 760 wide, whole section |
| `general-11b-contacts-identity-fields-on-760-wide-whole-section` | Settings · General › Contacts › 11b · Contacts · identity fields on · 760 wide, whole section |
