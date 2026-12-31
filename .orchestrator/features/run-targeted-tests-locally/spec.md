# Run targeted checks locally

## Problem

`bunx lefthook run check` is the only local check command. It runs clippy on the workspace, every Rust test, the UI
typecheck and every UI test, in parallel. Agents run it (or the same full commands by hand) for each task and again for
each merge. On the dev Mac (8 GB of memory, 8 cores), with several worktrees at once, that does not hold.

CI already runs everything on every pull request and is the gate. Locally we only need fast feedback on what changed.

## Goal

One command checks the files a branch modified or added, and nothing else: format, lint, import sorting, typecheck and
tests. Agents are told to use it, and not to run the full suites.

## Decisions

1. **One command: `bun run check`** (root `package.json` → `scripts/check-changed.ts`). `bunx lefthook run check` calls
   the same script, so the old habit gets the narrow run. Today's four full commands move to
   `bunx lefthook run check-all`, for a person who wants them. CI does not change.
2. **Changed files** = committed since the merge base with the base branch + staged + unstaged + untracked (ignored
   files left out). The base is `--base <ref>` if given; else, on `orch/<feature>/<member>`, the branch
   `orch/<feature>/integration`; else `origin/main`, then `main`. So a team member checks their task, and the lead
   checks the feature. File arguments (`bun run check ui/src/lib/format.ts`) replace the git set.
3. **Format, lint and import sorting run on the changed files only**, with the wrappers and arguments of the
   `pre-commit` hook. Like the hook, they fix what they can in the working tree; they never stage. (Commits made through
   the orchestrator skip git hooks, so this is where agents get formatting.)
4. **Tests: the nearest ones**, not everything that depends on the change.
   - A changed test file runs.
   - A changed source file runs its own tests: found by name, or else by the closest link (tables below).
   - A changed source with no test found is listed as "left to CI". It never widens the run.
5. **Project-rule tests** (they scan the sources for forbidden patterns) run when a file they scan changes. They are
   cheap, and they are the rules agents want to check.
6. **Two checks cannot go below their unit** and run whole for it: `tsc` for the UI (types cross files), clippy for each
   changed crate. Crates that only depend on a changed crate are not compiled or tested; the summary names them as left
   to CI.
7. **Steps run one after the other**, cheapest first, to keep memory down. All steps run even if one fails; the summary
   lists each result, and the exit code is 1 if any failed. A missing tool (`.venv`, `node_modules`) is a failure that
   prints the setup command, never a silent skip.
8. **`--dry-run`** prints the steps and what is left to CI, and runs nothing.
9. **Agents are told in a root `CLAUDE.md`** (new, short): run `bun run check` before reporting a task done; do not run
   workspace-wide tests, clippy, coverage or `check-all` locally; when CI fails, run only the failing test. The same
   rule applies to the lead after a merge.

## Selection rules

### Format and lint (changed files, minus the generated paths `pre-commit` excludes)

| Files | Step |
| --- | --- |
| `*.rs` | `scripts/fmt.sh <files>` |
| JS, TS, JSON, CSS | `bunx biome check --write --no-errors-on-unmatched --files-ignore-unknown=true <files>` |
| migrations `*.sql` | `scripts/sqlfluff.sh fix` then `lint` |
| `*.md` | `bunx markdownlint-cli2 --no-globs <files>` |
| `*.yml`, `*.yaml` | `scripts/yamllint.sh <files>` |
| `*.swift` | `scripts/swift-format.sh format` then `lint` |
| dependency and toolchain files (the `deps-exact` globs) | `bun scripts/deps-exact.ts` |
| `brand/**` | `bun brand/build-tokens.ts --check` |

### Rust (per changed crate; always `--locked`)

- Clippy: `cargo clippy -p <crate> --all-targets --all-features --locked -- -D warnings`.
- Unit tests: `cargo test -p <crate> --lib --features fake-platform --locked -- <module paths>`, with the module path of
  each changed `src/` file (`src/contacts/client.rs` → `contacts::client`, `src/dashboard/mod.rs` → `dashboard`). A
  changed `lib.rs` adds no filter: it mostly declares modules. Binaries use `--bin <name>`.
- Integration tests: `cargo test -p <crate> --test <a> --test <b> …`. A changed `tests/<a>.rs` selects itself. For a
  changed `src/` file, the first of these that finds a target wins:
  1. targets named after the file stem, singular or plural (`client.rs` → `clients`, `client_service`);
  2. targets named after an enclosing module, innermost first (`richtext/parse.rs` → `richtext`, `richtext_props`, …);
  3. targets that name the top-level module in a `use` or path (`harvey_core::linked_data` → `schema_registries`).
- A changed file under `tests/common/` or another helper folder selects the targets that declare it (`mod common;`).
- The `concurrency` target runs only when `tests/concurrency*` or `tests/bin/` changed, with its own feature.
- Extra triggers:

| Changed | Also runs |
| --- | --- |
| a migration | `harvey-db`: `checksums`, `migrate`, and the `*_schema` targets whose name matches the migration's; `harvey-core`: `schema_registries` |
| any `Cargo.toml` | `harvey-core`: `dependency_guard`; `harvey-db`: `migrate_gate` |
| `crates/harvey-app/src/**` | `harvey-app`: `window_guard` |
| `crates/harvey-app/src/commands/**`, or a changed Rust source that uses `specta` | `harvey-app`: unit test `export_bindings`, then fail if it changed `ui/src/bindings.ts` |
| a non-Rust file a crate's tests read (`tauri*.conf.json`, `capabilities/`, `tests/fixtures/`, `docs/export-format.md`, `ui/src/lib/richtext/document.ts`) | the targets that read it |

### UI and scripts

- `bun run --cwd ui typecheck` when TypeScript or JSON changed under `ui/**` (`fr.json` types the message keys), or
  `brand/tokens.json`. `bun run --cwd e2e typecheck` when TypeScript or JSON changed under `e2e/**`, or TypeScript under
  `ui/e2e-pages/**`, which the e2e specs import.
- `bunx vitest run <test files>` in `ui/`, with `PERF_BUDGET_FACTOR=5`. For a changed source, the first of these that
  finds a test wins:
  1. test files with the same stem (`Foo.test.tsx`, `Foo.dom.test.tsx`) and test files that import it directly;
  2. the same search on the files that import it, one level up at a time.
- Measured today: `ui/src/lib/ipc.ts` has the most direct tests, 22 of the 132 test files; 161 of the 260 sources have
  at least one direct test, the other 99 use rule 2. A test helper (`ui/src/test/**`) follows the same rules.
- `ui/src/**` changed: the source guards `noLiteral`, `deadClasses` and `externalNavigation`.
- CSS and data files: the tests that read or import them (`globals.css`, `brand/tokens.json` → `theme.test.ts`).
- `scripts/x.ts` or `scripts/x.test.ts`, and `scripts/fixtures/x/**`: `bun test scripts/x.test.ts`.
- The e2e specs never run from this command: they need a GUI session.

## Accepted risk

A change that breaks a distant test or a dependent crate is found by CI, not locally. That is the trade the brief asks
for. CI still runs everything, so nothing broken can merge unnoticed.

## Out of scope

CI jobs, coverage gates, the `pre-commit` hook, the orchestrator's own prompts (outside this repository).

## Files

| Path | Owner |
| --- | --- |
| `scripts/check-changed.ts`, `scripts/check-changed/{git,lint,rust,run}.ts` and their tests | back |
| `scripts/check-changed/ui.ts` and its tests | front |
| `lefthook.yml`, root `package.json` | back |
| `CLAUDE.md`, `docs/dev-setup.md`, `docs/ci.md`, `docs/SPEC.md` §12.2, comments that name `lefthook run check` | back |

## Tasks

1. **back**: changed files, format and lint, Rust selection, runner, `lefthook.yml`, `package.json`.
2. **front**: UI and scripts selection (`ui.ts`), in parallel with 1 through the contract in `api-contract.md`.
3. **back**, after 1 and 2: wire `ui.ts` in, `CLAUDE.md` and the docs, end-to-end checks below.

## Done when

- `bun test scripts/` covers each selection rule on small fixture trees, plus base detection, untracked, renamed and
  deleted files.
- `bun run check --dry-run` on the real repository gives the expected plan for: one UI component, one
  `harvey-core` service, one migration, one Markdown file, no change at all (exit 0, "nothing to check").
- A real run is recorded in the task report for one UI component and one `harvey-core` file, with the wall time.
- No step of any plan uses `--workspace` or runs Vitest without file arguments.
- CI is green and `ci.yml` is unchanged.
