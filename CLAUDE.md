# Harvey

## Checks: only what changed

Run every command from the repository root. In `ui/`, `bun run check` is another script: the UI's own Biome check.

- **Before you report a task done, and after a merge:** `bun run check`. It formats, lints, typechecks and tests the
  files the branch changed, and nothing else.
- **While iterating:** `bun run check <files>`. `--dry-run` prints the plan and runs nothing.
- It fixes what it can in the working tree and stages nothing: look at `git status` afterwards.
- "Left to CI" in its summary lists what it did not cover.

**Do not run locally:** workspace-wide `cargo test` or `cargo clippy` (`--workspace`), the whole Vitest suite, coverage,
or `bunx lefthook run check-all`. This machine cannot take them beside other work. CI runs them all and is the gate.

**When CI fails,** run only the failing test:

```sh
cargo test -p harvey-core --test clients --features fake-platform --locked -- <test name>
bun run --cwd ui test src/lib/format.test.ts -t "<test name>"
```

## Setup

A missing tool makes `bun run check` fail and print the command to run. All the steps:
[docs/dev-setup.md](docs/dev-setup.md) (« Lint and format tooling »).
