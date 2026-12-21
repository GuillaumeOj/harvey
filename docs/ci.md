# Continuous integration

Every pull request and every push to `main` runs one workflow, [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
(`name: CI`). A newer push to the same pull request cancels the run in progress; pushes to `main` are never cancelled.

The jobs call the same scripts and commands as the pre-commit hook and the on-demand `check` hook (`lefthook.yml`,
see [dev-setup.md](dev-setup.md)), with no CI-only flags, so the commands below reproduce a CI failure locally.
`bunx lefthook run check` runs the clippy, test and typecheck jobs' commands in one go. The hooks skip the coverage
thresholds and the coverage gate, which only the `test-*` jobs and their commands below run.

## Jobs

Job names are the required status checks of `main`. Renaming a job means updating the branch protection too.

| Job | Runner | What it checks |
| --- | --- | --- |
| `lint-rust` | `ubuntu-24.04` | `scripts/fmt.sh --check` (pinned nightly rustfmt); clippy with `-D warnings`, once with `--all-features`, once with `--features fake-platform` (fake platform code only: the real macOS code is linted in `test-rust (macos-15)`); `cargo deny --locked check` (advisories, licences, bans, sources: `deny.toml`) |
| `lint-ui` | `ubuntu-24.04` | `bunx biome ci .`; `bun run --cwd ui typecheck` |
| `lint-swift` | `xcode-27` (Xcode 27.2) | `scripts/swift-format.sh lint` (pinned swift-format, `--strict`) |
| `lint-docs` | `ubuntu-24.04` | `bunx markdownlint-cli2`; `scripts/yamllint.sh`; `scripts/sqlfluff.sh lint` |
| `deps-exact` | `ubuntu-24.04` | `bun scripts/deps-exact.ts`: every dependency, toolchain and action pinned exactly; `bun test scripts/` (tests of `deps-exact` and the coverage gate) |
| `osv-scan` | `ubuntu-24.04` | `osv-scanner scan source` on `bun.lock` and `Cargo.lock`: fails on any known vulnerability not ignored in `osv-scanner.toml` |
| `brand` | `ubuntu-24.04` | `bun brand/build-tokens.ts --check`: `brand/generated/` is up to date |
| `test-rust (ubuntu-24.04)` | `ubuntu-24.04` | The concurrency harness ([testing-concurrency.md](testing-concurrency.md)); workspace tests with `fake-platform` under `cargo llvm-cov` (the harness is not built there); per-crate coverage gate; `ui/src/bindings.ts` fresh |
| `test-rust (macos-15)` | `macos-15` | The concurrency harness; clippy with `-D warnings` on the macOS-only crates (real platform code); their tests under `cargo llvm-cov`; their coverage gate; `ui/src/bindings.ts` fresh |
| `test-ui` | `ubuntu-24.04` | `bun run --cwd ui test:coverage` (Vitest, 90 % thresholds in `ui/vite.config.ts`) |
| `build-macos` | `macos-15` | Unsigned release build, `scripts/release/build.sh` (#23, see [dev-setup.md](dev-setup.md#release-build)) |

Runner images are pinned to a version label, never `-latest` (`lint-swift`'s `xcode-27` label pins the Xcode major
version, not the macOS version: see below). Every job has a `timeout-minutes`.

`lint-swift` runs on the `xcode-27` image with `DEVELOPER_DIR=/Applications/Xcode_27.2.app/Contents/Developer`
(Swift 6.4), not on `macos-15`. The pinned swift-format (`tools/swift-format-pin/`, 604.x) needs Swift tools 6.4, and
its dependency swift-markdown needs at least 6.2: `macos-15` defaults to Xcode 16.4 (Swift 6.1) and `macos-26` stops at
Xcode 26.x, while only the `xcode-27` image ships Xcode 27 (see the
[runner-images list](https://github.com/actions/runner-images#available-images)). swift-format's major.minor follows the
Swift toolchain (604 ⇔ 6.4): bumping one means bumping the other, here and in `tools/swift-format-pin/Package.swift`
(see [dev-setup.md](dev-setup.md#3-swift-format)). `.github/actionlint.yaml` declares the `xcode-27` label, which
actionlint 1.7.12 does not know yet. When the image drops Xcode 27.2, `lint-swift` fails on an invalid `DEVELOPER_DIR`:
bump it to an Xcode listed for the image, together with swift-format if the Swift minor version changes.

Rust jobs that build `harvey-app` on Ubuntu (`lint-rust`, `test-rust (ubuntu-24.04)`) first install the Tauri system
packages listed in [dev-setup.md](dev-setup.md#linux-ci).
None of the Rust jobs needs a built `ui/dist`: debug builds of `harvey-app` load the dev server URL and do not embed
the frontend.

## Branch protection on `main`

Applied by the repository owner in GitHub (Settings › Branches), from this list:

- Require a pull request before merging, with **1 approving review**.
- **Dismiss stale pull request approvals** when new commits are pushed.
- Require **linear history**.
- Require status checks to pass, with these **required checks** (exact names):
  - `lint-rust`
  - `lint-ui`
  - `lint-swift`
  - `lint-docs`
  - `deps-exact`
  - `osv-scan`
  - `brand`
  - `test-rust (ubuntu-24.04)`
  - `test-rust (macos-15)`
  - `test-ui`
  - `build-macos`

A job added later (see [Adding a job](#adding-a-job)) is added to this list in the same pull request.

## Run a job locally

Run from the repository root, after the setup in [dev-setup.md](dev-setup.md) (`bun install --frozen-lockfile`, the
`.venv` Python tools, the nightly rustfmt). The commands are the ones each job runs.

`lint-rust`:

```sh
scripts/fmt.sh --check
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
cargo clippy --workspace --all-targets --features fake-platform --locked -- -D warnings
cargo deny --locked check
cargo install sqlx-cli --version =0.9.1 --locked --no-default-features --features sqlite   # once
scripts/sqlx-prepare.sh --check
```

`cargo-deny` is pinned to 0.22.1 in CI (`cargo install --locked cargo-deny@0.22.1`). It needs network for the advisory
database (github.com). The policy and how to handle a hit are in [dependencies.md](dependencies.md).

The last two steps install `sqlx-cli` (`scripts/sqlx-prepare.sh --install`, a `cargo install --locked` of the version
pinned for `sqlx` in the root `Cargo.toml`) and run `scripts/sqlx-prepare.sh --check`: it builds a throwaway database
at the latest schema (`harvey-db-dev`) and fails if `.sqlx/` no longer matches the `sqlx::query!` macros. With no
`query!` macro yet it passes (sqlx-cli 0.9.1 compares two empty sets and prints nothing; only a plain `prepare` warns
"no queries found"); `.sqlx/.gitkeep` keeps the directory in git. To fix
a failure, run `scripts/sqlx-prepare.sh` and commit `.sqlx/` ([dev-setup.md](dev-setup.md#sqlx-offline-query-data)).

`lint-ui`:

```sh
bun install --frozen-lockfile
bunx biome ci .
bun run --cwd ui typecheck
```

`lint-swift`:

```sh
scripts/swift-format.sh lint
```

`lint-docs`:

```sh
uv venv .venv && uv pip install --python .venv --require-hashes -r requirements-dev.txt
bunx markdownlint-cli2
scripts/yamllint.sh
scripts/sqlfluff.sh lint
```

`deps-exact`:

```sh
bun scripts/deps-exact.ts
bun test scripts/
```

`osv-scan` (needs network: queries api.osv.dev; osv-scanner 2.7.1, e.g. `brew install osv-scanner` or the
[release binary](https://github.com/google/osv-scanner/releases/tag/v2.7.1)):

```sh
osv-scanner scan source --config osv-scanner.toml --lockfile bun.lock --lockfile Cargo.lock
```

`brand`:

```sh
bun brand/build-tokens.ts --check   # to regenerate: bun brand/build-tokens.ts
```

`test-rust (ubuntu-24.04)` (needs Linux, or runs on macOS with the fake platform):

```sh
MACOS_ONLY_CRATES=harvey-backup,harvey-calendar,harvey-swift-bridge,harvey-app   # as in ci.yml
COV_IGNORE='crates/harvey-mcp/(src/spike/|src/lib\.rs$|src/bin/harvey-mcp-(spike|launcher)\.rs$)|crates/harvey-backup/examples/encryption_spike'   # as in ci.yml
cargo test -p harvey-core --test concurrency --features concurrency-harness --locked
cargo llvm-cov --workspace --features fake-platform --locked --ignore-filename-regex "$COV_IGNORE" --lcov --output-path lcov.info
cargo llvm-cov report --workspace --locked --ignore-filename-regex "$COV_IGNORE" --json --output-path coverage.json
bun scripts/coverage-gate.ts coverage.json --skip "$MACOS_ONLY_CRATES"
git diff --exit-code ui/src/bindings.ts
```

`test-rust (macos-15)`, in bash (the same array code as the workflow):

```bash
MACOS_ONLY_CRATES=harvey-backup,harvey-calendar,harvey-swift-bridge,harvey-app   # as in ci.yml
COV_IGNORE='crates/harvey-mcp/(src/spike/|src/lib\.rs$|src/bin/harvey-mcp-(spike|launcher)\.rs$)|crates/harvey-backup/examples/encryption_spike'   # as in ci.yml
IFS=, read -ra crates <<< "$MACOS_ONLY_CRATES"
packages=(); for c in "${crates[@]}"; do packages+=(-p "$c"); done
cargo test -p harvey-core --test concurrency --features concurrency-harness --locked
cargo clippy "${packages[@]}" --all-targets --locked -- -D warnings
cargo llvm-cov "${packages[@]}" --locked --ignore-filename-regex "$COV_IGNORE" --lcov --output-path lcov.info
cargo llvm-cov report "${packages[@]}" --locked --ignore-filename-regex "$COV_IGNORE" --json --output-path coverage.json
bun scripts/coverage-gate.ts coverage.json --crates "$MACOS_ONLY_CRATES"
git diff --exit-code ui/src/bindings.ts
```

The concurrency harness runs in its own step on both legs. Its target and `harvey-writer` need the
`concurrency-harness` feature, which the coverage runs never enable, so it runs once per leg and stays out of coverage.
On ubuntu, `harvey-core` is compiled one more time for it, without instrumentation. See
[testing-concurrency.md](testing-concurrency.md).

`cargo-llvm-cov` is pinned to 0.9.2 in CI: `cargo install --locked cargo-llvm-cov@0.9.2`. `cargo llvm-cov report`
takes the run's package flags but not `--features`. The bindings check alone, without coverage:

```sh
cargo test -p harvey-app --locked export_bindings && git diff --exit-code ui/src/bindings.ts
```

`test-ui`:

```sh
bun run --cwd ui test:coverage
```

`build-macos`: `scripts/release/build.sh` (see [dev-setup.md](dev-setup.md#release-build)).

## Coverage gate

`cargo llvm-cov` only has a global threshold, so `scripts/coverage-gate.ts` checks line coverage **per crate** against
`coverage-thresholds.json` (90 % for most crates, 70 % for `harvey-app` and `harvey-swift-bridge`).

```text
bun scripts/coverage-gate.ts <report.json> [--thresholds <file>] [--crates a,b,…] [--skip a,b,…]
```

Each crate is gated on the leg where its full code compiles. The macOS-only crates (`harvey-backup`,
`harvey-calendar`, `harvey-swift-bridge`, `harvey-app`) are listed once, in the `MACOS_ONLY_CRATES` variable of the `test-rust` job:

- the **ubuntu** leg runs the whole workspace with `fake-platform` and gates every crate **except** those
  (`--skip`);
- the **macOS** leg lints (clippy), runs and gates **only** those crates, without `fake-platform` (`--crates`).

Only the lines of `crates/<name>/src/` count. Tests (`crates/<name>/tests/`), `build.rs`, dependencies and generated
code (UniFFI scaffolding, `generated/` directories) are left out.

### Reading the table

The gate prints one row per crate (found in the report or gated), sorted by name, then a summary line. Output of the
macOS leg:

```text
crate                  lines  coverage  threshold  status
harvey-app           694/775    89.55%     70.00%  PASS
harvey-backup            1/1   100.00%     90.00%  PASS
harvey-calendar          1/1   100.00%     90.00%  PASS
harvey-swift-bridge      1/1   100.00%     70.00%  PASS

coverage-gate: 4 gated, 4 passed, 0 failed, 0 missing
```

`lines` is covered/instrumented lines of the crate's `src/`.

| Status | Meaning | Fails the job |
| --- | --- | --- |
| `PASS` | At or above its threshold | no |
| `FAIL` | Below its threshold | yes |
| `MISSING` | Gated, but no file of the crate is in the report (not built or not tested on this leg) | yes |
| `not gated` | In the report, absent from `coverage-thresholds.json` (e.g. `harvey-bench`) | no |
| `skipped` | Has a threshold, but gated on the other leg (`--crates` / `--skip`) | no |

The verdict uses the exact ratio; the percentage shown is rounded to 2 decimals, so `90.00%` with `FAIL` means just under 90.
Failing and missing crates are repeated on stderr (`coverage-gate: <crate> <pct>% < <threshold>%`,
`coverage-gate: <crate> missing from the report`). Exit codes: `0` pass, `1` a gated crate is below its threshold or
missing, `2` usage or input error.

**Spike exclusion.** Both `cargo llvm-cov` calls in `test-rust` pass `--ignore-filename-regex "$COV_IGNORE"` (set in
`ci.yml`), which drops the throwaway `harvey-mcp` spike from the report: `crates/harvey-mcp/src/spike/`,
`src/bin/harvey-mcp-spike.rs`, `src/bin/harvey-mcp-launcher.rs` and `src/lib.rs` (it only declares the spike module).
It is excluded because it is a prototype for ADR-004 that never ships, not production code to test to 90 %. Remove
the `harvey-mcp` part of `COV_IGNORE` when #111 deletes the spike. It also drops the backup encryption spike (ADR-007, #30),
`crates/harvey-backup/examples/encryption_spike*`: an example with `test = true`, so `cargo test` runs its tests, but
the gate never counts files outside `src/`; the entry makes the exclusion explicit. Remove that part (and `COV_IGNORE` itself once both are gone) when #62 deletes
the spike. Other spikes (e.g. `harvey-ffi` `src/spike/`) are still gated.

The reports are uploaded **before** the gate runs, as the artifact `coverage-ubuntu-24.04` or `coverage-macos-15`
(`lcov.info` and `coverage.json`, kept 5 days) on the run's summary page, so they are there when the gate fails. Open `lcov.info` in
an editor coverage viewer, or run `cargo llvm-cov --html` locally, to find the uncovered lines.

Thresholds are never lowered or disabled to make a pull request pass: add tests.

## Caching

- **Cargo**: `Swatinem/rust-cache` in `lint-rust`, `test-rust` and `build-macos`, keyed on the job, the OS, the
  compiler version and `Cargo.lock`. The #21 jobs save it only on `main`; pull requests restore `main`'s cache.
- **bun**: `actions/cache` on `~/.bun/install/cache`, keyed on `bun.lock`, in the jobs that run `bun install`
  (`setup-bun` caches only the bun binary). `deps-exact`, `brand` and the gate need no install: those scripts have no
  dependency.
- **Python tools**: `setup-uv`'s own cache, keyed on `requirements-dev.txt`.
- **swift-format**: `actions/cache` on `tools/swift-format-pin/.build`, keyed on the Swift version and
  `tools/swift-format-pin/Package.resolved`. The first build from source takes a few minutes.

## Security rules

- Triggers are `pull_request` and `push` to `main` only. `pull_request_target` is never used.
- The workflow token is read-only (`permissions: contents: read`, no job asks for more), and `actions/checkout` runs
  with `persist-credentials: false`.
- **No secret is ever exposed to a `pull_request` workflow**: `ci.yml` references no `secrets.*`. Jobs that need
  secrets (signing, notarization, publishing) live in **separate workflows** triggered by tags, never by pull
  requests: `build-macos` here builds an **unsigned** app only (#23), and `sign-notarize` is its own tag-only workflow
  (#117).
- Every `uses:` is pinned to a full 40-hex commit SHA with a `# vX.Y.Z` comment; `deps-exact`
  fails on any `uses:` not pinned to a SHA (the comment is a review rule, not checked). Tool
  versions are pinned in `with:` (`bun-version`, uv `version`, `cargo-llvm-cov@x.y.z`, `cargo-deny@x.y.z`, `osv-scanner@x.y.z`).

## Adding a job

Later issues extend this workflow:

| Issue | Change |
| --- | --- |
| #28 | `e2e` job |
| #32 | done: `sqlx-cli` install and `scripts/sqlx-prepare.sh --check` at the end of `lint-rust` |
| #88 | `test-widget` job (Swift widget tests, macOS) |
| #117 | `sign-notarize`, in a separate tag-only workflow, never in `ci.yml` |

When you add a job or an action:

1. Give the job an explicit `name:` equal to its id, a pinned runner image and a `timeout-minutes`.
2. Pin every new action to the commit SHA of a release tag, resolved with
   `git ls-remote https://github.com/<owner>/<repo> 'refs/tags/<tag>*'` (use the peeled `^{}` SHA of an annotated tag),
   with the `# vX.Y.Z` comment. Reuse the SHAs already in the file for the same action.
3. Use `--locked` on every cargo command and `--frozen-lockfile` on every `bun install`; call the same script as the
   git hook (or the `check` hook).
4. Run `scripts/yamllint.sh .github/workflows/ci.yml` and `bun scripts/deps-exact.ts`.
5. Add the job's name to [the required checks](#branch-protection-on-main) above, and ask the repository owner to add
   it in GitHub.
