# No more « Not implemented » and « Query data cannot be undefined » in the UI tests

## Problem

The `test-ui` job on `main` passes, but its log is full of two messages
([job 164867794252](https://github.com/GuillaumeOj/harvey/actions/runs/53238430499/job/164867794252)):

- jsdom: « Not implemented: … »
- TanStack Query: « Query data cannot be undefined. Please make sure to return a value other than undefined… »

This is the follow-up that `fix-act-errors-on-main` (PR #539) left out of scope. The job log needs a GitHub sign-in, so
the messages were reproduced locally on a sample of 20 of the 190 test files of `ui/`, on `41fa3014`: 495 tests, all
passing, with 328 « Not implemented » and 204 « Query data » messages.

## Causes found

| # | Message | Count | Origin |
| --- | --- | --- | --- |
| 1 | `Window's scrollTo()` | 319 | TanStack Router scrolls the window after each navigation. jsdom has no layout, so it has no `scrollTo`. The stack of all 181 traced calls leads to the router's `scroll-restoration.js` |
| 2 | `HTMLCanvasElement's getContext()` | 9 | axe-core measures icon fonts on a canvas (`_isIconLigature`) during the accessibility audits. All 5 traced calls come from it |
| 3 | `Query data cannot be undefined` | 204 | The test's `mockIPC` has no answer for a command the page calls, or its settings lack the key that is read. Seen in `AppShell` 130, `useHarveyNavigation` 27, `SettingsApp` 27, `contacts/restore` 20 |

Causes 1 and 2 are harmless. **Cause 3 is not only noise**: the query fails, and the page under test is in an error state
that the test does not know about. In `SettingsApp.test.tsx`, « Sauvegarde » and « Général » even crash
(`Cannot read properties of undefined (reading 'kind')`) behind their error boundary, while the test passes.

The same sample also prints `navigation_take: not_found` 269 times, for the same reason as cause 3: the shared fake
backend (`ui/src/test/contacts.ts`) does not know that command, and the real one answers `null`.

## Decisions

1. **Causes 1 and 2: stub them once, in `ui/src/test/setup.ts`**, next to the stubs already there for what jsdom lacks.
   `window.scrollTo` does nothing; `getContext` returns `null`, as jsdom already does after its message. What the
   tests check does not change.
2. **Cause 3: the mocks answer like the real backend.** Each command the page calls gets a valid, typed answer: the
   defaults go in the shared helpers of `ui/src/test/`, so that a test states only what it is about. No catch-all
   answer (`null` or `{}` for any command): it would hide the next missing one.
3. **`navigation_take` is fixed too**, by one answer in the shared fake.
4. **A guard keeps both messages out.** `ui/src/test/actGuard.ts` already fails a test during which React reports an
   `act` problem. It is extended, and renamed to match, to fail on « Query data cannot be undefined » (with the query
   key) and on any jsdom « Not implemented ». jsdom does not print through the `console` the tests see: the guard listens to
   `globalThis.jsdom.virtualConsole`, event `jsdomError`, type `not-implemented` (checked with a probe). Everything is
   still printed, and tests without a DOM keep working.
5. **Fix the cause, not the message.** No filter on the console, no `onConsoleLog`, `silent` or reporter change. No test is
   removed, skipped or weakened.
6. **Product code does not change.** If a right answer makes a test fail, or shows a real defect, the task reports it and
   the lead decides.
7. **The guard comes first**, so that agents see every remaining message as a failure. The integration branch is red until
   the last task is merged; `main` never is.

No `api-contract.md` or `ux-brief.md`: no command, type or screen changes.

## Accepted risk

A query that answers late could trip the guard on a slow runner only. That would be a real gap in a mock, but it would
block a PR. To limit it, each task runs the files it changed three times.

## Running the tests

The root `CLAUDE.md` forbids the whole Vitest suite on this machine. The sample does not show every affected file, so
each task runs the test files of its own folders, a folder at a time, with `--maxWorkers=1`. Together the tasks cover the
suite, but never in one run. **Approving this spec approves that exception**, as for PR #539. CI then runs the whole suite.

Under an AI agent, Vitest hides the console of passing tests: use `--reporter=default --silent=false`.

## Out of scope

The other lines of the log: `window_focus_fullscreen: internal`, BlockNote's viewport notice, Vite's `configLoader`
notice, and the errors that a test provokes on purpose.

## Tasks

| # | Node | Work | Depends on |
| --- | --- | --- | --- |
| 1 | front | The guard with its own tests, the two stubs in `setup.ts`, the answers missing from the shared helpers of `ui/src/test/`, and the note in `ui/README.md` | – |
| 2 | front | The tests of `ui/src/features/**`, `ui/src/app/**`, `ui/src/startup/**` | 1 |
| 3 | back | The tests of `ui/src/settings/**`, `ui/src/components/**`, `ui/src/lib/**`, `ui/src/i18n/**`, `ui/src/styles/**`, `ui/spike/**`, `ui/playground/**`, `ui/e2e-pages/**`, `ui/scripts/**`, `ui/tests/**` | 1 |
| 4 | front | Added after the rebase on `main`, which brought the matters UI (#540): its tests, and the `matter_get` answer that the `ui/src/app/**` tests lack | 2 |

Tasks 2 and 3 run in parallel and share no file. A change that one of them needs in `ui/src/test/` goes through the lead.

## Done when

- Every test file of the folders above passes with the guard on, and `bun run check` passes.
- No section of `SettingsApp.test.tsx` crashes, except where the test is about a crash.
- The `test-ui` job of the PR is green, coverage thresholds included, and its log has neither message.
