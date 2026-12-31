import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GENERATED, GLOBS, selectLint } from "./lint.ts";
import { deleted, modified } from "./testing.ts";

const commands = (...args: Parameters<typeof modified>) =>
  selectLint("/unused", modified(...args)).steps.map((step) => step.cmd.join(" "));

describe("one row of the table at a time", () => {
  const BIOME = "bunx biome check --write --no-errors-on-unmatched --files-ignore-unknown=true";
  const MIGRATION = "crates/harvey-db/migrations/0001_base.sql";
  test.each([
    ["crates/a/src/lib.rs", ["scripts/fmt.sh crates/a/src/lib.rs"]],
    ["ui/src/a.tsx", [`${BIOME} ui/src/a.tsx`]],
    ["biome.json", [`${BIOME} biome.json`]],
    ["ui/src/a.css", [`${BIOME} ui/src/a.css`]],
    [MIGRATION, [`scripts/sqlfluff.sh fix ${MIGRATION}`, `scripts/sqlfluff.sh lint ${MIGRATION}`]],
    ["scripts/fixtures/sqlfluff/a.sql", []],
    ["docs/a.md", ["bunx markdownlint-cli2 --no-globs docs/a.md"]],
    ["lefthook.yml", ["scripts/yamllint.sh lefthook.yml"]],
    [
      "widget/a.swift",
      ["scripts/swift-format.sh format widget/a.swift", "scripts/swift-format.sh lint widget/a.swift"],
    ],
    ["crates/a/Cargo.toml", ["bun scripts/deps-exact.ts"]],
    [".github/workflows/ci.yml", ["scripts/yamllint.sh .github/workflows/ci.yml", "bun scripts/deps-exact.ts"]],
    ["brand/icon/a.svg", ["bun brand/build-tokens.ts --check"]],
    ["LICENSE", []],
  ])("%s", (path, expected) => {
    expect(commands(path)).toEqual(expected);
  });
});

test("files of one type share a step, sorted and without duplicates", () => {
  const { steps, leftToCi } = selectLint("/unused", modified("b.rs", "a.md", "a.rs", "b.rs"));
  expect(steps).toEqual([
    { name: "rustfmt (2 files)", cmd: ["scripts/fmt.sh", "a.rs", "b.rs"] },
    { name: "markdownlint (1 file)", cmd: ["bunx", "markdownlint-cli2", "--no-globs", "a.md"] },
  ]);
  expect(leftToCi).toEqual([]);
});

test("generated files are not linted, but brand/generated/ is compared with its source", () => {
  expect(commands("ui/src/bindings.ts", ".orchestrator/features/a/spec.md", ".claude/settings.json")).toEqual([]);
  expect(commands("brand/generated/tokens.css")).toEqual(["bun brand/build-tokens.ts --check"]);
});

test("a deleted file is never passed to a command", () => {
  expect(selectLint("/unused", deleted("a.rs", "a.ts", "a.md", "bunfig.toml")).steps).toEqual([
    { name: "deps-exact", cmd: ["bun", "scripts/deps-exact.ts"] },
  ]);
});

test("same patterns and tools as the pre-commit hook", () => {
  const text = readFileSync(resolve(import.meta.dir, "../../lefthook.yml"), "utf8");
  const config = Bun.YAML.parse(text) as {
    "pre-commit": { commands: Record<string, { glob: string | string[]; exclude?: string[]; run: string }> };
  };
  const hook = config["pre-commit"].commands;
  expect(Object.keys(hook).sort()).toEqual(Object.keys(GLOBS).sort());
  for (const [name, { glob, exclude, run }] of Object.entries(hook)) {
    const patterns = GLOBS[name as keyof typeof GLOBS];
    expect([glob].flat()).toEqual(patterns);
    if (name === "deps-exact") continue;
    expect(exclude).toEqual(GENERATED);
    // A path the first pattern matches.
    const sample = { sql: "crates/harvey-db/migrations/a.sql", biome: "a.ts", yaml: "a.yml", markdown: "a.md" }[name];
    const file = sample ?? patterns[0]?.replace("**/*", "a") ?? "";
    expect(commands(file).join(" && ")).toBe(run.replaceAll("{staged_files}", file));
  }
});
