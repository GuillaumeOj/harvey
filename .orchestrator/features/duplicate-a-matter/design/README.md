# Duplicate a matter: frames and tokens (#75)

How the modal of [`duplicate-ux.md`](duplicate-ux.md) looks. Behaviour, keyboard, VoiceOver and every French string are
there. This file maps each element to its token or class. Each frame exists in light and dark: dark uses the same
classes, only the token values change.

## To validate first

The user validated the frames as drawn on 2027-01-02.

These five frames hold every new decision. The others are states of them.

| # | Frame | What to decide |
| --- | --- | --- |
| 1 | `duplicate-10` | The modal: order of the fields, the line on what is not copied, the selected title, « Copier les parties (3) » |
| 2 | `duplicate-20` | The reference block without a button: what each missing code says, and where its link leads |
| 3 | `duplicate-31` | The client is archived: empty field, one line that says why |
| 4 | `duplicate-11` | Another client: the line that says the parties stay the same |
| 5 | `duplicate-01` | The place of « Dupliquer le dossier » in the « … » menu, as text only |

`duplicate-40` shows the checkbox of #97 for its place only. It is not built now.

## Source file

Shared **`Harvey.figcraft`** (Google Drive, never in the repo): page **Matters**, section « Duplicate ». Rules and export
scales: `docs/design-file.md`. Sample data is fictitious.

Two masters are new, on **Components**, in « Controls and forms »:

| Master | Variants | In code |
| --- | --- | --- |
| `Form / Field note` | `Link=no`, `Link=yes` | the hint of the reference block of #73, as one shared component, passed in `notes` of `Field` |
| `Form / Checkbox field` | `Checked=on`, `Checked=off`; the detail and the note can be hidden | `CheckboxField` of the form kit (`duplicate-ux.md` §8) |

`Matter / Reference block` of #73 is not changed. Its instances here hide the button and replace the hints that offer to
type the reference.

## Rules for the code

Everything that is not below is as in the design README of #73: chosen client, fields, reference block, footer, page
header. No new colour token and no new icon.

### Modal

The 30rem `QuickCreateModal`, 16 px between fields.

| Element | Token or class |
| --- | --- |
| Line under the title | `corps text-muted-foreground`, first line of the body |
| Error banner | `FormBanner`, above that line, as the kit places it |
| Archived source | `FormBanner tone="info"`, between that line and « Intitulé » |
| Selected title | the system selection. The frames draw it in `marque/primaire-teinte-appuye` |
| « Domaine » | full width |
| No party | `corps text-muted-foreground`, no label |
| Submitting | the kit dims the whole body to 60 %; no field adds its own opacity |

### Field note (`Form / Field note`)

| Element | Token or class |
| --- | --- |
| Box, icon, text | those of the hint of the reference block (design README of #73) |
| Link | on its own line, 2 px under the text: the link of the notice in `NewClientModal`. The frames draw it in `corps-fort` |

Used for the archived client (after the help line), the deactivated area and the change of client. `SelectField` and
`RefValuePicker` do not take `notes` today: moving it from `FieldProps` to `FieldBase` gives it to every field.

### Checkbox field (`Form / Checkbox field`)

The look of an option with help of `RadioGroupField`, with a `Checkbox`. `Field layout="inline"` does not give it: it
centres the row and sets the label in `libelle`.

| Element | Token or class |
| --- | --- |
| Row | `flex items-start gap-2`; `Checkbox` 16 in `ICON_SLOT` |
| Label | `corps text-foreground`, not `libelle`; a click on it ticks the box |
| Detail | « Aide » size (`text-[0.75rem]/[1rem]`) `text-muted-foreground`, 2 px under the label |
| Note | `Form / Field note`, 4 px under the detail, aligned on the label |
| Submitting | `aria-disabled`; the modal dims it with the rest of the body |

## Icons

Lucide: `info` 14 (notes and hints) and 16 (banner), `circle-alert` 14 (refused) and 16 (error banner), `loader-circle`
16 (reference) and 14 (submit button), `check` 12 (checkbox), `circle-check` 16 (toast), `user` and `building-2` 16
(client).

## Contrast (WCAG 2.2 AA)

No pair is new. All are in the tables of #73, [#58](../../persons-and-companies-ui-lists-detail-pa/design/README.md) or
[#59](../../clients-and-prospects-ui-including-prosp/design/README.md), and pass. Those of the new parts, computed again
from the variables of the design file (text needs 4.5, non-text 3):

| Use | Pair | Needs | Light | Dark |
| --- | --- | --- | --- | --- |
| Note, detail, line under the title, and the icon of the note | `texte/secondaire` on `surface/surface` | 4.5 | 6.64 | 6.50 |
| Link of a note | `marque/primaire` on `surface/surface` | 4.5 | 10.20 | 7.40 |
| Refused hint and its icon | `statut/erreur` on `surface/surface` | 4.5 | 6.25 | 7.35 |
| Info banner, text | `texte/principal` on `statut/info-fond` | 4.5 | 13.83 | 12.44 |
| Info banner, icon | `statut/info` on `statut/info-fond` | 3 | 5.58 | 7.12 |
| Ticked box | `marque/primaire` on `surface/surface` | 3 | 10.20 | 7.40 |
| Its check mark | `marque/sur-primaire` on `marque/primaire` | 3 | 10.20 | 8.12 |
| Empty box, border | `surface/bordure-controle` on `surface/surface` | 3 | 3.89 | 4.26 |

Disabled controls and the form being submitted are exempt (1.4.3).

## Differences from `duplicate-ux.md`

1. §1, decision 1: « Dupliquer le dossier » has no icon. No item of a « … » menu has one. Agreed with `lead`.
2. §8.2: the cut-title line is the `help` of the field, without an icon. The kit then puts it on the row of the counter.
3. §9, `duplicate-60`: no focus ring on the `h1`. It takes the focus, but the app draws no outline on a heading focused by
   a navigation (`DetailFrame`).
4. §9: `duplicate-13` (submitting) is added, and `duplicate-20` shows every state of §3.

Not drawn, because nothing differs from #73: the errors under fields (`matters-26b`) and the client search (`matters-21`,
`matters-22`).

## Files (PNG @2x)

`duplicate-<number>-<frame name>-{light,dark}.png`, lossless. The number and the name are those of the frame.

| File | State |
| --- | --- |
| `duplicate-01` | Matter page, « … » menu open |
| `duplicate-10` | Filled, title selected |
| `duplicate-11` | Client changed |
| `duplicate-12` | Opening: reference being calculated, parties not counted yet |
| `duplicate-13` | Submitting |
| `duplicate-14` | Server error, banner; focus on « Dupliquer » |
| `duplicate-20` | Reference block, every state (sheet) |
| `duplicate-30` | Archived source |
| `duplicate-31` | Archived client |
| `duplicate-32` | Deactivated area, area needed for the reference, no party |
| `duplicate-40` | « Copier la convention d’honoraires », later work (#97) |
| `duplicate-50` | Title cut to 200 characters |
| `duplicate-51` | Text at 150 %, 960 × 800: the body scrolls |
| `duplicate-60` | Page of the new matter, toast |
| `duplicate-61` | Toast with another reference (sheet) |
