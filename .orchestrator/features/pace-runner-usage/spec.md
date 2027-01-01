# Pace runner usage: one macOS runner per run, after everything else is green

## Problem

The jobs of `.github/workflows/ci.yml` have no `needs:`, so they all start at once. A pull request with a lint error or
a failing unit test still takes four macOS runners (`build-macos`, `lint-swift`, `test-rust (macos-15)`, `e2e`), for up
to 45 minutes each.

**macOS runners are the scarce resource.** The project is open source on GitHub's free plan, which runs at most **5
macOS jobs at once**, shared by all pull requests and `main`. One run takes 4 of the 5, so a second pull request waits
for the first, even when the first is already known to fail.

## Goal

1. Check as much as possible on Ubuntu, and need a macOS runner only once all of it is green.
2. Stay under the limit of 5: a run never holds more than **one** macOS runner at a time.
3. `build-macos` runs only if lint, Rust tests and e2e are green.

A longer green run is an accepted price.

## Job order

```text
Ubuntu, in parallel
  lint-rust  lint-ui  lint-swift  lint-docs  deps-exact  osv-scan  brand  test-ui  test-rust (ubuntu-24.04)
      │ all green
macOS, one after the other
  test-rust (macos-15)  →  e2e  →  build-macos
```

| | Today | After |
| --- | --- | --- |
| macOS jobs per run | 4 | 3 |
| macOS runners held at once by a run | 4 | 1 |
| Runs that fit in the limit of 5 | 1 | 5 |
| macOS jobs started when an Ubuntu job fails | 4 | 0 |

With more than five runs in their macOS stage at once, GitHub queues the extra jobs. Nothing fails.

## Decisions

1. **Work that does not need macOS moves to Ubuntu.**
   - `lint-swift` only runs swift-format, which reads source files and needs Swift 6.4, not Xcode. It moves to
     `ubuntu-24.04`, in the official Swift 6.4 container image, pinned by version and `sha256` digest. Same script, same
     `--strict`, same check name.
   - The first two checks of `e2e` need no app. « Typecheck the e2e harness » moves to `lint-ui`, and « Test the e2e
     helpers » to `test-ui`. Existing jobs, so no new required check.
   - The rest stays on macOS because it needs it: the real platform code (EventKit, Keychain, Swift bridge), WKWebView,
     and the release build.
2. **If `lint-swift` cannot move**, it stays on `xcode-27` and becomes the first macOS job of the chain. That happens if
   there is no official Swift 6.4 image for Ubuntu, or if swift-format gives another result there. This is **not
   verified yet**; it is the first step of the task. The peak stays at one macOS runner either way.
3. **The macOS jobs run one after the other**: `test-rust (macos-15)`, then `e2e`, then `build-macos`. The first one
   `needs:` every Ubuntu job, each next one `needs:` the previous one. A failure stops the chain, so the later jobs never
   take a runner.
4. **All Ubuntu jobs gate**, including `osv-scan`, which can fail on an advisory published that day. Such a pull request
   cannot merge anyway.
5. **`test-rust` becomes two jobs.** `needs:` applies to a whole matrix, so its macOS leg cannot wait for its Ubuntu leg.
   - Ids `test-rust-ubuntu` and `test-rust-macos`, with the fixed names `test-rust (ubuntu-24.04)` and
     `test-rust (macos-15)`: the check names do not change.
   - Each job keeps the commands, flags and order its leg runs today, and its artifact name (`coverage-ubuntu-24.04`,
     `coverage-macos-15`). The « Select packages » step and the `runner.os` conditions go away.
   - `MACOS_ONLY_CRATES` and `COV_IGNORE` move to the workflow-level `env:`, so the two jobs cannot disagree.
6. **The same order on `main`.** One workflow, one rule.
7. **No job-level `if:`** on any job. The default (`success()`) is what skips the macOS jobs; an `if: always()` would
   defeat it.
8. **A test keeps the order true**: `scripts/ci-jobs.test.ts`, run by `bun test scripts/` in `deps-exact`. A new job
   outside the order would otherwise go unnoticed. It parses `ci.yml` (`Bun.YAML.parse`) and checks that:
   - every `runs-on` is a plain label, not an expression (a matrix over operating systems would escape the rule);
   - the jobs not on `ubuntu-*` form a single chain that ends with `build-macos`, so a macOS job added later
     (`test-widget`, #88) joins it;
   - the first job of the chain needs every `ubuntu-*` job;
   - no job has a job-level `if:` or `continue-on-error`.

## Branch protection

Every required check keeps its name. **One has to be added: `e2e`.**

GitHub counts a **skipped** required check as passed. When a job fails, the jobs after it are skipped and do not block
the merge: only the failed job does. This is safe only while every job that another one waits for is a required check.
`e2e` is not in the list of `docs/ci.md` today, so a red `e2e` would skip `build-macos` and the pull request could merge.
This feature adds `e2e` to that list, and the repository owner adds it in GitHub (Settings › Branches) when the pull
request merges.

## Costs

- **Accepted:** a green run takes longer when runners are free: the slowest Ubuntu job, then the three macOS jobs added
  up. The unsigned app artifact arrives last.
- Failures in different stages show in separate runs instead of one.
- The Rust cache key contains the job id, so both `test-rust` jobs run without a cache until the first run on `main`.

## Documentation

- `docs/ci.md`: the order and its reason (5 concurrent macOS jobs), the skipped-check rule, `e2e` in the required
  checks, the jobs table (`e2e` is missing today), the `lint-swift` runner paragraph, the `test-rust` matrix and
  `MACOS_ONLY_CRATES` passages, the local commands of `lint-ui` and `test-ui`, the caches, and « Adding a job ».
- `docs/dev-setup.md` (when `build-macos` runs, and the Swift version notes), `docs/testing-e2e.md` and
  `docs/adr/005-macos-e2e.md` where they say what the `e2e` job runs.
- The header comment of `ci.yml`. `.github/actionlint.yaml` goes away if no job uses `xcode-27` any more.

## Out of scope

- Skipping the macOS jobs by changed paths (a pull request that only touches docs, say), or running them on demand.
- Making any job faster.

## Done when

- `actionlint`, `scripts/yamllint.sh .github/workflows/ci.yml`, `bun scripts/deps-exact.ts` and
  `bun test scripts/ci-jobs.test.ts` pass. The test fails when an Ubuntu job is missing from the first macOS job's
  `needs:`, or when two macOS jobs can run at once.
- The pull request's own run shows no macOS job before all Ubuntu jobs are green, then one macOS job at a time, all
  passing, with unchanged check names.

## Tasks

One task, for `back`: the workflow, the test and the docs describe the same graph and change together. `front` has no
work in this feature.
