import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ChangedFile, Selection } from "./types.ts";
import { GUARDS as GUARD_PATHS, READ_BY_SCRIPT_TESTS, selectUi } from "./ui.ts";

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "check-changed-ui-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const modified = (...paths: string[]): ChangedFile[] => paths.map((path) => ({ path, status: "modified" }));
const deleted = (path: string): ChangedFile[] => [{ path, status: "deleted" }];

/** The file arguments of the Vitest step, `--exclude` pairs included. */
function vitest(plan: Selection): string[] {
  return plan.steps.find((step) => step.cmd[1] === "vitest")?.cmd.slice(3) ?? [];
}

const imports = (...specifiers: string[]) => specifiers.map((s) => `import x from "${s}";`).join("\n");

const GUARDS = {
  "ui/src/components/deadClasses.test.ts": `const ROOT = new URL("../components", import.meta.url);`,
  "ui/src/i18n/noLiteral.test.ts": `const SRC = new URL("..", import.meta.url);`,
  "ui/src/lib/externalNavigation.test.ts": `const SRC = new URL("..", import.meta.url);`,
};

describe("vitest selection", () => {
  test("a changed test file runs, with the whole step spelled out", () => {
    const root = tree({ "ui/tests/a.test.ts": "" });
    expect(selectUi(root, modified("ui/tests/a.test.ts"))).toEqual({
      steps: [
        { name: "ui typecheck", cmd: ["bun", "run", "--cwd", "ui", "typecheck"] },
        {
          name: "ui tests (1 file)",
          cmd: ["bunx", "vitest", "run", "tests/a.test.ts"],
          cwd: "ui",
          env: { PERF_BUDGET_FACTOR: "5" },
        },
      ],
      leftToCi: [],
    });
  });

  test("same-stem tests and direct importers, not further", () => {
    const root = tree({
      "ui/src/ui/Foo.tsx": "",
      "ui/src/ui/Foo.test.tsx": "",
      "ui/src/ui/Foo.dom.test.tsx": "",
      "ui/src/ui/FooBar.test.tsx": "",
      "ui/src/other/Foo.test.tsx": "",
      "ui/src/x/direct.test.ts": imports("@/ui/Foo"),
      "ui/src/x/Page.tsx": imports("../ui/Foo"),
      "ui/src/x/Page.test.tsx": imports("./Page"),
    });
    expect(vitest(selectUi(root, modified("ui/src/ui/Foo.tsx")))).toEqual([
      "src/ui/Foo.dom.test.tsx",
      "src/ui/Foo.test.tsx",
      "src/x/direct.test.ts",
    ]);
  });

  test("climbs the importers one level at a time, through a cycle and an index file", () => {
    const root = tree({
      "ui/src/a.ts": imports("./b"),
      "ui/src/b/index.ts": `export * from "../c";`,
      "ui/src/c.ts": `${imports("./a")}\n${imports("./b")}`,
      "ui/src/d.ts": imports("./c"),
      "ui/src/c.spec.ts": "",
      "ui/src/far.test.ts": imports("./d"),
    });
    // a ← c ← b, d: c has its own spec, so the climb stops there.
    expect(vitest(selectUi(root, modified("ui/src/a.ts")))).toEqual(["src/c.spec.ts"]);
    expect(vitest(selectUi(root, modified("ui/src/d.ts")))).toEqual(["src/far.test.ts"]);
  });

  test("no test found: left to CI, and no Vitest run without files", () => {
    const root = tree({ "ui/playground/main.ts": imports("./loop"), "ui/playground/loop.ts": imports("./main") });
    const plan = selectUi(root, modified("ui/playground/main.ts"));
    expect(plan.steps.map((step) => step.name)).toEqual(["ui typecheck"]);
    expect(plan.leftToCi).toEqual(["ui/playground/main.ts: no test found"]);
  });

  test("a type-only import or a commented one is not a link", () => {
    const root = tree({
      "ui/src/t.ts": "",
      "ui/src/a.test.ts": `import type { T } from "./t";\n// import "./t";\ntype M = typeof import("./t");`,
    });
    expect(selectUi(root, modified("ui/src/t.ts")).leftToCi).toEqual(["ui/src/t.ts: no test found"]);
  });

  test("vi.mock paths, dynamic imports and multi-line imports are links", () => {
    const root = tree({
      "ui/src/m.ts": "",
      "ui/src/mock.test.ts": `vi.mock("@/m", () => ({}));`,
      "ui/src/lazy.test.ts": `const m = await import("./m");`,
      "ui/src/long.test.ts": `import {\n  type A,\n  b,\n} from "./m";`,
    });
    expect(vitest(selectUi(root, modified("ui/src/m.ts")))).toEqual([
      "src/lazy.test.ts",
      "src/long.test.ts",
      "src/mock.test.ts",
    ]);
  });

  test("a deleted source selects its importers' tests and is never an argument", () => {
    const root = tree({ "ui/src/use.ts": imports("./gone"), "ui/src/use.test.ts": imports("./use") });
    expect(vitest(selectUi(root, deleted("ui/src/gone.ts")))).toEqual(["src/use.test.ts"]);
    expect(selectUi(root, deleted("ui/tests/gone.test.ts")).steps.map((step) => step.name)).toEqual(["ui typecheck"]);
  });

  test("a module split into a folder: its new index is not hidden by the deleted file", () => {
    const root = tree({
      "ui/src/foo/index.ts": imports("./impl"),
      "ui/src/foo/impl.ts": "",
      "ui/src/use.ts": imports("./foo"),
      "ui/src/use.test.ts": imports("./use"),
    });
    const plan = selectUi(root, [...deleted("ui/src/foo.ts"), ...modified("ui/src/foo/impl.ts")]);
    expect(vitest(plan)).toEqual(["src/use.test.ts"]);
    expect(plan.leftToCi).toEqual([]);
  });

  test("`./` names the folder's index", () => {
    const root = tree({ "ui/src/a/index.ts": "", "ui/src/a/other.test.ts": imports("./") });
    expect(vitest(selectUi(root, modified("ui/src/a/index.ts")))).toEqual(["src/a/other.test.ts"]);
  });

  test("the source guards run when ui/src changes, and only then", () => {
    const root = tree({ ...GUARDS, "ui/src/lone.ts": "", "ui/playground/p.ts": "" });
    const plan = selectUi(root, modified("ui/src/lone.ts"));
    expect(vitest(plan)).toEqual(Object.keys(GUARDS).map((path) => path.slice(3)));
    expect(plan.leftToCi).toEqual(["ui/src/lone.ts: no test found"]);
    expect(vitest(selectUi(root, modified("ui/playground/p.ts")))).toEqual([]);
  });

  test("every guard exists in this repository: a renamed one would be dropped silently", () => {
    const repository = join(import.meta.dir, "../..");
    expect(GUARD_PATHS.filter((path) => !existsSync(join(repository, path)))).toEqual([]);
  });

  test("CSS and data files: read, imported, through brand/ and the @/ alias", () => {
    const root = tree({
      "brand/tokens.json": "{}",
      "brand/generated/tokens.css": "",
      "ui/src/styles/globals.css": `@import "../../../brand/generated/tokens.css";`,
      "ui/src/styles/theme.test.ts": [
        `import tokens from "../../../brand/tokens.json";`,
        `const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");`,
      ].join("\n"),
      "ui/src/i18n/fr.json": "{}",
      "ui/src/i18n/words.test.ts": imports("@/i18n/fr.json"),
    });
    const run = (path: string) => vitest(selectUi(root, modified(path)));
    expect(run("brand/tokens.json")).toEqual(["src/styles/theme.test.ts"]);
    expect(run("brand/generated/tokens.css")).toEqual(["src/styles/theme.test.ts"]);
    expect(run("ui/src/styles/globals.css")).toEqual(["src/styles/theme.test.ts"]);
    expect(run("ui/src/i18n/fr.json")).toEqual(["src/i18n/words.test.ts"]);
  });

  test("?raw and ?url suffixes, paths from ui/, and a folder read as a whole", () => {
    const root = tree({
      "brand/art/a.svg": "",
      "ui/package.json": "{}",
      "ui/fixtures/page.html": "",
      "ui/src/raw.test.ts": imports("../fixtures/page.html?raw"),
      "ui/src/Art.tsx": imports("../../brand/art/a.svg?url"),
      "ui/src/Art.test.tsx": `const DIR = new URL("../../brand/art/", import.meta.url);`,
      "ui/src/cwd.test.ts": `read("package.json");`,
    });
    const run = (path: string) => vitest(selectUi(root, modified(path)));
    expect(run("ui/fixtures/page.html")).toEqual(["src/raw.test.ts"]);
    expect(run("brand/art/a.svg")).toEqual(["src/Art.test.tsx"]);
    expect(run("ui/package.json")).toEqual(["src/cwd.test.ts"]);
  });

  test("a selected path never pulls in another test file", () => {
    const root = tree({ "ui/src/a.test.ts": "", "ui/src/A.test.tsx": "", "ui/spike/src/a.test.ts": "" });
    expect(vitest(selectUi(root, modified("ui/src/a.test.ts")))).toEqual([
      "src/a.test.ts",
      "--exclude",
      "spike/src/a.test.ts",
      "--exclude",
      "src/A.test.tsx",
    ]);
  });

  test("Markdown and paths of other owners give an empty plan", () => {
    const root = tree({ "ui/README.md": "" });
    const plan = selectUi(root, modified("ui/README.md", "crates/a/src/lib.rs", "package.json"));
    expect(plan).toEqual({ steps: [], leftToCi: [] });
  });
});

describe("typecheck", () => {
  test("e2e TypeScript gets the e2e typecheck only", () => {
    const root = tree({ "e2e/specs/a.ts": "" });
    expect(selectUi(root, modified("e2e/specs/a.ts"))).toEqual({
      steps: [{ name: "e2e typecheck", cmd: ["bun", "run", "--cwd", "e2e", "typecheck"] }],
      leftToCi: [],
    });
  });
});

describe("typecheck triggers", () => {
  const root = tree({ "ui/README.md": "" });
  const typechecks = (changed: ChangedFile[]) =>
    selectUi(root, changed)
      .steps.map((step) => step.name)
      .filter((name) => name.endsWith("typecheck"));

  test("JSON under ui/ and the brand tokens reach the ui typecheck", () => {
    for (const path of ["ui/src/i18n/fr.json", "ui/tsconfig.json", "ui/package.json", "brand/tokens.json"]) {
      expect(typechecks(modified(path))).toEqual(["ui typecheck"]);
    }
    expect(typechecks(deleted("ui/src/i18n/fr.json"))).toEqual(["ui typecheck"]);
    expect(typechecks(modified("brand/other.json", "ui/src/styles/globals.css"))).toEqual([]);
  });

  test("e2e reads its own TypeScript and JSON, and the TypeScript of ui/e2e-pages", () => {
    expect(typechecks(modified("e2e/tsconfig.json"))).toEqual(["e2e typecheck"]);
    expect(typechecks(modified("ui/e2e-pages/latency/pace.ts"))).toEqual(["ui typecheck", "e2e typecheck"]);
    expect(typechecks(deleted("ui/e2e-pages/latency/pace.ts"))).toEqual(["ui typecheck", "e2e typecheck"]);
  });
});

describe("scripts", () => {
  const root = tree({
    "scripts/a.ts": "",
    "scripts/a.test.ts": "",
    "scripts/b.ts": "",
    "scripts/check-changed/ui.ts": "",
    "scripts/check-changed/ui.test.ts": "",
  });
  const command = (changed: ChangedFile[]) => selectUi(root, changed).steps.flatMap((step) => step.cmd);

  test("a script, its test and its fixtures run that test once", () => {
    const changed = modified("scripts/a.ts", "scripts/a.test.ts", "scripts/fixtures/a/deep/x.json");
    expect(command(changed)).toEqual(["bun", "test", "./scripts/a.test.ts"]);
  });

  test("the command's own folder", () => {
    expect(command(modified("scripts/check-changed/ui.ts"))).toEqual([
      "bun",
      "test",
      "./scripts/check-changed/ui.test.ts",
    ]);
  });

  test("a script without a test is left to CI; shell scripts are not ours to test", () => {
    const plan = selectUi(root, modified("scripts/b.ts", "scripts/fixtures/z/x.sql", "scripts/fmt.sh"));
    expect(plan).toEqual({
      steps: [],
      leftToCi: ["scripts/b.ts: no test found", "scripts/fixtures/z/x.sql: no test found"],
    });
  });

  test("a deleted test is not passed; a deleted script still runs its test", () => {
    expect(command(deleted("scripts/c.test.ts"))).toEqual([]);
    expect(command(deleted("scripts/a.ts"))).toEqual(["bun", "test", "./scripts/a.test.ts"]);
  });

  test("a deleted file without a test is not reported as untested", () => {
    for (const path of ["scripts/gone.ts", "ui/src/gone.ts"]) {
      expect(selectUi(root, deleted(path)).leftToCi).toEqual([]);
    }
  });

  test("a file outside scripts/ that a script test reads runs that test", () => {
    const repository = join(import.meta.dir, "../..");
    for (const [path, reader] of READ_BY_SCRIPT_TESTS) {
      expect(selectUi(repository, modified(path)).steps.map((step) => step.cmd)).toEqual([
        ["bun", "test", `./${reader}`],
      ]);
    }
  });
});
