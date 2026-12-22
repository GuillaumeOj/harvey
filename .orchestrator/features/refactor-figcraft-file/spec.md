# Refactor the organisation of Harvey.figcraft

## 1. Goal

`Harvey.figcraft` (shared Google Drive file) has grown one feature at a time. Reorder what exists into logical pages, and
write down where future screens go, so that anyone opening the file finds a screen by its place in the product.

This is a move, not a redesign: no frame, component, style or variable changes its look.

## 2. What is there today (2026-12-22, 17 pages, 87,618 layers)

| Problem | Where |
| --- | --- |
| Pages follow GitHub issues, in the order they were built | `Editor (#50) · hi-fi`, `Autosave (#52) · hi-fi`, `UI kit (#41)`… |
| One area is scattered | Settings pages are separated by the UI kit, Dashboard and Mentions pages. The editor has six pages, in two places. |
| Mixed languages | `Icône d'application`, `Settings · Général`, `Settings · Listes de choix`, `Settings · Démarrage` |
| Masters outside the **Components** page | 38 on `Mentions (#51) · low-fi`, 3 on `Icône d'application` |
| Components grouped by issue | `Settings window (#42)`, `UI kit (#41)`, `Forms · Général (#43)`: a select or an input can be in three sections |
| Long flat pages | Choice lists 86 frames, Onboarding 64, UI kit 52, General 38, with no sections |
| Frames on the wrong page | « À propos » (FileVault) and the dashboard reminder are on `Onboarding` |
| Superseded frames next to current ones | `Settings · Général` 10a–10c, redrawn as `Onboarding` 04a–04c by #46 |
| Overlaps | `Mentions (#51) · hi-fi`: four overlaps. `Mentions (#51) · low-fi`: the component section covers frame F |

## 3. Target pages

Groups are page dividers (FigCraft draws an empty page whose name starts with a hyphen as a divider). The areas follow the
app: main window, editor, settings window (section order of FR-141), onboarding.

| Group | Page | Comes from |
| --- | --- | --- |
| | **Read me** | new: index of the groups and the rules of section 5, one frame |
| **Foundations** | Brand guide | same |
| | App icon | `Icône d'application`, without its masters |
| | Components | same, plus the masters of Mentions and App icon |
| | UI kit | `UI kit (#41)` |
| **Main window** | App shell | `App shell (#40)` |
| | Dashboard | same, plus `Onboarding` 07a–07d (reminder banner) |
| | Links | same (added by #48 on 2026-12-22, after this spec was written) |
| **Editor** | Editor · Writing | `Editor (#50) · hi-fi` |
| | Editor · Mentions and dates | `Mentions (#51) · hi-fi` |
| | Editor · Autosave | `Autosave (#52) · hi-fi` |
| | Editor · Focus mode | `Focus mode (#53) · hi-fi` |
| **Settings window** | Settings · Window | `Settings window`, without « À propos » |
| | Settings · General | `Settings · Général`, without 10a–10c |
| | Settings · Choice lists | `Settings · Listes de choix` |
| | Settings · Startup | `Settings · Démarrage` |
| | Settings · About | `Settings window` 08, 09b, 09c and `Onboarding` 08a–08c |
| **Onboarding** | Onboarding | same, without 07 and 08 |
| **Drafts and archive** | Low-fi · Editor | `Editor (#50) · low-fi` |
| | Low-fi · Mentions and dates | `Mentions (#51) · low-fi`, without its masters |
| | Archive | `Settings · Général` 10a–10c |

- Renamed pages keep their id. New ids are needed only for Read me, Settings · About, Archive, the dividers and the sections.
- No empty pages for future screens. Section 5 says where each one goes when it is designed.
- #48 (links) added the page `Links` and the masters `Link / External` and `Toast / Error` while we worked, and may save again. Any other page
  we don't know is kept, untouched, and reported.

## 4. Inside the pages

**Screen pages.** Frames are grouped in sections, stacked vertically, 200 apart. In a section, light is the left column and
dark the right one, with at least 100 between frames, so nothing overlaps. Main sections of the long pages:

| Page | Sections |
| --- | --- |
| UI kit | Data table · Quick-create modal · Toasts · Confirm dialog · Form kit · Status badge · Empty state |
| App shell | Window · Sidebar and toolbar · Page not found · Search and shortcuts · Accessibility |
| Dashboard | Full set · Milestone M1 · Page states · Cards · Widgets · Onboarding reminder |
| Settings · Window | Sizes · Sidebar and rows · Maintenance · Loading · Larger text |
| Settings · General | Filled and empty · Errors and conflict · Saving · Long content · Loading and maintenance · Larger text |
| Settings · Choice lists | Lists and window sizes · Rows · Rename and colour · Errors · Reorder · Add · Delete · Loading and maintenance · Long content and larger text |
| Onboarding | Container and progress · Welcome · Firm profile · Done · New steps · Larger text |

The other pages have few frames: one section per state family, decided while doing it.

**Components page.** Sections go by kind, and a master's name prefix decides its section. Masters keep their names and ids,
so every instance stays linked.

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

**Names.** Pages, sections and the French top-level frames of Brand guide and App icon get English names. Other frames keep their names,
because the design READMEs refer to them. Text drawn inside frames is not touched.

## 5. Rules for future screens

These go in `docs/design-file.md` (source of truth), summarised on the Read me page:

1. A page is a product area, never an issue. No issue number in a page name. Put it in the section or frame description if it is useful.
2. A new screen goes in the group of the window it belongs to. Main window pages follow the sidebar: Dashboard, Clients, Prospects, Matters,
   People, Companies, Time, Billing, Calendar, then Claude approvals. A new settings section is `Settings · <Section>`, in FR-141 order.
3. A frame goes on the page of the surface it shows. A modal or overlay goes with the flow that opens it.
4. Group frames in sections. Light left, dark right. Name them `NN · State · size · light` / `dark`.
5. Every shared master is on **Components**, in the section of its prefix. A new prefix is added to the table first.
6. Low-fi work goes on a `Low-fi · <Area>` page. A superseded frame moves to **Archive**, it does not stay next to the current one.
7. Page, section and layer names are in English. UI copy is in French.
8. Re-read the file just before saving, save at once, then run the check.

`docs/design-file.md` also has a table from old to new page names. The design docs of past features are records and are not edited.
`brand/README.md` links to the new doc.

## 6. How it is done safely

- A script transforms `document.json` directly (the engine would re-layout instances on other pages). It finds things by id,
  works on a copy, and can be run again on a newer version of the file, because other teams edit it.
- **Proof that nothing changed**, before saving:
  - every existing layer is still there, and is identical except for the fields this move is allowed to touch: the parent and position of moved top-level
    layers and masters, the listed names, and the child lists of pages and sections;
  - every instance still points to its master; styles, variables and images are identical;
  - every top-level frame exports to the same PNG before and after.
- **Backup**: the current file is copied to `Harvey (before reorganisation).figcraft` next to it in Drive. The user deletes it when satisfied.
- **Saving**: the script stops if the Drive file changed since it was read. The user is asked first to close the file in FigCraft, since an open
  window could save the old version over the new one.
- `scripts/check-design-file.ts` checks the rules a program can check (`api-contract.md`). It is run by hand: the file is not in the repo, so CI cannot see it.

## 7. Out of scope

- Any visual change, new screen or new component.
- Merging near-duplicate masters: `Control / Select` and `Control / Select 36`, `Control / Text field` and `Control / Input`, `Tooltip` and
  `Tooltip / Multiline`. They are listed in `docs/design-file.md` as follow-ups.
- Renaming masters, styles or variables (several are in French, and they match `brand/tokens.json`).
- App code.

## 8. Tasks

| # | Task | Owner | Depends on |
| --- | --- | --- | --- |
| 1 | `scripts/check-design-file.ts` and its tests | back | |
| 2 | Reorganisation script, `docs/design-file.md`, link in `brand/README.md`; result produced on a copy, with the proof and page overviews | front | |
| 3 | Run the check on the copy, fix, then apply to Drive on the latest version and verify the saved file | front | 1, 2 |

The lead looks at the overviews of task 2 before task 3 starts. The reorganisation script is a one-off: it stays in this feature's folder, not in `scripts/`.

## 9. Acceptance

- The Drive file has the pages of section 3, in that order, and opens on Read me in FigCraft.
- The proof of section 6 passes on the saved file, and `check-design-file` reports no error.
- No master is outside Components, and no top-level layers overlap.
- Nothing drawn was deleted. The only layers removed are two empty section boxes of Components and their titles, once their masters and notes
  had moved: `Forms · Général (#43)` and `Links (#48)`.
