# E2E: contacts paths 2 (M1 part) and 3 (#61)

Spec refs: §11 E2E paths 2 and 3, §14 M1, §12.3 (`e2e` job). ADR-005, `docs/testing-e2e.md`.
Companion: [`api-contract.md`](api-contract.md), the page objects and test ids that both specs use.
#28, #58, #59 and #68 are on `main`; this branch starts at `a2b1a0a3`, the merge of #68.

## Goal

Prove on the real WKWebView that a person, a company and their affiliation lead to a client, and that a prospect goes
through its statuses to a conversion that is final: by a kanban drop, once only, and never to « Perdu » without a reason.

## Based on `main`, with #68 in it

#68 (« E2E: backup/restore ») brings what this feature would otherwise write a second time: page objects for persons,
companies, modals and fields, the French labels read from `fr.json`, the selectors, the IPC helper, and the CI retry
with the artefacts of both attempts.

**Decision 1: the base is `main`.** The work started stacked on the branch of #68, at `b9b7a52d`. #68 was merged on
2027-01-01 and this branch was rebased onto `main` at `a2b1a0a3`: it holds only its own commits, and its pull request
waits for no other.

- One conflict, in `contacts.ts`: #68 had limited its links to the sidebar meanwhile. `goTo` of `sidebar.ts` does the
  same for every page and is what stays. `byRoleLabelledBy`, written on both sides, is kept once, as on `main`.
- `byRole` now takes the `aria-label` as the name when there is one, and the text only when there is none.
- Task 1 changed some helpers of #68 beyond additions (`fill`, `refusalOf`, `contacts.ts`, `byRoleShowing` in place of
  `byRoleContaining`). So the specs of #68 are part of every run here.

## Decisions

### Specs

2. **Two files** in `e2e/specs/contacts/`, each with its own app and database. Inside a file the tests follow each
   other and stop at the first failure, as in #68.
3. **`path-2-m1.e2e.ts`**, all through the UI:
   1. « Nouvelle personne », then « Nouvelle société » with a valid SIREN, which the company's page shows;
   2. on the company's page, « Ajouter un rattachement »: the person, role « Gérant », start date 01/03/2024;
   3. the company shows the person, « Gérant » and « Depuis le 01/03/2024 »; the person's page shows the company with
      the same role and date;
   4. « Faire de ce contact un client » on the company's page, with a VAT number: it is required for a professional;
   5. the company is in Clients with « Actif », and its own page shows the client record.
4. **`path-3.e2e.ts`**, with three prospects:
   1. *the one of the path*, made with « Nouveau prospect » and a new person: « Nouveau » in the table and on the board;
   2. → « Contacté » by a **drag**; → « Rendez-vous fixé » by **« Déplacer vers… »**; → « Proposition envoyée » from
      the **table**, by opening the record and changing « Statut ». The table has no status editor of its own;
   3. **dropped on « Converti »**: the toast « Prospect converti en client », no card left on the board, the record
      shows « Client », « Actif » and « Converti le » with the date of the run, and the list of clients has it;
   4. *one to lose*: dropped on « Perdu », the dialog opens. Confirming it empty shows the error and changes nothing;
      cancelling puts the card back; dropped again with a reason, it is in « Perdu » and its page shows the reason;
   5. *one converted twice*: see decision 5.
5. **The second conversion.** The UI offers none on purpose: the card and the button go away with the first one. The
   real case is a screen opened before the conversion happened elsewhere, and that is what the spec does, without a race:
   1. « Convertir en client » on a company with no SIREN or VAT number opens the billing dialog;
   2. meanwhile the numbers are saved and the prospect is converted through the app's own commands;
   3. « Enregistrer et convertir » in the dialog still open → the toast « Ce prospect est déjà client. ».

   The command is also called on the prospect converted by the drop and answers `client.already_converted`. No test
   hook is added to the app.
6. **Real drag and menu, both.** The driver sends its pointer events from JavaScript, at the real coordinates, to the
   element really under them, and the board listens to just these events. So three moves are drags and one is the menu.
   What this does not cover is the physical mouse: one line on the manual checklist. If the runs show drags to be
   flaky, I keep one real drop and move the others by menu, as the issue allows, and tell you.
7. **Dates**: what is typed is fixed (01/03/2024). « Converti le » uses the app's real clock: the spec accepts the local
   date read just before or just after the drop. So no fake clock in the test build.
8. **Set-up through the app's commands** for the second and third prospects, as `docs/testing-e2e.md` asks. What the
   path is about goes through the UI.
9. **No client data in the logs**: each file ends by checking that `app.log` holds none of the names it typed.
10. Waits are on what the screen shows: no `pause`. Each file takes under 2 minutes. One retry, in CI only (from #68).

### Page objects and test ids

11. They go in `e2e/helpers/pages/`, where #68 puts them, not in `e2e/pages/`: one place for all of them.
12. New: navigation by the sidebar, data table, quick-create modal, form fields (lists, search fields), affiliations,
    client record, kanban, toasts. Those of #68 are extended, not copied.
13. Three `data-testid` in `ui/`, where no role or name will do: the board's column, its card, and the toast. Nothing
    else changes in the app. Status labels are content, read from the screen in French.

## How the specs get run

**No agent can open the app window** (macOS refuses it to our sandbox). Agents typecheck, lint and build the app.
The specs run:

- **on your Mac, before the pull request**: I give you one command, then read the artefacts. Expect two or three rounds:
  lists, menus and drags have not been driven yet;
- **in the `e2e` job** of the pull request, which has the last word. That `e2e` is a required check is a GitHub
  setting: only you can see it or change it.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | front | Test ids, page objects, `docs/testing-e2e.md` (opus) | none |
| 2 | back | `path-2-m1.e2e.ts` | 1 |
| 3 | front | `path-3.e2e.ts` (opus) | 1 |
| 4 | front, back | Fixes after the runs on your Mac, as needed | 2, 3 |

Ownership: `front` owns `ui/**`, `e2e/helpers/**`, `e2e/support/**` and the docs. `back` owns
`e2e/specs/contacts/path-2-m1.e2e.ts` and, if a run shows a bug there, `crates/**`. A gap in a page object found by
`back` goes to `front` as a message.

## Acceptance criteria

- `path-2-m1` and `path-3` pass on your Mac and in the `e2e` job, each in under 2 minutes; the other specs still pass.
- The second conversion is refused on screen and by the command; « Perdu » is refused without a reason.
- The page objects are used by both specs and described in `docs/testing-e2e.md`.
- No fixed wait, no CSS class and no reliance on another file.

## Tests

The two specs are the tests. `bun run check` covers the `ui/` change with the existing tests of the board and the
toasts.

## Out of scope

Matters, parties and the long note of path 2 (#76, #78), onboarding and backup (#68), new behaviour in the app.

## Risks

- **A real bug may show up**: this is the first end-to-end run of these screens. A small one is fixed here; otherwise I
  ask you.
- **The window on the CI runner may be smaller** than 1200 × 800, and the board then scrolls sideways. The kanban page
  object brings both columns into view before a drag, and fails with a clear message if they do not fit.
