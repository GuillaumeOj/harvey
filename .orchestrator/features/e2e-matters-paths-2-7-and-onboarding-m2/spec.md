# E2E: matters paths 2, 7 and onboarding, M2 part (#76)

Spec refs: §11 E2E paths 1, 2 and 7, §14 M2, §12.3 (`e2e` job). ADR-005, `docs/testing-e2e.md`.
Companion: [`api-contract.md`](api-contract.md), the page objects that the specs share.
#28, #61, #68, #72 and #73 are on `main`; this branch starts at `eb79bf61`, the tip of `main`.

## Goal

Prove on the real WKWebView that:

- the numbering chosen in the onboarding is the one in force, and that skipping the step keeps the default;
- a client gets a matter with the right reference, its parties, and a 50-page summary that survives a reload;
- the lists and the numbering edited in Réglages are what the next matter uses, and the earlier matters do not change.

## Decisions

### Files

1. **Four files, for the three specs of the issue.** They keep the names of the issue, at the root of `e2e/specs/`,
   because #78 extends `matters.path2.e2e.ts` by that name. The fourth is `onboarding.numbering-skip.e2e.ts`: an app
   has one first run, so « preset chosen » and « step skipped » need two apps, as in #68.
2. Each file has its own app and database. Inside a file the tests follow each other and stop at the first failure.

### `onboarding.numbering.e2e.ts` (path 1)

3. Skip the steps before « Numérotation des dossiers ». « Année et numéro » is selected there. Choose « Format court »
   (`{YY}/{SEQ:3}`), continue, start the app. In Réglages › Numérotation, « Format court » is selected and the next
   reference is `<yy>/001`. Path 7 covers the other preset, so each one is driven once.
4. `onboarding.numbering-skip.e2e.ts`: skip the step. In Réglages › Numérotation, « Année et numéro » is selected and
   the next reference is `<yyyy>-0001`.

### `matters.path2.e2e.ts` (path 2)

5. **The M1 part through the UI**, with the page objects of #61: person, company with its SIREN, affiliation, client.
   Its details (errors, both sides of the affiliation) stay in `path-2-m1.e2e.ts`.
6. « Nouveau dossier » from Dossiers, with the client found by search. The preview and the page both show
   `<yyyy>-0001`.
7. **Parties.** A second company, as « Partie adverse », with a juridiction and a n° RG; then a free name, as « Avocat
   adverse ». The opposing company is not the client's, and it is made through the app's commands: only its role in the
   matter is tested here.
8. **Résumé: the text of the 50-page fixture**, pasted as HTML (about 1 600 headings and paragraphs). The spec sends the
   editor a paste event that carries the text, so the app's own paste filter runs. The driver cannot press ⌘V or write
   the system clipboard: one line goes to the manual checklist for that.
9. **Saved, then reloaded.** The spec waits until `matter_get` returns the last paragraph, because « Enregistré » fades
   after 3 s and a slow runner could miss it. Then the page is reloaded, and the whole text, compared word for word, the
   reference and both parties are still there.
10. « Reload » is a reload of the window's page: it reads everything again from the database. Restarting the process is
    not possible from a spec.

### `matters.path7.e2e.ts` (path 7)

11. Before: a client and one matter, `<yyyy>-0001`, through the app's commands.
12. **Réglages › Listes de choix** (the « Listes de référence » of the issue):
    1. « Statuts de dossier »: rename « Ouvert », add a status;
    2. « Clos »: its delete button is disabled, gives its reason, and a click opens nothing. The command `ref_delete`
       is refused too, with `ref.semantic_not_deletable`. « Clos » is still listed;
    3. « Domaines d'activité »: add one with the code `NUM`.
13. **Réglages › Numérotation**: choose « Domaine et année » (`{AREA}-{YYYY}-{SEQ:3}`, one sequence per area) and save.
    With the new area as example, set « Prochain numéro » to 42 and confirm. The next reference is `NUM-<yyyy>-042`;
    for « Droit de la famille » it is still `FAM-<yyyy>-001`, which shows that the sequence is per area.
14. **A new matter** in the new area: `NUM-<yyyy>-042` in the modal and on its page, with the renamed status. The added
    status is then chosen on that page. In the list, the first matter still has `<yyyy>-0001`, with the renamed status.

### All of them

15. The year is the local one, read when the spec runs. A run that crosses midnight on 31 December can fail; accepted.
16. Waits are on what the app shows or has stored: no `pause`. Selectors are by role, label or `data-testid`. I expect no
    new test id in `ui/`, and no change in the app.
17. Invented data only. The matter specs end by checking that `app.log` holds none of the names they typed.
18. **Shared helpers stay under `e2e/helpers/`**, in `pages/`, where those of #61 and #68 are. « Create client » and
    « open the settings section » exist there already: they are reused, and completed with matters, parties, summary,
    reference lists and numbering.

## How the specs get run

**No agent can open the app window** (macOS refuses it to our sandbox). Agents typecheck, lint and test the helpers.
The specs run:

- **on your Mac, before the pull request**: I give you one command, then read the artifacts. Expect two or three rounds,
  since these screens have never been driven;
- **in the `e2e` job** of the pull request, which has the last word.

`docs/ci.md` lists `e2e` among the required checks. Whether GitHub enforces it is a repository setting that only you
can see.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | front | Page objects, `docs/testing-e2e.md`, manual checklist (opus) | none |
| 2 | back | `onboarding.numbering`, `onboarding.numbering-skip`, `matters.path7` | 1 |
| 3 | front | `matters.path2` (opus) | 1 |
| 4 | front, back | Fixes after the runs on your Mac, as needed | 2, 3 |

Ownership: `front` owns `e2e/helpers/**`, `e2e/support/**`, `docs/**`, `ui/**` and the path 2 spec. `back` owns the
other three specs and, if a run shows a bug there, `crates/**`. A gap in a page object found by `back` goes to `front`
as a message. `ui` and `ux` have no task: nothing on screen changes.

## Acceptance criteria

- The four files pass on your Mac and in the `e2e` job, each in under 2 minutes; the other specs still pass.
- The page objects are in `e2e/helpers/` and described in `docs/testing-e2e.md`.
- No fixed wait, no CSS class, no reliance on another file.

## Tests

The specs are the tests. `bun run check` covers the types, the lint and the helpers' own tests.

## Out of scope

The long note of path 2 (#78), search (#83), pin and duplicate (#74, #75), new behaviour in the app.

## Risks

- **A real bug may show up**: this is the first end-to-end run of these screens. A small one is fixed here; otherwise I
  ask you.
- **The large paste may be slow on the CI runner.** Its test has its own, longer timeout. If it is still too slow, the
  spec pastes a shorter part of the fixture, and I tell you.
- **The `e2e` job has a 30-minute limit.** Four more files add a few minutes; I check the job's duration on the pull
  request.
