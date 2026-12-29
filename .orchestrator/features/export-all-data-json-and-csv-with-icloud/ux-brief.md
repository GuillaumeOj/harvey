# UX brief: Réglages › Sauvegarde, « Exporter toutes les données » (#67)

A lawyer wants a full copy of their data, to keep or to open elsewhere. The copy is readable by anyone who has the file,
and it holds client data covered by professional secrecy. The UI must make the export easy and that risk plain, without
drama. French with *vouvoiement*, sober and warm (§8.1), keyboard first (§9.3), accessible (NFR-07).

Read first: [`spec.md`](spec.md) (decisions 11–22), [`api-contract.md`](api-contract.md) (outcomes, errors), and the #42
design in `.orchestrator/features/settings-window-sections-skeleton-own-ca/design/` (`settings-ux.md`: window 760 × 540,
minimum 640 × 460, groups and rows, banner, error block). Controls come from the #41 kit
(`.orchestrator/features/shared-ui-components-data-table-quick-cr/design/`): radio group, `ConfirmDialog`, buttons.

## What to design

1. **The section today.** Sauvegarde is a placeholder, and #66 will later put backup status, folder, schedule and restore
   there. For now it holds the export block alone. Decide whether a line says that automatic backups are coming, and
   show where the block sits once #66 lands (probably last).
2. **The block at rest**: title « Exporter toutes les données », what it does, the format choice, the explanation that
   exports are not encrypted, « Exporter… ». Say in plain words what each format is for (JSON: one complete file, to
   reuse in another tool; CSV par table: a folder of tables, to open in a spreadsheet).
3. **Panel open**: the native macOS panel is a sheet over the window. Decide what the block shows behind it, and write
   the panel's own strings (title or message, button).
4. **Warning dialog**, two variants: iCloud Drive (`icloud`), and Desktop / Documents synced with iCloud
   (`synced_folder`). It says why this matters (unencrypted client data copied to Apple's servers and to the user's
   other devices). « Exporter quand même » is the explicit confirmation and « Annuler » has the initial focus. Decide
   whether to add « Choisir un autre emplacement » (it reopens the panel) and the button's tone.
5. **In progress**: starts when the first progress event arrives. Rows done and total are known, but short exports last
   under a second: avoid a flash. Decide bar or spinner. There is no cancel button. Controls are inert meanwhile.
6. **Done**: success message, « Afficher dans le Finder », how to start another export, how long the state stays.
   Tables and rows counts are available; decide whether they help the user. A reminder that the file is not encrypted
   may fit here.
7. **Errors**: one message per key of `api-contract.md › Errors`, each saying what to do next, including « Afficher dans le
   Finder » when the file has been moved or deleted.
8. **Cancelled panel or dialog**: back to rest, silently.
9. **Maintenance**: the #42 banner is on and the controls are disabled.
10. **Minimum window** (640 × 460) and larger text (150 %, 200 %).

For each state: focus (where it goes after the panel, the dialog, success, an error), keyboard, and what VoiceOver
announces (progress must not chatter).

## Copy

Final French copy for every string, with its i18n key (`settings.backup.export.*`, plus `conflict.export.*` and
`validation.export.*` for errors). Do not promise what is not built: no mention of import, and none of encrypted
backups as if they already existed.

## Deliverables

- `ux`: `design/export-ux.md` in English (UI strings in French), then hand off to `ui`.
- `ui`: hi-fi frames, light and dark, of every state above; PNG exports in `design/`; `design/README.md` with the file
  list, element → token or class, and a WCAG AA contrast table for both themes.

## Rules for `ui` (from the user's past reviews)

- Work in the shared `Harvey.figcraft` on Google Drive, on a new page `Settings · Backup`, in the **Settings window**
  group between Choice lists and Startup (FR-141 order). Never a repo `.figcraft`. Follow [`docs/design-file.md`](../../../docs/design-file.md):
  frames in sections, light on the left and dark on the right, named `NN · State · size · light` / `dark`.
- Register the page as that guide asks: its page table, the Read me page of the file, `GROUPS` in
  `scripts/check-design-file.ts` and `PAGES` in `scripts/check-design-file.test.ts`. Then run
  `bun scripts/check-design-file.ts <file>`: your page must add no error.
- Other teams edit the file: read it again right before saving and save at once. Touch no page other than yours, except
  Read me (the index line) and `Components` (a missing master).
- Page and layer names in English, UI copy in French.
- Reuse the masters of the `Components` page (icons, buttons, rows, dialog) as instances. Icons are Lucide.
- Use the `Harvey · Couleurs` / `Harvey · Dimensions` variables, never raw values.
- Text is set in Inter: check that the font is loaded before the first export.
- A paragraph is one wrapping text node. Icons keep a gap from their label. Rows have the same padding whatever the
  control.
- In the README, name the brand type utilities (`corps`, `corps-fort`, `legende`, `titre-*`), never `text-sm` and the like.
