# Spec: fix the flaky E2E run on main

Spec refs: #28 (e2e job), #53 (editor latency), ADR-005. Follows `fix-e2e-tests-editor-latency`.

## 1. Problem

The `e2e` job fails on main (run 52852491700, commit `2d772333`). `editor-latency.e2e.ts` stops in its `before` hook,
while it waits for the long-note page: « Script execution timed out ». Nothing was measured: the latency budget is not
involved, and the other three specs pass.

It is intermittent. Of the 15 most recent CI runs where the e2e specs ran to the end (2026-12-29 and 30), 6 failed, on
main and on unrelated branches. Those 6 commits all have the same navigation code. We have the log of the last one only;
the other failed test steps took 51 to 53 s against 48 s for this one, which fits the same cause but does not prove it.

## 2. Cause

A race in the harness, read in the source of `tauri-plugin-wdio-webdriver` 1.5.1 (`platform/executor.rs`,
`execute_script`), not reproduced: no agent sandbox can open the app window.

1. The spec calls `location.assign(page)`, then polls the page with `browser.execute` every 100 ms.
2. For each script the plugin stores the result in a global variable of the page (`window.__wdio_exec_<uuid>`), then
   reads that variable every 50 ms until the script timeout, 30 s by default.
3. A script that starts in the old document and is read in the new one has lost its variable. The plugin cannot tell,
   and polls for 30 s.
4. Our wait is also 30 s: one lost script uses all of it, and the wait never tries again on the page, which may have
   been ready for a long time.

Two other places have the same weakness:

- the `location.assign` script itself, whose result can be lost in the same way;
- the wait for the app document in the `before` hook of `wdio.conf.ts`, which runs before every spec.

## 3. Decisions

1. **One helper for every wait that crosses a page load**, `e2e/support/document.ts`: it lowers the session's script
   timeout to 2 s during the wait, polls until the condition is true or 30 s have passed, then restores the previous
   script timeout, also on failure. A lost script then costs 2 s and the next one runs on the new page.
2. **The navigation script answers before it navigates**: it schedules `location.assign` with a short timer. It runs
   under the 2 s script timeout too, and losing its result is not an error: the wait decides (added in review). The
   condition that follows must be false on the old page (`window.__harveyLatency` exists on the long-note page only).
3. Both waits use the helper: `editor-latency.e2e.ts` and `wdio.conf.ts`.
4. **A regression test that does not depend on timing**, last in `driver.e2e.ts`: the condition reloads the page and
   never answers on the old document, so its result is always lost. The wait must succeed on the new one. With the
   current code this case always fails after 30 s.
5. **No retry of specs, no longer timeout, no skipped test.** They would hide the race. The budget, the cadence and the
   measures of the latency spec do not change.
6. `docs/testing-e2e.md`, « Add a spec »: a wait that crosses a page load goes through the helper, and why.

No product code, dependency or CI workflow changes. There is no `api-contract.md`: only one node has work.

## 4. Tasks (after approval)

| # | Node | Task | Files |
| --- | --- | --- | --- |
| 1 | back | Helper, both call sites, regression test, docs; reviewed by lead (no front on this run) | `e2e/`, `docs/testing-e2e.md` |

## 5. Acceptance

- In the sandbox: e2e typecheck and lint pass. The specs cannot run there.
- On the pull request: the `e2e` job passes, with the new driver test.
- One green run says little about a failure seen in 6 runs of 15. The driver test is the main proof. Re-running the
  `e2e` job 4 times adds to it: at that rate, 5 green runs in a row would happen by chance about 8 % of the time.
- If the job still fails in the same hook, the cause in §2 is wrong or incomplete, and the feature is not done.

## 6. Out of scope

Reporting or fixing the lost result in the plugin; the latency budget and its CI factor.
