# Matters: frames and tokens (#73)

How the screens of [`matters-ux.md`](matters-ux.md) look. Behaviour, keyboard, VoiceOver and every French string are
there; this file maps each element to its token or class, and its sizes win over the spec's. Each frame exists in light
and dark: dark uses the same classes, only the token values change.

## To validate first

These ten frames hold every new decision. The others are states of them.

| # | Frame | What to decide |
| --- | --- | --- |
| 1 | `matters-01` | The list: six columns, « Tous · Ouverts · Clos » in the toolbar |
| 2 | `matters-03` | The filters, with the client search inside |
| 3 | `matters-24` | « Nouveau dossier », filled, with the reference preview |
| 4 | `matters-30` | The reference block, all its states on one sheet |
| 5 | `matters-41` | The matter page: reference, title, labelled values, timer and pin in place (`matters-40`: the same without them) |
| 6 | `matters-72` | The parties: what a line shows, what it folds |
| 7 | `matters-84` | The party dialog at its longest: new company, duplicate warning |
| 8 | `clients-80` | Client › Dossiers |
| 9 | `clients-87` | The client archive dialog with its checkbox |
| 10 | `matters-95` | The « matter » glyph beside `folder-open` |

## Source file

The frames are in the shared **`Harvey.figcraft`** (Google Drive, never in the repo): page **Matters**, the sections
« Matters tab » and « Archive with matters » of **Clients**, and « Roles in matters » of **People** and **Companies**.
Masters are on **Components**: `Matter / …` in « Matters », `Control / Segmented text` in « Controls and forms »,
`Record / Confirm dialog with checkbox` in « Records and combobox », and `Icon / matter`, `Icon / pen-line`, `Icon / pin`
in « Icons · Lucide ». Rules: `docs/design-file.md`.

Sample data is fictitious. The window frames are 1200 × 800, except the sizes given in a frame name and the long pages,
drawn at full height (`matters-62a`, `72`, `people-84`, `companies-84`). In a tall dialog frame, at 800 high, the dialog
body scrolls between its header and its footer, as in the kit. « Text 150 % » and « sheet » frames: `docs/design-file.md`,
« Exports ».

Frames drawn before #73 on the other pages still show `folder-open` in the sidebar. The matter glyph replaces it
everywhere in the code.

## Rules for the code

- Type, lists, record header, sections, dialogs and banners: the READMEs of
  [#58](../../persons-and-companies-ui-lists-detail-pa/design/README.md) and
  [#59](../../clients-and-prospects-ui-including-prosp/design/README.md). Only what is new is below.
- Use the existing constants and parts: `SegmentedControl`, `TabList`, `StatusBadge`, `StatusDot`, `SettingGroup`,
  `ARCHIVED_PILL`, `ROW_ICON_BUTTON`, `ICON_BUTTON`, `TEXT_BUTTON`, `ICON`, `ICON_14`, `ICON_SLOT`.
- No new colour token.
- Icon to label: 8 px; 6 px in a reference hint; 4 px for the chevron of a picker, the « Notes » disclosure and field
  messages.

## Icons

| Icon | Use |
| --- | --- |
| `matter` (`brand/glyphs/matter.svg`) | a matter: sidebar, « + » menu, mention chip. 24 grid, stroke 2, drawn at 16 |
| `user`, `building-2`, `pen-line` 16 | kind of a party: person, company, free name |
| `pencil`, `unlink` 16 | edit, remove a party, in `ROW_ICON_BUTTON` (28 px) |
| `info` 14, `circle-alert` 14 | reference hint; the same hint after a refused « Créer » |
| `loader-circle` 16 | reference being computed; 14 in the submit button, as the kit |
| `chevron-down` 14 | picker of Statut and Domaine in the header |
| `play`, `pin` 16 | stand-ins for the slots of #74 and #85 |

## List

| Element | Token or class |
| --- | --- |
| Segmented control (`Control / Segmented text`) | the kit `SegmentedControl` without icons: 32 high, padding 3, `gap-0.5`; segment `px-2.5 corps-fort text-muted-foreground`; selected `bg-accent text-accent-foreground` |
| Search field | **19.25rem** (308 px), `@max-[40rem]:w-full`: the placeholder fits, and the toolbar stays on one line at 1200 and 960 px |
| Reference | `mono` |
| Title | `corps-fort`, truncated before the pill « Archivé », which is never cut |
| Client, practice area | `corps`, truncated; no area: « — » in `text-muted-foreground` |
| Status | `StatusBadge` `size="table"` |
| Opening date | `corps tabular-nums` |
| Archived row | every text in `text-muted-foreground`, `ARCHIVED_PILL`; the badge keeps its colour |

Column widths. They replace those of `matters-ux.md` §1.1: « Médiation / négociation », a default status, needs 11.25rem.

| Column | Width | Drops below (table width) |
| --- | --- | --- |
| Référence | `9rem` | never |
| Intitulé | `minmax(12rem, 2.5fr)` | never |
| Client | `minmax(9rem, 1.5fr)` | 30rem |
| Statut | `11.25rem` | 41.25rem |
| Domaine | `minmax(9rem, 1fr)` | 50.25rem |
| Ouvert le | `6.5rem` | 56.75rem |

The six columns need 56.75rem (908 px); the table has 910 px in a 1200 px window.

## « Nouveau dossier »

The 30rem `QuickCreateModal`. « Domaine » and « Statut » side by side, `gap-3`. Chosen client: the row of #59.

### Reference block (`Matter / Reference block`)

| Element | Token or class |
| --- | --- |
| Value line | 36 high, `bg-background border border-border rounded-(--rayon-petit) pl-3 pr-2`: it does not look like a field |
| Value | `mono`; none: « — » in `text-muted-foreground`; being recomputed: 60 % opacity, `loader-circle` 16 after it |
| « Modifier », « Saisir la référence » | `TEXT_BUTTON`, at the right end of the line |
| Hint | `corps text-muted-foreground`, `ICON_14` in `ICON_SLOT`, `gap-1.5`; 4 px under the line |
| Link of a hint | `corps-fort text-primary underline`, on its own line |
| After a refused « Créer » | the same place and text, in `text-destructive` with `circle-alert` |
| Manual | a normal field in `mono`; under it the hint, then « Revenir à la référence automatique » (`TEXT_BUTTON -ml-1`, so its text lines up with the field) |

## Matter page

| Element | Token or class |
| --- | --- |
| Column | `max-w-[47rem]`, centred |
| Reference line | 32 high: `mono text-muted-foreground`, [`ARCHIVED_PILL`], then at the right the slots and « … » (`ICON_BUTTON`), `gap-2` |
| Title | `titre-page`; edited: the field box 8 px outside the text, so the text does not move; counter in « Aide » size, right |
| Values row | `flex flex-wrap gap-x-6 gap-y-3`, 8 px under the title |
| Label | `legende text-muted-foreground`, 4 px above the value |
| Value | 32 high, `corps`; status: `StatusBadge` `size="detail"` + chevron |
| Practice area, hover and focus | the box of a record field, 8 px outside the text |
| Client | `ICON` + link in `text-primary underline`, then the pill: no hover fill, no chevron |
| Tabs | `TabList`, as on the client page |
| Résumé | status line 28 high (save status, focus-mode button), then the card: `min-h-[20rem]`, no maximum |
| Notices | as in #52; they stay at the top of the window while the page scrolls (`matters-62b`) |

At 150 %, the filled slots go to their own line under the reference; « … » stays at its right (`matters-52c`).

## Parties

`SettingGroup` with the secondary button « Ajouter une partie » in its head. One line (`Matter / Party line`): padding 12
top and bottom, hairline `border-border` between lines.

| Element | Token or class |
| --- | --- |
| Kind icon | `ICON text-muted-foreground`, centred on line 1 |
| Name | link `text-primary underline`, or plain `corps` for a free name; it wraps |
| Role | `StatusBadge` `size="detail"`; deactivated: `inactive` |
| Archived contact | pill « Archivée », between the name and the role |
| Court line, other references | `corps text-muted-foreground`; the references on one line, truncated; an empty line leaves no room |
| « Notes » | `chevron-right` 14 (`chevron-down` when open) + `corps-fort text-muted-foreground` |
| Actions | always visible, `gap-1` |

Party dialog: the 30rem modal. « N° RG » is in `mono`. When the search finds nothing, the button « Nouvelle société » (or
« Nouvelle personne ») stays visible under the list (`matters-81b`), as « Nouveau client » does (`matters-22`).

## Other pages

- **Client › Dossiers**: two `SettingGroup` cards. Row (`Matter / Link row`) 44 high: reference `mono` muted 8rem, title
  `corps-fort`, `StatusBadge` `size="table"`, date `corps text-muted-foreground tabular-nums` 5rem, `gap-3`. Below 36rem,
  badge and date go on a second line.
- **Archived client**: « Nouveau dossier » at 50 %, tooltip **under** the button. Above it, it would hide « Restaurer ».
- **« Rôles dans les dossiers »**: the same row with the role in place of status and date; the title wraps to 2 lines,
  then truncates.
- **Client archive dialog**: the kit `ConfirmDialog`. Checkbox 16, label `corps`, help in « Aide » size under it; an error
  is the form banner, above the buttons.

## Contrast (WCAG 2.2 AA)

Text needs 4.5, non-text needs 3. Computed from the values of the variables in the design file. All pairs pass.

| Use | Pair | Needs | Light | Dark |
| --- | --- | --- | --- | --- |
| Table cell, title, field value | `texte/principal` on `surface/surface` | 4.5 | 16.68 | 13.56 |
| Archived row, hints, party lines 2 and 3 | `texte/secondaire` on `surface/surface` | 4.5 | 6.64 | 6.50 |
| Page title, header values | `texte/principal` on `surface/fond` | 4.5 | 14.93 | 14.77 |
| Labels of the header row, mono reference, tab at rest, count | `texte/secondaire` on `surface/fond` | 4.5 | 5.94 | 7.08 |
| Reference value line (value) | `texte/principal` on `surface/fond` | 4.5 | 14.93 | 14.77 |
| Cell of a hovered row | `texte/principal` on `surface/separateur` | 4.5 | 13.42 | 12.10 |
| Selected segment, nav link, highlighted option | `marque/primaire-teinte-texte` on `marque/primaire-teinte` | 4.5 | 9.38 | 9.36 |
| « Modifier », « Saisir la référence » in the value line, client link | `marque/primaire` on `surface/fond` | 4.5 | 9.13 | 8.06 |
| « Ouvrir sa fiche », « Revenir à la référence automatique », party name | `marque/primaire` on `surface/surface` | 4.5 | 10.20 | 7.40 |
| Primary button | `marque/sur-primaire` on `marque/primaire` | 4.5 | 10.20 | 8.12 |
| Hint after a refused « Créer », field error | `statut/erreur` on `surface/surface` | 4.5 | 6.25 | 7.35 |
| Title error under the header field | `statut/erreur` on `surface/fond` | 4.5 | 5.59 | 8.01 |
| Archived banner, notice of another change | `texte/principal` on `statut/attention-fond` | 4.5 | 13.96 | 12.18 |
| Notice of an appended text | `texte/principal` on `statut/info-fond` | 4.5 | 13.83 | 12.44 |
| Form banner, deleted notice | `texte/principal` on `statut/erreur-fond` | 4.5 | 13.53 | 12.38 |
| Selected text in « Modifier la référence » | `texte/principal` on `marque/primaire-teinte-appuye` | 4.5 | 10.39 | 10.37 |
| Tooltip | `surface/fond` on `texte/principal` | 4.5 | 14.93 | 14.77 |
| Badge colour « bordeaux » | `liste/bordeaux` on `liste/bordeaux-fond` | 4.5 | 5.69 | 4.85 |
| Badge colour « rouille » | `liste/rouille` on `liste/rouille-fond` | 4.5 | 4.94 | 5.13 |
| Badge colour « ocre » | `liste/ocre` on `liste/ocre-fond` | 4.5 | 4.99 | 6.27 |
| Badge colour « olive » | `liste/olive` on `liste/olive-fond` | 4.5 | 4.99 | 7.04 |
| Badge colour « sauge » | `liste/sauge` on `liste/sauge-fond` | 4.5 | 5.04 | 6.43 |
| Badge colour « pin » | `liste/pin` on `liste/pin-fond` | 4.5 | 5.01 | 7.07 |
| Badge colour « ardoise » | `liste/ardoise` on `liste/ardoise-fond` | 4.5 | 4.83 | 5.32 |
| Badge colour « indigo » | `liste/indigo` on `liste/indigo-fond` | 4.5 | 7.18 | 4.94 |
| Badge colour « prune » | `liste/prune` on `liste/prune-fond` | 4.5 | 5.03 | 4.90 |
| Badge colour « taupe » | `liste/taupe` on `liste/taupe-fond` | 4.5 | 4.91 | 5.43 |
| Dot of the status and role pickers « bordeaux » | `liste/bordeaux` on `surface/surface` | 3 | 7.21 | 5.31 |
| Dot of the status and role pickers « rouille » | `liste/rouille` on `surface/surface` | 3 | 6.00 | 5.93 |
| Dot of the status and role pickers « ocre » | `liste/ocre` on `surface/surface` | 3 | 5.75 | 7.76 |
| Dot of the status and role pickers « olive » | `liste/olive` on `surface/surface` | 3 | 5.61 | 9.07 |
| Dot of the status and role pickers « sauge » | `liste/sauge` on `surface/surface` | 3 | 5.81 | 7.97 |
| Dot of the status and role pickers « pin » | `liste/pin` on `surface/surface` | 3 | 5.65 | 9.21 |
| Dot of the status and role pickers « ardoise » | `liste/ardoise` on `surface/surface` | 3 | 5.79 | 6.26 |
| Dot of the status and role pickers « indigo » | `liste/indigo` on `surface/surface` | 3 | 9.22 | 5.26 |
| Dot of the status and role pickers « prune » | `liste/prune` on `surface/surface` | 3 | 6.29 | 5.48 |
| Dot of the status and role pickers « taupe » | `liste/taupe` on `surface/surface` | 3 | 5.86 | 6.40 |
| Badge, deactivated role (prune) | `liste/prune` on `surface/barre-laterale` | 4.5 | 5.06 | 5.97 |
| Matter glyph, kind icons | `texte/secondaire` on `surface/surface` | 3 | 6.64 | 6.50 |
| Matter glyph in the sidebar, at rest | `texte/secondaire` on `surface/barre-laterale` | 3 | 5.34 | 7.08 |
| Border of the segmented control and fields | `surface/bordure-controle` on `surface/surface` | 3 | 3.89 | 4.26 |
| Focus ring | `marque/accent` on `surface/surface` | 3 | 5.89 | 7.71 |
| Focus ring on the page | `marque/accent` on `surface/fond` | 3 | 5.27 | 8.39 |
| Underline of the selected tab | `marque/primaire` on `surface/fond` | 3 | 9.13 | 8.06 |
| Information icon of the notice | `statut/info` on `statut/info-fond` | 3 | 5.58 | 7.12 |
| Warning icon of the banner | `statut/attention` on `statut/attention-fond` | 3 | 4.66 | 7.38 |

Disabled controls and the form being submitted are exempt (1.4.3).

## Differences from `matters-ux.md`

1. §1.1: column widths and thresholds, above.
2. §1.2: the search field is 19.25rem, not the 26rem of the kit, which pushes the count to a second line.
3. §1.3: in a 960 px window, the toolbar fits on one line; with a filter count it goes to two. At 150 % it has three.
4. §4.3: at 150 %, « … » stays on the reference line; only the slots wrap.
5. §6: « editor toolbar and notices stay » while scrolling. In the editor of #50 the toolbar floats on the selection, and
   the save status scrolls with the page. Only the notices stay, and the frame shows that.
6. §6: a refused summary has no notice in #52, only the status « Non enregistré » (`matters-63d`). Showing the reason is a
   change of the editor; its texts say « Ces notes… », which does not fit a summary.
7. §8.2: no « Créez d’abord la fiche depuis le menu « + » » under a search without a result: the button is there.
8. §10: the reference is 8rem wide, plus the 12 px gap, not 9rem. The tooltip of the disabled « Nouveau dossier » is under the button.
9. Frames that §17 does not list: `matters-13` (list at 150 %), `53` (« … » menu), `63d`, `73b` (parties loading), `74`
   (parties at 150 %).

## Files (PNG @2x)

`<name>-<frame number>-<frame name>-{light,dark}.png`, lossless. The number and the name are those of the frame in the
design file.

| Files | Page › section |
| --- | --- |
| `matters-01` to `13` | Matters › List |
| `matters-20` to `27` (`26a`, `26b`), `30` | Matters › Create |
| `matters-40` to `53` (`51a`, `51b`, `52a` to `52c`) | Matters › Header |
| `matters-55a` to `55c` | Matters › Tabs |
| `matters-60` to `64` (`62a`, `62b`, `63a` to `63d`) | Matters › Summary |
| `matters-70` to `74` (`73a`, `73b`) | Matters › Parties |
| `matters-80` to `88` (`81a`, `81b`, `87a`, `87b`, `88a`, `88b`) | Matters › Party dialog |
| `matters-90a` to `90c` | Matters › Reference dialog |
| `matters-95` | Matters › Glyph |
| `clients-80` to `85` (`84a`, `84b`) | Clients › Matters tab |
| `clients-86` to `89` | Clients › Archive with matters |
| `people-84`, `85` | People › Roles in matters |
| `companies-84`, `85` | Companies › Roles in matters |
