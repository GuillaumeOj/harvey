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
