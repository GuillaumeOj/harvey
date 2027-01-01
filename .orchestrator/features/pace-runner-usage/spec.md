# Pace runner usage: macOS jobs wait for the Ubuntu jobs

## Problem

The 11 jobs of `.github/workflows/ci.yml` have no `needs:`, so they all start at once. A pull request with a lint error
or a failing unit test still takes four macOS runners (`build-macos`, `lint-swift`, `test-rust (macos-15)`, `e2e`), for
up to 45 minutes each.

## Goal

No macOS runner starts until every Ubuntu job of the same run is green. If one Ubuntu job fails or is cancelled, no
macOS job starts.

## Job order

```text
lint-rust  lint-ui  lint-docs  deps-exact  osv-scan  brand  test-ui  test-rust (ubuntu-24.04)     in parallel
                                   │ all green
                              ubuntu-green                                                       Ubuntu, a few seconds
                                   │
        lint-swift   test-rust (macos-15)   build-macos   e2e                                    in parallel
```

## Decisions

1. **One gate job, `ubuntu-green`.** It `needs:` the eight Ubuntu jobs and only prints a line. Each macOS job has
   `needs: ubuntu-green`. The list of Ubuntu jobs is written once, not copied into four macOS jobs.
2. **All Ubuntu jobs gate**, as the brief asks, including `osv-scan`, which can fail on an advisory published that day.
   Such a pull request cannot merge anyway.
3. **`test-rust` becomes two jobs.** `needs:` applies to a whole matrix, so its macOS leg cannot wait for its Ubuntu leg.
   - Ids `test-rust-ubuntu` and `test-rust-macos`, with the fixed names `test-rust (ubuntu-24.04)` and
     `test-rust (macos-15)`: the check names do not change.
   - Each job keeps exactly the commands, flags and order its leg runs today, and its artifact name
     (`coverage-ubuntu-24.04`, `coverage-macos-15`). The « Select packages » step and the `runner.os` conditions go away.
   - `MACOS_ONLY_CRATES` and `COV_IGNORE` move to the workflow-level `env:`, so the two jobs cannot disagree.
4. **The four macOS jobs stay parallel** once the gate is green. Chaining them would save runners only when one of them
   fails, and would add their durations together on every green run.
5. **The same order on `main`.** One workflow, one rule. A red Ubuntu job on `main` also skips the macOS jobs.
6. **No job-level `if:`** on the gate or the macOS jobs. The default (`success()`) is what skips them; an `if: always()`
   would defeat it.
7. **A test keeps the order true**: `scripts/ci-jobs.test.ts`, run by `bun test scripts/` in `deps-exact`. Forgetting the
   gate on a new job would fail silently otherwise. It parses `ci.yml` (`Bun.YAML.parse`) and checks that:
   - `ubuntu-green` needs every other `ubuntu-*` job, and nothing else;
   - every job not on an `ubuntu-*` runner needs `ubuntu-green`;
   - none of these jobs has a job-level `if:` or `continue-on-error`;
   - every `runs-on` is a plain label, not an expression (a matrix over operating systems would escape the rule).

## Branch protection

Nothing to change in GitHub: every required check keeps its name.

GitHub counts a **skipped** required check as passed. When an Ubuntu job fails, the skipped macOS checks therefore do not
block the merge by themselves: the failed Ubuntu check does. This is safe only while all eight Ubuntu jobs are required
checks, which is the list in `docs/ci.md`. That file must say so. `ubuntu-green` does not need to be required.

## Costs

- A green run takes longer: the macOS jobs start after the slowest Ubuntu job instead of at once.
- A pull request with an Ubuntu failure and a macOS failure shows them in two runs instead of one.
- The Rust cache key contains the job id, so both `test-rust` jobs run without a cache until the first run on `main`.

## Documentation

- `docs/ci.md`: the order and the reason, the skipped-check rule above, the jobs table (add `ubuntu-green`, and `e2e`,
  which is missing today), the places that describe the `test-rust` matrix or where `MACOS_ONLY_CRATES` is set, and
  « Adding a job » (an Ubuntu job goes in the gate's `needs:` and the required checks; a macOS job needs the gate).
- `docs/dev-setup.md`: the sentence on when `build-macos` runs.
- The header comment of `ci.yml`.

## Out of scope

- Skipping jobs by changed paths, or running macOS jobs only on demand.
- Making any job faster.
- Making `e2e` a required check. It is not in the list of `docs/ci.md` today; that is the repository owner's choice.

## Done when

- `actionlint`, `scripts/yamllint.sh .github/workflows/ci.yml`, `bun scripts/deps-exact.ts` and
  `bun test scripts/ci-jobs.test.ts` pass. The test fails when a job is removed from the gate, or the gate from a macOS
  job.
- The pull request's own run shows the macOS jobs waiting for `ubuntu-green`, then passing, with unchanged check names.

## Tasks

One task, for `back`: the workflow, the test and the docs describe the same graph and change together. `front` has no
work in this feature.
