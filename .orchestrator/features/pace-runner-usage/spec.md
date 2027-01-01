# Pace runner usage: macOS jobs wait for the Ubuntu jobs

## Problem

The 11 jobs of `.github/workflows/ci.yml` have no `needs:`, so they all start at once. A pull request with a lint error
or a failing unit test still takes four macOS runners (`build-macos`, `lint-swift`, `test-rust (macos-15)`, `e2e`), for
up to 45 minutes each.

**macOS runners are the scarce resource.** The project is open source on GitHub's free plan, which runs at most **5 macOS
jobs at once**, shared by all pull requests and `main`. One run takes 4 of the 5, so a second pull request waits for the
first, even when the first is already known to fail.

## Goal

Spend macOS runners only on runs that can still pass. A longer green run is an accepted price.

No macOS runner starts until every Ubuntu job of the same run is green. If one Ubuntu job fails or is cancelled, no
macOS job starts. The release build, `build-macos`, comes last: it starts only when the lint, Rust test and e2e jobs are
green too.

## Job order

```text
lint-rust  lint-ui  lint-docs  deps-exact  osv-scan  brand  test-ui  test-rust (ubuntu-24.04)     in parallel
                                   │ all green
                              ubuntu-green                                                       Ubuntu, a few seconds
                                   │
                lint-swift   test-rust (macos-15)   e2e                                          macOS, in parallel
                                   │ all green
                              build-macos                                                        macOS
```

## Decisions

1. **One gate job, `ubuntu-green`.** It `needs:` the eight Ubuntu jobs and only prints a line. `lint-swift`,
   `test-rust-macos` and `e2e` have `needs: ubuntu-green`. The list of Ubuntu jobs is written once, not copied into each
   macOS job.
2. **All Ubuntu jobs gate**, as the brief asks, including `osv-scan`, which can fail on an advisory published that day.
   Such a pull request cannot merge anyway.
3. **`test-rust` becomes two jobs.** `needs:` applies to a whole matrix, so its macOS leg cannot wait for its Ubuntu leg.
   - Ids `test-rust-ubuntu` and `test-rust-macos`, with the fixed names `test-rust (ubuntu-24.04)` and
     `test-rust (macos-15)`: the check names do not change.
   - Each job keeps exactly the commands, flags and order its leg runs today, and its artifact name
     (`coverage-ubuntu-24.04`, `coverage-macos-15`). The « Select packages » step and the `runner.os` conditions go away.
   - `MACOS_ONLY_CRATES` and `COV_IGNORE` move to the workflow-level `env:`, so the two jobs cannot disagree.
4. **`build-macos` runs last**, with `needs: [lint-swift, test-rust-macos, e2e]`. The other lint jobs and
   `test-rust (ubuntu-24.04)` are covered through `ubuntu-green`: when one fails, these three are skipped, and so is
   `build-macos`. The three run in parallel with each other: a run holds at most 3 of the 5 macOS runners (4 today), then
   1 for `build-macos`. Chaining the three as well would lower that peak, but on a green run it uses the same macOS
   minutes, so it would not free capacity overall.
5. **The same order on `main`.** One workflow, one rule. A red Ubuntu job on `main` also skips the macOS jobs.
6. **No job-level `if:`** on the gate or the macOS jobs. The default (`success()`) is what skips them; an `if: always()`
   would defeat it.
7. **A test keeps the order true**: `scripts/ci-jobs.test.ts`, run by `bun test scripts/` in `deps-exact`. Forgetting the
   gate on a new job would fail silently otherwise. It parses `ci.yml` (`Bun.YAML.parse`) and checks that:
   - `ubuntu-green` needs every other `ubuntu-*` job, and nothing else;
   - every job not on an `ubuntu-*` runner needs `ubuntu-green`, except `build-macos`;
   - `build-macos` needs every other macOS job, so a macOS job added later (`test-widget`, #88) also runs before it;
   - none of these jobs has a job-level `if:` or `continue-on-error`;
   - every `runs-on` is a plain label, not an expression (a matrix over operating systems would escape the rule).

## Branch protection

Every required check keeps its name. One check has to be added: `e2e` (below).

GitHub counts a **skipped** required check as passed. When an Ubuntu job fails, the skipped macOS checks therefore do not
block the merge by themselves: the failed Ubuntu check does. In the same way, a failed `lint-swift` or
`test-rust (macos-15)` blocks the merge while `build-macos` is skipped. This is safe only while the jobs that others wait
for are required checks. `docs/ci.md` must say so. `ubuntu-green` does not need to be required.

**`e2e` is the exception: it is not in the required checks listed in `docs/ci.md`.** Today a red `e2e` leaves
`build-macos` to pass or fail by itself. With this change, a red `e2e` skips `build-macos`, GitHub counts that as passed,
and the pull request could merge without a release build. So `e2e` must become a required check: this feature adds it to
the list in `docs/ci.md`, and the repository owner adds it in GitHub (Settings › Branches) when the pull request merges.

## Costs

- **Accepted:** a green run takes longer when runners are free. The macOS jobs start after the slowest Ubuntu job instead of at once, and
  `build-macos` after the slowest of the other macOS jobs. Its unsigned app artifact arrives last.
- Failures in different stages (Ubuntu, macOS, release build) show in separate runs instead of one.
- The Rust cache key contains the job id, so both `test-rust` jobs run without a cache until the first run on `main`.

## Documentation

- `docs/ci.md`: the order and the reason (5 concurrent macOS jobs on the free plan), the skipped-check rule above, the jobs table (add `ubuntu-green`, and `e2e`,
  which is missing today), the places that describe the `test-rust` matrix or where `MACOS_ONLY_CRATES` is set, and
  « Adding a job » (an Ubuntu job goes in the gate's `needs:` and the required checks; a macOS job needs
  the gate and goes in the `needs:` of `build-macos`), and `e2e` in the required checks.
- `docs/dev-setup.md`: the sentence on when `build-macos` runs.
- The header comment of `ci.yml`.

## Out of scope

- Skipping jobs by changed paths, or running macOS jobs only on demand.
- Making any job faster.

## Done when

- `actionlint`, `scripts/yamllint.sh .github/workflows/ci.yml`, `bun scripts/deps-exact.ts` and
  `bun test scripts/ci-jobs.test.ts` pass. The test fails when a job is removed from the gate, the gate from a macOS
  job, or a macOS job from `build-macos`.
- The pull request's own run shows the macOS jobs waiting for `ubuntu-green`, `build-macos` starting last, all
  passing, with unchanged check names.

## Tasks

One task, for `back`: the workflow, the test and the docs describe the same graph and change together. `front` has no
work in this feature.
