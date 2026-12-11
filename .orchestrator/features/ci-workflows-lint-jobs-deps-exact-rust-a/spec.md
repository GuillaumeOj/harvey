# Spec — CI workflows: lint jobs, deps-exact, Rust and UI tests with coverage gates, brand check (#21)

Source: GitHub issue #21 (epic #3). Spec refs §11, §12.1–§12.3, §8.1, NFR-10.

## Base branch

The integration branch was cut from an old `main` (`da1e6a6`: spec + brand only). This feature needs:

- #19 (`harvey-app`, `ui/src/bindings.ts`, `export_bindings` test) — on `origin/main`.
- #20 (`lefthook.yml`, `scripts/{fmt,sqlfluff,yamllint,swift-format}.sh`, `scripts/deps-exact.ts`,
  `requirements-dev.txt`, `.yamllint.yml`, `.markdownlint-cli2.jsonc`, `tools/swift-format-pin/`) — issue closed; its
  branch `orch/lint-and-format-tooling-lefthook-sqlfluf/integration` already contains `origin/main`.

Done: the integration branch now sits on `origin/main` (`a7ce6b8`). Tasks are written against that layout.

### Overlap with #23 (release pipeline, merged in PR #156)

Update 2026-11-30: the integration branch now sits on `origin/main` `a7ce6b8`, which holds #19, #20 and #23.
`.github/workflows/ci.yml` therefore **already exists** with the header and the `build-macos` job. This feature:

- keeps that header as is (`name: CI`, triggers, `permissions`, `concurrency`, see api-contract.md);
- uses **the same SHAs** as #23 for shared actions (table in api-contract.md);
- adds its jobs under `jobs:` next to `build-macos` and never modifies `build-macos`.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Workflow file | One file `.github/workflows/ci.yml`, header shared with #23 | Required checks live in one workflow; #23 already chose this file. |
| Runner images | `ubuntu-24.04`, `macos-15` (never `-latest`) | Issue rule. |
| Rust install | `rustup toolchain install` (reads `rust-toolchain.toml`; same as #23). Nightly for fmt only: `rustup toolchain install "$(cat rustfmt-nightly.toolchain)" --profile minimal --component rustfmt` | One source of truth for each toolchain. |
| Python tools | `astral-sh/setup-uv` (SHA-pinned, uv version pinned) then exactly the `docs/dev-setup.md` command: `uv venv .venv && uv pip install --python .venv --require-hashes -r requirements-dev.txt` | The #20 wrapper scripts expect `.venv/bin/*`. |
| Commands | Jobs call the #20 wrapper scripts (`scripts/fmt.sh --check`, `scripts/sqlfluff.sh lint`, `scripts/yamllint.sh`, `scripts/swift-format.sh lint`) and the same commands as `lefthook.yml` — no CI-only flags | Issue rule "no divergent flags". |
| `cargo-llvm-cov` | Installed by `taiki-e/install-action` with `tool: cargo-llvm-cov@<exact>` | Issue note. |
| Coverage split by leg | **ubuntu** leg: whole workspace with `--features fake-platform`, gates every crate of `coverage-thresholds.json` **except** the four macOS-only crates (real code behind `cfg(target_os = "macos")`). **macOS** leg: `-p harvey-backup -p harvey-calendar -p harvey-swift-bridge -p harvey-app` **without** `fake-platform` (real Keychain / EventKit / Swift bridge / Tauri code compiles), gates those four only, and runs `cargo clippy` on them with the same `-p` flags (no fake-platform) before llvm-cov, so the real macOS modules are linted too. | Each crate is gated where its full code compiles; macOS minutes stay lean (no second full-workspace run). |
| Gate selection | `scripts/coverage-gate.ts --crates <a,b,…>` / `--skip <a,b,…>`; thresholds file stays the flat map of the issue | Keeps `coverage-thresholds.json` exactly as specified. |
| Bindings freshness | After the `cargo llvm-cov` run (which runs `export_bindings` among `harvey-app` tests), `git diff --exit-code ui/src/bindings.ts` — on **both** legs | Avoids a second non-instrumented `harvey-app` build on macOS; the instrumented run already writes the file. `docs/ci.md` gives the local command `cargo test -p harvey-app --locked export_bindings && git diff --exit-code ui/src/bindings.ts`. |
| Swift lint | `scripts/swift-format.sh lint` on `macos-15`; cache `tools/swift-format-pin/.build` with `actions/cache` keyed on `runner.os` + the Swift version + `tools/swift-format-pin/Package.resolved` | The script exits 0 when there is no Swift file; when Swift lands (widget, #26) the build is cached. |
| Matrix names | `test-rust` matrix job named `test-rust (${{ matrix.os }})` → checks `test-rust (ubuntu-24.04)` and `test-rust (macos-15)` | Stable, explicit required-check names. |
| Checkout | `persist-credentials: false` everywhere | No token left in `.git/config`. |
| Timeouts | Every job has `timeout-minutes` | A hung macOS job must not burn minutes. |

## Scope

### 1. `scripts/coverage-gate.ts` + `coverage-thresholds.json` + test (owner: **front**)

Contract: api-contract.md › coverage gate. Summary:

- Reads the JSON produced by `cargo llvm-cov report --json` (llvm `export` format: `data[].files[].filename`,
  `summary.lines.{count,covered}`).
- Maps each file to a crate by its path `…/crates/<name>/src/**`. Files outside a crate's `src/` (`tests/`, `build.rs`,
  `OUT_DIR`/`target/`, `~/.cargo/registry`) are ignored. Generated Rust under `src/` matching the exclusion list
  (UniFFI scaffolding `*uniffi*`/`*_scaffolding*`, `**/generated/**`, matched on the path relative to the crate's
  `src/`, never on the absolute prefix) is ignored too.
- Aggregates `covered/count` per crate (sum of lines, not average of percents); prints a table
  `crate  lines (covered/count)  coverage  threshold  status` (status: `PASS`, `FAIL`, `MISSING`, `not gated`, `skipped`; the script is the source of truth for the wording).
- Exit 1 if any gated crate is below its threshold, or if any gated crate (listed in `--crates`, kept by `--skip`, or
  from the thresholds file by default) has no file in the report (a missing crate must not pass silently). A crate with 0 instrumented lines counts as 100 %.
- Exit 2 on usage errors (bad flag, unreadable/invalid JSON, unknown crate name in `--crates`/`--skip`).
- `scripts/coverage-gate.test.ts` (`bun test`) with fixtures under `scripts/fixtures/coverage-gate/`: crate above,
  below, exactly at threshold, absent from thresholds (reported, not gated), gated crate missing from report,
  `tests/` and generated files ignored, `--crates`/`--skip`.
- `coverage-thresholds.json` at the repo root, exactly the map of the issue.
- Must pass Biome (`bunx biome ci .`) and `tsc`-level strictness (no `any`). No new dependency.

### 2. `.github/workflows/ci.yml` + `docs/ci.md` (owner: **back**)

Contract: api-contract.md › workflow. Jobs (ids = names = required checks):

| Job | Runner | Steps (after checkout + needed setup) |
|---|---|---|
| `lint-rust` | ubuntu-24.04 | apt Tauri deps; `scripts/fmt.sh --check`; `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings`; `cargo clippy --workspace --all-targets --features fake-platform --locked -- -D warnings`. Leave a comment where #22 (cargo-deny) and #32 (`sqlx prepare --check`) add steps. |
| `lint-ui` | ubuntu-24.04 | `bun install --frozen-lockfile`; `bunx biome ci .`; `bun run --cwd ui typecheck` |
| `lint-swift` | macos-15 | `scripts/swift-format.sh lint` (cache as above) |
| `lint-docs` | ubuntu-24.04 | `bun install --frozen-lockfile`; uv venv; `bunx markdownlint-cli2`; `scripts/yamllint.sh`; `scripts/sqlfluff.sh lint` |
| `deps-exact` | ubuntu-24.04 | `bun scripts/deps-exact.ts` |
| `brand` | ubuntu-24.04 | `bun brand/build-tokens.ts --check` |
| `test-rust` | matrix `ubuntu-24.04`, `macos-15` | see api-contract.md; per-crate gate; upload `lcov.info` + `coverage.json` (artifact `coverage-<os>`) |
| `test-ui` | ubuntu-24.04 | `bun install --frozen-lockfile`; `bun run --cwd ui test:coverage` (Vitest thresholds already 90 %) |

- Linux system deps (`libwebkit2gtk-4.1-dev libsoup-3.0-dev libayatana-appindicator3-dev librsvg2-dev build-essential
  pkg-config`, the list of `docs/dev-setup.md`) in `lint-rust` and the ubuntu leg of `test-rust`.
- `Swatinem/rust-cache` in Rust jobs; bun cache via `actions/cache` on `~/.bun/install/cache` keyed on `bun.lock`
  (or setup-bun's own cache if it has one at the pinned version — pick one, document it).
- No `secrets.` anywhere, no `pull_request_target`, top-level `permissions: contents: read`, no job-level permission
  escalation.
- `docs/ci.md`: job table, required checks for branch protection on `main` (every job above including both
  `test-rust` legs, plus `build-macos` from #23; 1 approving review; linear history; dismiss stale reviews), how to
  reproduce each job locally (exact commands), coverage gate usage and how to read its table, the rule that
  `pull_request` workflows never see secrets and release/sign jobs live in separate workflows (#23, #117), and how
  later issues add jobs (#22, #28, #32, #88, #117). Must pass `markdownlint-cli2`.
- Also link `docs/ci.md` from `docs/dev-setup.md` (one line).

### Not in scope

cargo-deny / osv-scan / Renovate / CODEOWNERS (#22), `build-macos` (#23), `e2e` (#28), `sqlx prepare --check` (#32),
`test-widget` (#88), `sign-notarize` (#117), applying branch protection in GitHub.

## Rules

- `--locked` on every cargo command, `--frozen-lockfile` on every `bun install`.
- Every `uses:` pinned to a 40-hex commit SHA with `# vX.Y.Z`. SHAs are resolved from the real tag
  (`git ls-remote https://github.com/<owner>/<repo> refs/tags/<tag>` — peel annotated tags with `^{}`), never typed from
  memory. If the sandbox blocks github.com, ask for access with `request_sandbox_access`; reuse #23's SHAs for the
  actions it already pins.
- No gate disabled or lowered. If a crate is below its threshold on the local macOS run, report the numbers to the lead
  before writing any test.
- Every file passes the repo's own linters (yamllint strict, markdownlint, Biome, deps-exact).

## Acceptance

- `ci.yml` runs on PRs and pushes to `main`; all jobs green on the feature PR (the PR is the integration test).
- `bun scripts/deps-exact.ts` passes with the workflow in place.
- `grep -n 'secrets\.\|pull_request_target' .github/workflows/ci.yml` prints nothing; `permissions: contents: read`.
- Locally on macOS: the macOS-leg commands pass, and lowering a threshold above the measured value (or a fixture
  below it) makes `coverage-gate.ts` exit 1 with the per-crate table.
- A stale `brand/generated/` or `ui/src/bindings.ts` fails `brand` / `test-rust`.
- `docs/ci.md` lists required checks and local reproduction commands.

## Tasks (planned)

1. **front** — `scripts/coverage-gate.ts`, its test + fixtures, `coverage-thresholds.json`. Runs the real gate once on
   the Mac against a macOS-leg report and puts the table in its report.
2. **back** — `.github/workflows/ci.yml` (all jobs above) and `docs/ci.md`, coded against api-contract.md; runs every
   job's commands locally where the Mac allows (all except the ubuntu-only apt step) and reports results. In parallel
   with task 1 (the gate's CLI is fixed by the contract). Model: opus (plan_first) — many moving parts.

No design work: `ui` and `ux` are idle on this feature. The lead merges both, runs the gate and the lints on the
integration branch, then opens the PR; the PR's CI run is the end-to-end test. CI failures on the PR go back to the
owner of the failing piece.
