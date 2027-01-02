# No more `act` warnings in the UI tests

## Problem

The `test-ui` job on `main` passes, but its log is full of React's « An update to X inside a test was not wrapped in
act(...) » ([job 164735588143](https://github.com/GuillaumeOj/harvey/actions/runs/53197122063/job/164735588143)). The
noise hides real errors. It can also hide a test that ends before the screen has settled.

The job log needs a GitHub sign-in, so the warnings were reproduced locally instead, on a sample of 16 of the
157 test files of `ui/src`.

Nobody saw them build up because Vitest 5 picks its `minimal` reporter when it detects an AI agent, and that reporter
does not print the console output of passing tests. To see it: `--reporter=default --silent=false`.

## Causes found

Counts are warnings per file, one worker, on `3e33eb78`.

| # | Cause | Seen in |
| --- | --- | --- |
| 1 | The teardown changes a shared store while the page is still mounted: `unregister()`, `resetToasts()` or a step's `remove()` run before Testing Library's `cleanup()` | `clients/create` 726, `contacts/lists` 156, `OnboardingGate` 28, `Toaster` |
| 2 | The test changes state outside `act`: a raw `element.focus()`, `toast.*()` or a registry call | `ReferenceLists` 11, probably `DataTable` 5 and part of `AppShell` 11 |
| 3 | A promise or timer updates the page after the last awaited step: the test ends, or asserts, too early | probably `FocusMode` 12, `contacts/detail` 2, `clients/kanban/board` 2, part of `AppShell` |

Cause 1 is by far the largest. A trial patch that calls `cleanup()` first in `test/contactsApp.tsx`,
`test/clientsApp.ts` and `OnboardingGate.test.tsx` took the first three files of its row to 0, with every test still
passing. The trial was reverted. « Probably » marks a cause read from the warnings and the code, not yet proved by a fix.

## Decisions

1. **Fix the tests, not the message.** No filter on the console, no `IS_REACT_ACT_ENVIRONMENT = false`, no blanket
   `act` around a whole test.
   - Cause 1: unmount first (`cleanup()`), then reset the stores and the mocks. Shared helpers do it for their callers.
   - Cause 2: `act(() => element.focus())`, `act(() => void toast.success(…))`, or a `user-event` call.
   - Cause 3: await what the user would see (`findBy…`, `waitFor`). Use `await act(async () => {})` only when
     nothing visible marks the end. Never a fixed sleep.
2. **A guard keeps them out.** A small module in `ui/src/test/`, loaded by `setup.ts`, fails the test during which
   React reports an `act` problem, and names the component. It covers the other messages of the same family too: an
   `act` that is not awaited, overlapping `act` calls, an environment not configured for `act`. It still prints
   everything, changes no other `console.error`, and survives `vi.restoreAllMocks()`.
   A test that replaces `console.error` by its own mock is not covered while the mock is in place.
3. **The guard comes first.** It makes every remaining warning a failure, which agents can see. The integration branch
   is therefore red until the last task is merged; `main` never is.
4. **Product code does not change.** If a warning turns out to be a real defect of a component, the task reports it and
   the lead decides.
   The user approved one exception on 2027-01-02, for the date picker of « Choisir une date… » (task 4). It was not
   needed: the cause was in the test.
5. **No test is removed, skipped or weakened** to make a warning go away.

## Accepted risk

Some warnings depend on timing, so the guard could fail a test on a slow runner only. That failure would point at a real
race in the test, but it would block a PR. To limit it, each task runs the files it changed three times.

## Running the tests

The root `CLAUDE.md` forbids the whole Vitest suite on this machine. The sample does not show every affected file, so
each task runs the test files of its own folders, a folder at a time, with `--maxWorkers=1`. Together the tasks cover the
suite, but never in one run. Approving this spec approves that exception. CI then runs the whole suite as usual.

## Out of scope

The other noise of the same log: TanStack Query's « Query data cannot be undefined » (mocks that answer nothing), and
jsdom's « Not implemented » (`scrollTo`, canvas). Both are frequent and could be a follow-up.

## Tasks

| # | Node | Work | Depends on |
| --- | --- | --- | --- |
| 1 | front | The guard with its own test, `cleanup()` first in the shared helpers of `ui/src/test/`, a short « `act` warnings » note in `ui/README.md` | – |
| 2 | front | The tests of `ui/src/features/**`, `ui/src/app/**`, `ui/src/lib/**`, `ui/src/startup/**` | 1 |
| 3 | back | The tests of `ui/src/components/**`, `ui/src/settings/**`, `ui/src/i18n/**`, `ui/src/styles/**`, `ui/spike/**`, `ui/playground/**`, `ui/e2e-pages/**`, `ui/scripts/**`, `ui/tests/**` | 1 |
| 4 | back | The flaky test « Choisir une date… » of `mentions/menu.test.tsx` (21 failures in 121 runs before this feature). It picked a row without the focus in the editor, which a user always has there; tiptap then focused the editor one frame later, and the date picker closed | 3 |

Tasks 2 and 3 run in parallel and share no file. A change that one of them needs in `ui/src/test/` goes through the lead.

## Done when

- Every test file of the folders above passes with the guard on, and `bun run check` passes.
- The `test-ui` job of the PR is green, coverage thresholds included, and no `act` warning is left in its log.
