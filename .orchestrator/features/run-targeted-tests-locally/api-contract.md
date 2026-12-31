# Contract between the runner and the UI selection

All paths are relative to the repository root, with `/` separators. No third-party dependency: Bun and `node:*` only,
like the other files in `scripts/`.

```ts
// scripts/check-changed/types.ts (task 1 and task 2 both create it with exactly this content)

/** One file of the changed set. A rename is a `deleted` old path plus an `added` new path. */
export interface ChangedFile {
  path: string;
  status: "added" | "modified" | "deleted";
}

/** One command to run. Steps run in order, one at a time. */
export interface Step {
  /** Short label for the summary, e.g. `ui tests (3 files)`. */
  name: string;
  /** Executable and arguments, never a shell string. */
  cmd: string[];
  /** Relative to the repository root. Default: the root. */
  cwd?: string;
  env?: Record<string, string>;
}

export interface Selection {
  steps: Step[];
  /** What this run does not cover, one readable line each, e.g. `ui/src/main.tsx: no test found`. */
  leftToCi: string[];
}
```

```ts
// scripts/check-changed/ui.ts (front)
export function selectUi(root: string, changed: ChangedFile[]): Selection;

// scripts/check-changed/lint.ts, scripts/check-changed/rust.ts (back)
export function selectLint(root: string, changed: ChangedFile[]): Selection;
export function selectRust(root: string, changed: ChangedFile[]): Selection;
```

Rules for the three functions:

- They read files under `root` and return a plan. They never run a command, write a file or call git.
- They ignore paths they do not own and return empty lists when nothing matches.
- `selectUi` owns `ui/**`, `e2e/**` (typecheck only), `brand/**` as an input of UI tests, and the `bun test` step of
  `scripts/**`. Format and lint of those files belong to `selectLint`.
- A deleted file is never passed to a command. In the UI it still selects the tests of the files that import it.
- Output is sorted and free of duplicates, so tests can compare whole plans.

The runner concatenates the selections in this order: lint, UI, Rust.

## Command line

```text
bun run check [--base <ref>] [--dry-run] [files…]
```

Exit codes: `0` all steps passed or nothing to check, `1` a step failed, `2` usage error or unknown base.
