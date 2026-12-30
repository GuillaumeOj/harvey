# Persons and companies: frames and tokens (#58)

How the screens of [`contacts-ux.md`](contacts-ux.md) look. Behaviour, keyboard, VoiceOver and every French string are
there; this file maps each element to its token or class, and its sizes win over the spec's. Each frame exists in light
and dark: dark uses the same classes, only the token values change.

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
- Keep the look of the kit parts: `DataTable`, `QuickCreateModal`, `ConfirmDialog`, toasts, form `Field`, `StatusBadge`,
  `EmptyState`, `ExternalLink`, `AutosaveNotice`. Their behaviour changes, and the parts to move to the kit, are in
  `contacts-ux.md` §13. New visuals are under « New parts ».
- No new colour token.
- Icon buttons: `ICON_BUTTON` (`lib/controlClasses.ts`) for 32 px, `cn(ICON_BUTTON, "size-7")` for the 28 px ones.

## Lists

| Element | Token or class |
| --- | --- |
| Page | `p-6`, `gap-4` between header, toolbar, chips and grid; the grid takes the remaining height |
| Header | `titre-page` left, primary button `plus` + « Nouvelle personne » / « Nouvelle société » right (32 px) |
| Search field | **26 rem** (416) so the long placeholders fit; 24.5 rem (392) at 960 px; full width on its own line at 150 %. Wider than the kit's 20 rem: §13 item 2 |
| Toolbar | search, « Filtrer » (companies only), switch, then the count at the far right; `gap-2` |
| Table | kit rows (`--kit-tableau-ligne`, `--kit-tableau-entete`), no checkbox column |
| Several names | first name truncates, `, +2` never does (`shrink-0`); tooltip with one name per line, `corps-fort` |
| Missing value | `—`, `text-muted-foreground` |
| Archived row | every text in `text-muted-foreground` + pill « Archivée » after the name |

Column widths: `contacts-ux.md` §1.2, drawn as specified.

## Detail page

| Element | Token or class |
| --- | --- |
| Column | one, 44 rem (704) at most, centred; `pt-6 pb-8`, 24 px side margin at least; `gap-6` between sections |
| Breadcrumb | `chevron-left` 14 + `corps text-muted-foreground`, `gap-1` |
| Header | `titre-page`, wraps; pill « Archivée »; « … » 32 px icon button, top right; subtitle `corps text-muted-foreground` |
| Archived banner | `bg-statut-attention-fond rounded-(--rayon-moyen)`, padding 8 / 8 / 8 / 16, `archive` 16 `statut/attention`, « Restaurer » in `ON_TINT_SECONDARY_BUTTON`; between the breadcrumb and the `h1` |
| Section title (`h2`) | as `SettingGroup` (`legende text-muted-foreground`); its action, if any, is a 32 px secondary button at the right end |
| Section card | as `SettingGroup` (`rounded-(--rayon-moyen) border border-border bg-card`, 8 px under the title), without its dividers; padding per section below |
| Identity-fields hint | top hairline `surface/separateur`, 12 / 16 muted text, then the link « Activer dans Réglages › Général » |
| Notes | the document editor in a card, padding 20 / 24, 12 rem high at least; save status and « Mode concentration » in the section head |
| Loading | the real section titles with bars `h-3 bg-surface-separateur`; the `h1` is a 260 × 28 bar |

Section order: `contacts-ux.md` §3 and §4.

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
- **`Record / Form banner`**: `bg-statut-erreur-fond rounded-(--rayon-petit) p-3 gap-2`, `circle-alert` 16, `corps`. It is
  the banner already inside `QuickCreateModal`, taken out for the inline forms.
- **Dialogs**: 30 rem create and affiliation modals, 26 rem confirmations, as in the kit. « Fermer » alone when the
  record is already archived.
- **Settings**: group « Contacts » after « Identifiants », a `SettingRow` with the kit `Switch`.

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

Under the threshold, in bold:

- Destructive item, highlighted: the existing `Menu / Item` of the kit, unchanged. To settle for the whole kit.
- Hovered field border: it passes against the card around it, the edge that shows the control.

A disabled control (50 % opacity) is exempt (1.4.3).

## Files (PNG @2x)

`<page>-<frame number>-<frame name>-{light,dark}.png`, lossless. The number and the name are those of the frame in the
design file.

| Files | Page › section |
| --- | --- |
| `people-01` to `12`, `companies-01` to `12` | People, Companies › List |
| `people-20` to `30` | People › Person page |
| `companies-20` to `29` | Companies › Company page |
| `people-35` | People › Fields (all states, same on both pages) |
| `people-40` to `45` | People › Contact points |
| `companies-35`, `36` | Companies › Identifiers and head office |
| `people-50` to `53`, `companies-50` to `54` | People, Companies › Create |
| `people-60` to `66`, `companies-61` to `66` | People, Companies › Affiliations |
| `people-70` to `74`, `companies-70` to `74` | People, Companies › Archive and delete |
| `kit-70` | UI kit › Combobox |
| `general-11a`, `11b` | Settings · General › Contacts (switch off, on) |
