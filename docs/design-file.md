# The design file

`Harvey.figcraft`, kept outside the repository, holds the brand guide, the shared components and the screens. This page says how it is organised and where new work goes. The **Read me** page of the file is a summary of it.

## Pages

A group is a divider: an empty page named `--- <Group>`.

| Group | Page | Holds |
| --- | --- | --- |
| | Read me | Index and rules |
| **Foundations** | Brand guide | Voice, colour, type, icons, tokens |
| | App icon | The icon and how it was chosen |
| | Components | Every shared master, by kind |
| | UI kit | Data table, quick-create modal, toasts, confirm dialog, form kit, combobox, status badge, empty state |
| **Main window** | App shell | Window, sidebar, toolbar, search, shortcuts |
| | Dashboard | Cards, widgets, page states, onboarding reminder |
| | Clients | Clients: list, create. The client and prospect page: tabs, billing profile, archive and delete |
| | Prospects | Prospects: table, kanban, drag and drop to convert, create |
| | Matters | Matters: table and filters, creation, matter page, reference, summary, parties, glyph |
| | People | Persons: list, page, contact points, affiliations, create, archive and delete |
| | Companies | Companies: the same, plus identifiers and head office |
| | Links | External links and the error toast |
| **Editor** | Editor · Writing | Compact and document editors, slash menu, toolbar, links, side menu, paste notice |
| | Editor · Mentions and dates | « @ » menu, date picker, chips |
| | Editor · Autosave | Save status and conflict notices |
| | Editor · Focus mode | Focus bar, notice, fallback |
| **Settings window** | Settings · Window | Sizes, sidebar, rows, maintenance |
| | Settings · General | Firm details, contacts (identity-fields switch) |
| | Settings · Choice lists | Rows, rename, reorder, add, delete |
| | Settings · Numbering | Format, preview, next number, leaving |
| | Settings · Backup | Export of all data |
| | Settings · Startup | Login item and menu bar |
| | Settings · About | Version, storage, disk encryption |
| **Onboarding** | Onboarding | First run, firm profile, new steps |
| **Drafts and archive** | Low-fi · Editor | Wireframes |
| | Low-fi · Mentions and dates | Wireframes |
| | Archive | Superseded frames |

## Rules

1. A page is a product area, never an issue. No issue number in a page name. Put it in the section or frame description if it is useful.
2. A new screen goes in the group of the window it belongs to. Main window pages follow the sidebar: Dashboard, Clients, Prospects, Matters, People, Companies, Time, Billing, Calendar, then Claude approvals. A new settings section is `Settings · <Section>`, in the order of FR-141 ([SPEC.md](SPEC.md)).
3. A frame goes on the page of the surface it shows. A modal or overlay goes with the flow that opens it.
4. Group frames in sections, stacked 200 apart. Light is the left column and dark the right one, with at least 100 between frames. Name them `NN · State · size · light` or `dark`.
5. Every shared master is on **Components**, in the section of its name prefix (table below). A new prefix is added to the table first.
6. Low-fi work goes on a `Low-fi · <Area>` page. A superseded frame moves to **Archive**: it does not stay next to the current one.
7. Page, section and layer names are in English. UI copy is in French.
8. Other people edit the file. Read it again just before saving, save at once, then run the check.

When you add a page, add it to the list above, to the Read me page, to `GROUPS` in `scripts/check-design-file.ts` and to `PAGES` in `scripts/check-design-file.test.ts` (CI runs that test).

## Exports

- PNG, light and dark, at ×2, in the `design/` folder of the feature. The file name repeats the number and the name of the frame.
- A « text 150 % » frame is drawn at ÷ 1.5 and exported at ×3, so the PNG shows the window at its real size.
- Captions on a « sheet » frame are notes, not UI copy.

## Components page

The start of a master's name decides its section. When you add a prefix, add it here and to `SECTIONS` in `scripts/check-design-file.ts`.

| Section | Name prefixes |
| --- | --- |
| Icons · Lucide | `Icon /` |
| App icon | `Icône Harvey /` |
| Controls and forms | `Control /`, `Button /`, `Checkbox`, `Radio`, `Icon button`, `Keycap`, `Form /`, `Link /` |
| Menus, tooltips, toasts and pickers | `Menu /`, `Tooltip`, `Toast /`, `Date picker /` |
| Tables, badges and illustrations | `Table row`, `Status badge`, `Illustration /` |
| Window and settings | `Window /`, `Settings /` |
| Choice lists | `Ref /` |
| Editor | `Editor /`, `Chip /` |
| Onboarding | `Onboarding /` |
| Records and combobox | `Record /`, `Combobox` |
| Clients and prospects | `Client /` |
| Matters | `Matter /` |

## Check

```sh
bun scripts/check-design-file.ts <path to Harvey.figcraft>
```

It checks page order and names, the place of masters, instance links, loose frames, overlaps and light/dark pairs. It only reads the file. It exits with 1 when a rule is broken, and warnings alone do not fail it. CI cannot run it, since the file is not in the repository.

## Old page names

The file was reorganised in December 2026. The design docs of earlier features keep the old names. Frames kept their names, except the French ones of Brand guide and App icon.

| Before | Now |
| --- | --- |
| `Icône d'application` | App icon (its masters are on Components) |
| `UI kit (#41)` | UI kit |
| `App shell (#40)` | App shell |
| `Editor (#50) · hi-fi` | Editor · Writing |
| `Mentions (#51) · hi-fi` | Editor · Mentions and dates |
| `Autosave (#52) · hi-fi` | Editor · Autosave |
| `Focus mode (#53) · hi-fi` | Editor · Focus mode |
| `Settings window` | Settings · Window |
| `Settings window` 08, 09b, 09c | Settings · About |
| `Settings · Général` | Settings · General |
| `Settings · Général` 10a–10c | Archive (redrawn as Onboarding 04a–04c) |
| `Settings · Listes de choix` | Settings · Choice lists |
| `Settings · Démarrage` | Settings · Startup |
| `Onboarding` 07a–07d | Dashboard, section Onboarding reminder |
| `Onboarding` 08a–08c | Settings · About, section Disk encryption |
| `Editor (#50) · low-fi` | Low-fi · Editor |
| `Mentions (#51) · low-fi` | Low-fi · Mentions and dates (its masters are on Components) |

Brand guide, Components, Dashboard, Links and Onboarding kept their names.

## Follow-ups

These masters are near duplicates, to merge one day:

- `Control / Select` and `Control / Select 36`
- `Control / Text field` and `Control / Input`
- `Tooltip` and `Tooltip / Multiline`
- `Radio / Card` and `Onboarding / Preset row`
- `Control / Segmented` and `Control / Segmented text`: the kit has one segment style, `corps` with 8 px on each side

Frames drawn before #73 still show `folder-open` for « Dossiers » in the sidebar: replace it with `Icon / matter`.
