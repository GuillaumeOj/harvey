# Numbering settings and onboarding step (#72)

Spec refs: FR-30 to FR-34, FR-141, FR-150, NFR-07, Appendix B. Companion files: [`api-contract.md`](api-contract.md) (what
changes in the commands and types) and [`ux-brief.md`](ux-brief.md).
The integration branch starts at `8275bb7e`, which has everything this depends on: #42, #46 and #69.

## Goal

The lawyer chooses how matters are numbered, usually to continue the numbering used on paper. They see the next
reference as they choose, in Réglages › Numérotation, and can pick a ready-made format during onboarding.

## What is there, and what is missing

The engine (#69) is complete: four `numbering_*` commands, granted to the settings window. Réglages › Numérotation is a
placeholder, and the `numbering` onboarding step is declared but not available. On the Rust side, three things are
missing: the onboarding step, an example for each preset, and a preview of « Prochain numéro » before it is applied.

## Design first

`ux` writes `design/numbering-ux.md` from `ux-brief.md`, then `ui` builds the frames in the shared **Harvey.figcraft** and
exports PNGs under `design/`. I check them, **you validate them**, and only then does the first front task start. The back
task does not wait for the design.

## Where this spec differs from the issue

| Issue | Decision | Why |
| --- | --- | --- |
| « Plus tard » button in the onboarding step | The container's **« Passer cette étape »** | Every step already has it in the same place. A second button with the same effect would be confusing. |
| `ui/src/features/settings/numbering/` | `ui/src/settings/numbering/` and `ui/src/settings/sections/Numbering.tsx` | This is where the other settings sections are. |
| Preview on every *valid* change | Preview on **every** change | The server reports all the errors of a pattern through the preview, so an invalid one must be sent too. |
| Not in the issue | « Prochain numéro » shows the **resulting reference** before it is confirmed | A counter never goes down. Someone who types `20260043` instead of `43` could not undo it. |

## Decisions

### Section « Numérotation »

1. Two groups of settings: **Dossiers** (format, reset, scope, preview, « Enregistrer », then « Prochain numéro ») and
   **Factures**, an empty state « Disponible avec la facturation » that #94 fills. The form components take the target as
   a prop, so that #94 reuses them. Nothing else is built for invoices.
2. **Four choices**: the three presets and « Personnalisé ». A preset sets pattern, reset and scope together. The stored
   scheme shows as a preset when all three match it, else as « Personnalisé ». Choosing « Personnalisé » starts from the
   values on screen. Nothing is stored before « Enregistrer ».
3. Each preset shows an example made by Rust for today's year, with the sequence values of FR-32 (`2027-0042`, `27/042`,
   `FAM-2027-001` this year). The UI has no second copy of the rendering rules.
4. **Pattern editor**: a token chip inserts at the caret, or replaces the selection, and the focus returns to the field
   with the caret after the token. The width stepper (1 to 8) rewrites `{SEQ:n}` in the text. It is disabled when the
   pattern does not hold exactly one.
5. `{CLIENT}` in the pattern shows « Nécessite un code client sur chaque client ». Its preview uses a sample code, and says so.

### Validation

6. **The server is the source of truth.** The errors on screen come from `numbering_preview`, all at once, each under its
   field (`pattern`, `reset`, `scope`), in French. zod checks only the shape: pattern length, whole number.
7. The UI reads the tokens of the pattern for the chips, the stepper and the **disabled options**: « Chaque année »
   without a year, « Chaque mois » without a month and a year, « Par domaine d'activité » without `{AREA}`. Each says what
   it needs. An option that becomes impossible while selected stays selected, with its error: the form never changes a
   choice by itself.
8. **Errors of the sample are not errors of the scheme.** A preview can fail because the chosen practice area has no code
   (`practice_area_id`). It is a warning next to the preview, with a way to Listes de choix. « Enregistrer » stays
   enabled, since the scheme itself is valid.
9. « Enregistrer » is enabled when something changed and the last preview **of the values on screen** has no error on
   `pattern`, `reset` or `scope`. The preview is called 200 ms after the last change, and a late answer to older values is
   dropped.

### Preview

10. « Prochaine référence », in mono, announced politely to VoiceOver once the typing stops. An area picker shows when the
    pattern has `{AREA}` or the scope is per area. It lists the active areas and starts on `practice_area_id` of the state.
11. The notice « Modifier le schéma ne renumérote pas les dossiers existants. » is always visible.

### « Prochain numéro »

12. It moves the counter of the **saved** scheme, so it is disabled while the form has unsaved changes, and says to save
    first. It is its own action, apart from « Enregistrer ». With a per-area scope it applies to the area shown in the
    picker, and names it.
13. While typing, the preview with `start_at` gives the resulting reference or the error: below the current number, below
    1, too large. « Appliquer » opens a confirmation with that reference, which says that the number cannot go back down.
14. The same value as now changes nothing, so « Appliquer » is disabled.

### Unsaved changes

15. No autosave in this section. Leaving with unsaved changes asks: **« Enregistrer »**, **« Abandonner »**, « Annuler ».
    When the form is invalid, « Enregistrer » is not offered. If the save fails, the user stays on the section and sees why.
16. This covers another section (click, arrows, `⌘⇧]`), a section asked for by the main window, and closing the settings
    window. The window close is held only while there are unsaved changes.
17. **Quitting Harvey does not ask**: the quit gives each window 2 s to answer, and the loss is a few fields that were
    never in force.
18. A change of the scheme from elsewhere (onboarding, a restore) refreshes a form without changes. One with changes keeps
    what was typed.

### Onboarding step

19. `numbering` becomes available, between the backup and the end. It shows the three presets with their example, and the
    one in force is selected: the default on a new install. « Continuer » applies the selected one, « Passer cette étape »
    changes nothing. There is no custom pattern here: one line says that it is in Réglages › Numérotation.
20. When the scheme in force is not a preset (set in Réglages before the step appeared), nothing is selected and the
    current format shows. « Continuer » then keeps it and completes the step.
21. Applying goes through `onboarding_complete_step`, in the same transaction as the step's state. The main window gets no
    `numbering_*` permission.
22. Choosing the preset already in force **completes** the step, although it writes no scheme.
23. **Reminder**: a skipped step stops asking for attention once the scheme was changed or a matter counter exists, which
    means that the numbering is in use.
24. Users who already finished onboarding get the step once, through the « Nouvelles étapes » prompt of #46.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | ux | UX spec `design/numbering-ux.md`: flows, states, French copy, i18n keys | none |
| 2 | ui | Frames: Réglages › Numérotation and the onboarding step, light and dark | 1 |
| 3 | back | Onboarding step `numbering`, preset ids and examples, `start_at` in the preview, close command, bindings, docs | none |
| 4 | front | Réglages › Numérotation: presets, pattern editor, preview, save, « Factures » (opus) | 2, 3 |
| 5 | front | « Prochain numéro » and the unsaved-changes guard, window close included | 4 |
| 6 | front | Onboarding step, and the e2e onboarding helpers | 5 |
| 7 | ui | Review of the built screens against the frames | 6 |

Task 4 waits for your validation of the design.

Ownership: `back` owns `crates/**`, `docs/**`, `Cargo.*` and the generated `ui/src/bindings.ts`; `front` owns the rest of
`ui/**` and `e2e/**`; `ux` and `ui` write only under this folder's `design/`. One exception: `ui` adds the page
`Settings · Numbering` to `docs/design-file.md` and `scripts/check-design-file{,.test}.ts`.

## Acceptance criteria

- The design is in Harvey.figcraft and validated before task 4 starts.
- Réglages › Numérotation: pick a preset or write a pattern, choose reset and scope, see the preview, save.
- Every validation error shows inline in French, several at once. « Enregistrer » is disabled while the scheme is invalid.
- « Prochain numéro » applies through `numbering_set_next`, after a confirmation, and refuses lower values.
- The onboarding step applies a preset or can be skipped, and is reachable later in Réglages.
- Everything works from the keyboard, chips and controls have VoiceOver names, in light and dark (NFR-07).
- Each command is in exactly one capability. No pattern, reference or code in a log or an error.

## Tests

- **Rust**: the step (order, payload, each preset, the preset in force, the scheme kept, skip, rollback with the step's
  state, reminder rule, new steps for a finished onboarding); preset examples; `start_at` (reference, each error, a taken
  number, nothing written); the capability test.
- **Vitest**, IPC mocked: preset selection, chip at the caret and over a selection, stepper, disabled options, debounced
  preview with a late answer, several errors, an area without a code, save, set-next with its confirmation, every way to
  leave with unsaved changes, onboarding apply and skip, axe on each screen.
- **E2E**: the existing onboarding helpers and specs go through the new step. New numbering specs are #76.
- Coverage: core and UI at least 90 %, `harvey-app` at least 70 %. CI green.
- **By hand on a Mac** (`docs/manual-checklist.md`): closing the settings window with unsaved changes (red button, `⌘W`).

## Out of scope

- Invoice series (#94), new E2E specs (#76), matters themselves (#70, #73), and generating client codes (SPEC §15, question 7).

## Risks

- **Holding the window close** relies on Tauri's close event in the webview, which only a real Mac can confirm. The page
  then closes the window with a Rust command, `settings_window_close`. The core permission `core:window:allow-destroy`
  was dropped: it would have let the settings page destroy the main window too.
- **#70 runs in parallel** and registers `matter.reference` with the numbering engine. I bring `main` in before the pull
  request and have the result tested again.

## Notes for `front`, decided during the work

- **Task 5**: for an area without a code, the preview gives no `next_value`. « Prochain numéro » is then disabled and its
  field is empty, with the reason of the UX spec. Only a refused `start_at` comes with `next_value`.
- **Task 5**: the page closes the window with `settings_window_close`, never with `destroy()`. `api-contract.md` says how to
  listen to the close event.
- **Task 6**: `ui/src/features/onboarding/query.ts` must refresh the onboarding state on `entity_changed` for
  `numbering_scheme`, `numbering_counter` and `matter`. Without it, the reminder is stale and « Continuer » could
  overwrite a scheme that was just saved in Réglages.
- **Task 4**: `keyMessage` needs a `params` argument, `RadioOptions` a `disabled` per option, and the format cards of
  Réglages a manual selection (arrows move the focus only). The shared `Field` stays as it is: one `InlineError` per message.
- **Task 4**: `⌘S` and `↩` pressed before the preview answers wait for it, then save if the format is valid
  (`design/numbering-ux.md` §4.2).
- **Tasks 4 and 5**: the state and the previews also refresh on `ref_value` and when the local day changes
  (`design/numbering-ux.md` §3). The hook is shared with the dashboard.
- **Design**: validated by the user on 2027-01-01. `design/README.md` maps each element to its class.

## Follow-up issue to open

Decided by the user: not in this feature.

> **Réglages: the sidebar leaves no room for the page at 200 % text**
>
> The sidebar of the settings window is `14rem` wide. At 200 % text it takes 448 px, so at the minimum width (640 px) the
> page keeps about 144 px. Every section is concerned. At 150 % the page keeps 256 px, which works.
>
> To decide: a narrower or collapsible sidebar at large text, or a minimum window width that follows the text size.
