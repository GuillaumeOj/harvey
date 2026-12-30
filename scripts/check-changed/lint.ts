// Format, lint and import sorting of the changed files: the commands of the `pre-commit` hook (lefthook.yml).
// Contract: .orchestrator/features/run-targeted-tests-locally/spec.md (« Format and lint »).

import type { ChangedFile, Selection, Step } from "./types.ts";

/** Same patterns as `pre-commit` in lefthook.yml (lint.test.ts compares them). */
export const GENERATED = [
  "brand/generated/**",
  "ui/src/bindings.ts",
  ".sqlx/**",
  "**/Package.resolved",
  "bun.lock",
  "Cargo.lock",
  ".orchestrator/**",
  ".claude/**",
];
export const GLOBS = {
  rust: ["**/*.rs"],
  biome: ["**/*.{js,jsx,ts,tsx,mjs,cjs,json,jsonc,css}"],
  sql: ["{crates/harvey-db/migrations,crates/harvey-core/tests/concurrency/migrations}/*.sql"],
  markdown: ["**/*.md"],
  yaml: ["**/*.{yml,yaml}"],
  swift: ["**/*.swift"],
  "deps-exact": [
    "**/package.json",
    "**/Cargo.toml",
    "**/Package.swift",
    "**/bunfig.toml",
    "**/rust-toolchain.toml",
    "**/rustfmt-nightly.toolchain",
    "**/requirements*.{in,txt}",
    ".github/**/*.{yml,yaml}",
  ],
};

const matches = (patterns: string[], path: string) => patterns.some((pattern) => new Bun.Glob(pattern).match(path));

const BIOME = ["bunx", "biome", "check", "--write", "--no-errors-on-unmatched", "--files-ignore-unknown=true"];

/** Per file type: the step names and the command that takes the files. */
const TOOLS: [keyof typeof GLOBS, ...[string, string[]][]][] = [
  ["rust", ["rustfmt", ["scripts/fmt.sh"]]],
  ["biome", ["biome", BIOME]],
  ["sql", ["sqlfluff fix", ["scripts/sqlfluff.sh", "fix"]], ["sqlfluff lint", ["scripts/sqlfluff.sh", "lint"]]],
  // --no-globs: only the given files, not the config's `globs` (the full-repo run).
  ["markdown", ["markdownlint", ["bunx", "markdownlint-cli2", "--no-globs"]]],
  ["yaml", ["yamllint", ["scripts/yamllint.sh"]]],
  [
    "swift",
    ["swift-format format", ["scripts/swift-format.sh", "format"]],
    ["swift-format lint", ["scripts/swift-format.sh", "lint"]],
  ],
];

export function selectLint(_root: string, changed: ChangedFile[]): Selection {
  const steps: Step[] = [];
  const present = [...new Set(changed.filter((file) => file.status !== "deleted").map((file) => file.path))]
    .filter((path) => !matches(GENERATED, path))
    .sort();

  for (const [type, ...commands] of TOOLS) {
    const files = present.filter((path) => matches(GLOBS[type], path));
    if (files.length === 0) continue;
    const count = files.length === 1 ? "1 file" : `${files.length} files`;
    for (const [name, cmd] of commands) steps.push({ name: `${name} (${count})`, cmd: [...cmd, ...files] });
  }

  // These two take no file and read the whole set, so a deleted file counts too.
  if (changed.some((file) => matches(GLOBS["deps-exact"], file.path))) {
    steps.push({ name: "deps-exact", cmd: ["bun", "scripts/deps-exact.ts"] });
  }
  if (changed.some((file) => file.path.startsWith("brand/"))) {
    steps.push({ name: "brand tokens", cmd: ["bun", "brand/build-tokens.ts", "--check"] });
  }
  return { steps, leftToCi: [] };
}
