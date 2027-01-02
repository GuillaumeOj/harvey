/**
 * Which UI and script checks a set of changed files needs: the nearest tests, never a whole suite. Reads files under
 * `root` and returns a plan; it runs nothing.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import type { ChangedFile, Selection, Step } from "./types.ts";

const CODE = /\.[cm]?[jt]sx?$/;
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;
const TYPESCRIPT = /\.[cm]?tsx?$/;
/** What each workspace's `tsc` reads; e2e also imports from `ui/e2e-pages/`. */
const TYPECHECKS = {
  ui: /^ui\/.*\.([cm]?tsx?|json)$|^brand\/tokens\.json$/,
  e2e: /^e2e\/.*\.([cm]?tsx?|json)$|^ui\/e2e-pages\/.*\.[cm]?tsx?$/,
};
/** Folders of `ui/` and `brand/` that hold no source. */
const SKIPPED = /^(node_modules|dist|dist-.*|coverage)$/;
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".json", ".css", "/index.ts", "/index.tsx"];

/** The project rules: they read `ui/src/**` as text, so no import leads to them. */
export const GUARDS = [
  "ui/src/components/deadClasses.test.ts",
  "ui/src/i18n/noLiteral.test.ts",
  "ui/src/lib/externalNavigation.test.ts",
];

/** Files that a script test reads, where the name does not lead to the test: outside `scripts/`, or not TypeScript. */
export const READ_BY_SCRIPT_TESTS = new Map([
  [".lefthook/pre-push/git-lfs.sh", "scripts/setup-lfs.test.ts"],
  ["scripts/setup-lfs.sh", "scripts/setup-lfs.test.ts"],
  ["lefthook.yml", "scripts/check-changed/lint.test.ts"],
  [".github/workflows/ci.yml", "scripts/ci-jobs.test.ts"],
  ["docs/ci.md", "scripts/ci-jobs.test.ts"],
]);

/** `import … from "x"` and `export … from "x"`; type-only statements load nothing. */
const FROM = /^[ \t]*(?:import|export)(?![\w$])(?!\s+type\s+[\w${*])[^'";]*?\bfrom\s*["']([^"']+)["']/gm;
const SPECIFIERS = [
  FROM,
  /^[ \t]*import\s*["']([^"']+)["']/gm,
  /(?<!typeof\s)\bimport\(\s*["'`]([^"'`$]+)["'`]/g,
  /\bvi\.(?:mock|doMock|importActual|importMock)\s*(?:<[^>]*>)?\(\s*["'`]([^"'`$]+)["'`]/g,
  /\bnew URL\(\s*["'`]([^"'`$]+)["'`]\s*,\s*import\.meta\.url/g,
];
const CSS_SPECIFIERS = [/@import\s+(?:url\(\s*)?["']([^"']+)["']/g, /\burl\(\s*["']?([^"')]+)/g];
/** A quoted path with an extension: how a test names a data file it reads. */
const LITERAL = /["'`]([^"'`$\s]*\.\w+(?:\?\w+)?)["'`]/g;
const DIRECTORY = /\bnew URL\(\s*["'`]([^"'`$]+\/)["'`]\s*,\s*import\.meta\.url/g;
/** Strings are matched too, so that `//` inside one is not read as a comment. */
const COMMENTS = /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

function walk(root: string, dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED.test(entry.name) ? [] : walk(root, path);
    return entry.isFile() ? [path] : [];
  });
}

/** The file a specifier written in `from` points to, among `files`. */
function resolve(files: Set<string>, from: string, specifier: string): string | undefined {
  const path = specifier.replace(/[?#].*$/, "");
  let base: string;
  if (path.startsWith("@/")) base = `ui/src/${path.slice(2)}`;
  // `./` and `../` keep a trailing slash through `join`: it would hide their index file.
  else if (path.startsWith(".")) base = posix.join(dirname(from), path).replace(/\/$/, "");
  else return undefined;
  return EXTENSIONS.map((extension) => base + extension).find((candidate) => files.has(candidate));
}

/**
 * Every file that imports or reads another, keyed by the file imported or read. `gone` (deleted files) are looked up
 * apart from `present`, so that `foo.ts` split into `foo/index.ts` does not hide the file that answers to `./foo` now.
 */
function importersOf(root: string, present: Set<string>, gone: Set<string>): Map<string, Set<string>> {
  const importers = new Map<string, Set<string>>();
  const link = (target: string | undefined, from: string) => {
    if (target === undefined || target === from) return;
    const set = importers.get(target) ?? new Set();
    importers.set(target, set.add(from));
  };

  for (const file of present) {
    const css = file.endsWith(".css");
    if (!(css || CODE.test(file))) continue;
    const text = readFileSync(join(root, file), "utf8").replace(COMMENTS, (_, string) => string ?? " ");

    for (const pattern of css ? CSS_SPECIFIERS : SPECIFIERS) {
      for (const [, specifier = ""] of text.matchAll(pattern)) {
        // CSS resolves a bare `x.css` next to the importing file.
        const relative = css && !/^[@/]/.test(specifier) ? `./${specifier}` : specifier;
        for (const files of [present, gone]) link(resolve(files, file, relative), file);
      }
    }
    if (css) continue;

    // Data files named by a plain string: from the file's folder, or from `ui/`, where Vitest runs.
    for (const [, literal = ""] of text.matchAll(LITERAL)) {
      for (const files of [present, gone]) {
        const target =
          resolve(files, file, /^[.@]/.test(literal) ? literal : `./${literal}`) ??
          (file.startsWith("ui/") ? resolve(files, "ui/package.json", `./${literal}`) : undefined);
        if (target !== undefined && !CODE.test(target)) link(target, file);
      }
    }
    // A folder read as a whole (`new URL("…/empty-states/", import.meta.url)`): each of its data files.
    for (const [, folder = ""] of text.matchAll(DIRECTORY)) {
      const prefix = posix.join(dirname(file), folder);
      for (const target of [...present, ...gone]) {
        if (target.startsWith(prefix) && !CODE.test(target)) link(target, file);
      }
    }
  }
  return importers;
}

/** `Foo.test.tsx`, `Foo.dom.test.tsx`: next to `Foo`. */
function sameStem(tests: string[], file: string): string[] {
  const stem = basename(file).replace(/\.\w+$/, "");
  return tests.filter((test) => {
    const name = basename(test).replace(TEST, "");
    // `Foo`, or `Foo` and one variant (`Foo.dom`).
    return dirname(test) === dirname(file) && [name, name.replace(/\.[\w-]+$/, "")].includes(stem);
  });
}

/** The tests of the nearest level that has some: the file's own, then its importers', one level up at a time. */
function nearestTests(tests: string[], importers: Map<string, Set<string>>, file: string): string[] {
  const seen = new Set([file]);
  let level = [file];
  while (level.length > 0) {
    const next: string[] = [];
    const found: string[] = [];
    for (const current of level) {
      found.push(...sameStem(tests, current));
      for (const importer of importers.get(current) ?? []) {
        if (TEST.test(importer)) found.push(importer);
        else if (!seen.has(importer)) {
          seen.add(importer);
          next.push(importer);
        }
      }
    }
    if (found.length > 0) return found;
    level = next;
  }
  return [];
}

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

function counted(label: string, count: number): string {
  return `${label} (${count} ${count === 1 ? "file" : "files"})`;
}

/**
 * The `bun test` step: a script's test sits next to it, `fixtures/x/` belongs to `x.test.ts`, and some files elsewhere
 * are read by a script test.
 */
function selectScripts(root: string, changed: ChangedFile[], leftToCi: string[]): Step[] {
  const selected: string[] = [];
  for (const { path, status } of changed) {
    const reader = READ_BY_SCRIPT_TESTS.get(path);
    if (reader && existsSync(join(root, reader))) selected.push(reader);
    if (!path.startsWith("scripts/")) continue;
    const fixture = /^(.*)\/fixtures\/([^/]+)\//.exec(path);
    let test: string;
    if (fixture) test = `${fixture[1]}/${fixture[2]}.test.ts`;
    else if (!TYPESCRIPT.test(path)) continue;
    else if (TEST.test(path)) {
      if (status !== "deleted") selected.push(path);
      continue;
    } else test = path.replace(TYPESCRIPT, ".test.ts");

    if (existsSync(join(root, test))) selected.push(test);
    else if (status !== "deleted") leftToCi.push(`${path}: no test found`);
  }
  const tests = sorted(selected);
  if (tests.length === 0) return [];
  // `./` makes Bun read an argument as a path rather than as a name filter.
  return [{ name: counted("scripts tests", tests.length), cmd: ["bun", "test", ...tests.map((test) => `./${test}`)] }];
}

function selectVitest(root: string, changed: ChangedFile[], leftToCi: string[]): Step[] {
  const owned = changed.filter(({ path }) => /^(ui|brand)\//.test(path) && !path.endsWith(".md"));
  if (owned.length === 0) return [];

  const present = new Set([...walk(root, "ui"), ...walk(root, "brand")]);
  const tests = [...present].filter((path) => path.startsWith("ui/") && TEST.test(path));
  // A deleted file stays a target of the imports that named it, so its importers' tests are still found.
  const gone = new Set(owned.map((file) => file.path).filter((path) => !present.has(path)));
  const importers = importersOf(root, present, gone);

  const selected = new Set<string>();
  for (const { path, status } of owned) {
    if (TEST.test(path)) {
      if (status !== "deleted" && tests.includes(path)) selected.add(path);
      continue;
    }
    const found = nearestTests(tests, importers, path);
    if (found.length === 0 && status !== "deleted") leftToCi.push(`${path}: no test found`);
    for (const test of found) selected.add(test);
  }
  if (owned.some(({ path }) => path.startsWith("ui/src/"))) {
    for (const guard of GUARDS) if (tests.includes(guard)) selected.add(guard);
  }
  // Without a file argument Vitest would run everything.
  if (selected.size === 0) return [];

  const inUi = (path: string) => path.slice("ui/".length);
  const args = sorted([...selected].map(inUi));
  // Vitest matches a file argument as a case-insensitive substring: leave out what it would pull in besides.
  const extra = sorted(tests.filter((test) => !selected.has(test)).map(inUi)).filter((test) =>
    args.some((arg) => test.toLowerCase().includes(arg.toLowerCase())),
  );
  return [
    {
      name: counted("ui tests", args.length),
      cmd: ["bunx", "vitest", "run", ...args, ...extra.flatMap((test) => ["--exclude", test])],
      cwd: "ui",
      env: { PERF_BUDGET_FACTOR: "5" },
    },
  ];
}

export function selectUi(root: string, changed: ChangedFile[]): Selection {
  const leftToCi: string[] = [];
  const typechecks = Object.entries(TYPECHECKS)
    .filter(([, inputs]) => changed.some(({ path }) => inputs.test(path)))
    .map(([workspace]) => ({ name: `${workspace} typecheck`, cmd: ["bun", "run", "--cwd", workspace, "typecheck"] }));
  const scripts = selectScripts(root, changed, leftToCi);
  const vitest = selectVitest(root, changed, leftToCi);
  return { steps: [...scripts, ...typechecks, ...vitest], leftToCi: sorted(leftToCi) };
}
