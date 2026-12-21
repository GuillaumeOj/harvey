# Fix PR creation: no heavy checks in the git push path

## Problem

The orchestrator opens every pull request with a `git push` that has a 120 s timeout. On this project that push
times out almost every time, and the user has had to push by hand with the hook disabled (`LEFTHOOK=0` or an
untracked `lefthook-local.yml` with `pre-push: skip: true`).

The cause is the lefthook **pre-push** hook (`lefthook.yml`). In parallel it runs:

- `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings`
- `cargo test --workspace --locked --features fake-platform`
- `bun run --cwd ui typecheck`
- `bun run --cwd ui test`

The dev machine has 8 cores and 8 GB of RAM. Each integration worktree has its own `target/`, which is cold or only
partly warm, and these four jobs share the machine. Past features (#36 to #52) measured 60 to 215 s for one run of the
hook. Under that load, UI tests that pass on their own time out or miss their perf budgets, so the hook fails even when
the code is right. A worktree without `ui/node_modules` fails the UI commands outright (`tsc: command not found`).

Every one of these checks already runs in CI (`lint-rust`, `lint-ui`, `test-rust`, `test-ui`), with more coverage than
the hook gives. The orchestrator already tells the lead when CI fails on the PR, and the lead fixes it with tasks.
Running the checks again in the push path adds nothing but the timeout.

## Decision

1. **The pre-push hook goes.** No command runs on `git push`. CI is the gate for clippy, tests and typecheck.
2. **The same checks stay one command away, on demand.** `lefthook.yml` gets a custom hook named `check` with the
   four commands of the old pre-push (same flags, `parallel: true`). It is not a git hook, so it never runs by itself.
   Run it with `bunx lefthook run check`, before you push if you want, or after CI reports a failure.
3. **Opt back in locally.** A developer who wants the old behaviour can still get it. They add an untracked
   `lefthook-local.yml` that defines `pre-push` with the same commands as `check`. The docs show the snippet. `lefthook-local.yml` is added to `.gitignore`: it is meant to be local, and today it shows as
   `??` whenever someone uses it to skip the hook.
4. **pre-commit is unchanged.** It runs only on staged files and takes seconds. It is the fast local feedback.

The orchestrator flow becomes: specialists run the checks of their own area while working (as they do today) and
report; the lead merges, runs `bunx lefthook run check` in the integration worktree in the background (600 s timeout,
no push timeout involved) before `request_pr`; the push itself runs no hook; CI confirms; the lead fixes CI failures
with tasks.

## Scope

In scope (all in this repo):

| File | Change |
| --- | --- |
| `lefthook.yml` | Remove `pre-push`. Add a `check` hook with the four commands, `parallel: true`. Header comment: what `check` is, how to run it, that pushes run nothing and CI gates. |
| `.gitignore` | Add `lefthook-local.yml`. |
| `docs/dev-setup.md` | §5 "Git hooks": no pre-push; the `check` hook and how to run it; the `lefthook-local.yml` opt-in snippet for a local pre-push. |
| `docs/ci.md` | The sentence that says the jobs use the same commands as the git hooks: point to `bunx lefthook run check` as the local reproduction of the clippy/test/typecheck jobs. |
| `docs/SPEC.md` §12.2 | "Local: lefthook — format + lint on staged files at pre-commit; type checks and unit tests on demand (`lefthook run check`) and in CI." |

Out of scope:

- The orchestrator app itself (its push timeout, its push environment). It is not in this repo.
- CI jobs: unchanged. They already run everything the hook ran.
- pre-commit commands.
- Making the tests faster.

## Interaction with other open work

PR #305 (#52, not on `main` yet) adds `env: PERF_BUDGET_FACTOR: "5"` to the pre-push `ui-test` command. Whichever of
the two lands second resolves the conflict by putting that `env` on `ui-test` under `check`. No action now.

## Acceptance criteria

- `lefthook.yml` has no `pre-push` key; it has a `check` hook with exactly the four old commands and flags.
- `bunx lefthook validate` passes (lefthook 2.2.4, the pinned version).
- In the integration worktree, `lefthook run pre-push` runs no command and exits 0 in about a second (lefthook reports
  the hook is not in the config), so an installed `.git/hooks/pre-push` from an older `lefthook install` no longer
  blocks a push.
- `lefthook run check` runs the four commands (verified by the implementer at least once, in the background if it is
  slow; results in the report).
- `lefthook-local.yml` is ignored by git.
- markdownlint and yamllint pass on the changed files (pre-commit runs them).
- The real test: the orchestrator's `request_pr` for this feature pushes without a timeout and without the user's
  help, and CI is green on the PR.

## Tasks

One task, `back` (tooling and docs; no Rust or UI code changes). `front` reviews it: the UI commands moved too.
