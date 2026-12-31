// Rust checks of the changed files: clippy and the nearest tests, crate by crate. Never `--workspace`.
// Contract: .orchestrator/features/run-targeted-tests-locally/spec.md (« Rust »).

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import type { ChangedFile, Selection, Step } from "./types.ts";

const { dirname, join, normalize } = posix;

const APP = "harvey-app";
const CORE = "harvey-core";
const DB = "harvey-db";
const BINDINGS = "ui/src/bindings.ts";
const MIGRATION = /^crates\/harvey-db\/migrations\/\d+_(\w+)\.sql$/;
/** Files that change how every crate builds: too wide for a local run. */
const BUILD_FILES = ["Cargo.toml", "Cargo.lock", "rust-toolchain.toml", ".cargo/config.toml"];

const MOD = String.raw`(?:pub(?:\([^)]*\))? )?mod `;
/** `#[path = "restore_tests.rs"] mod tests;`: the module has another name than its file. */
const PATH_MOD = new RegExp(String.raw`#\[path = "([^"]+)"\]\s*${MOD}(\w+);`, "g");
const HAS_TEST = /#\[(?:\w+::)*test\b|\bproptest!/;
/** Real macOS code. Every command here turns `fake-platform` on, which leaves it out: only CI's macOS job builds it. */
const MACOS_ONLY = String.raw`#\[cfg\(all\(target_os = "macos", not\(feature = "fake-platform"\)\)\)\]`;
const MACOS_ONLY_FILE = new RegExp(String.raw`${MACOS_ONLY}\s*${MOD}(\w+);`, "g");
const MACOS_ONLY_BLOCK = new RegExp(String.raw`${MACOS_ONLY}\s*${MOD}\w+ \{[\s\S]*?\n\}`, "g");
const DEPENDENCY_TABLES = ["dependencies", "dev-dependencies", "build-dependencies"];

/** An integration test target or a binary. */
interface Target {
  name: string;
  path: string;
  /** `required-features`. Such a target only runs when its own files change. */
  features: string[];
}

interface Crate {
  name: string;
  /** Relative to the root, e.g. `crates/harvey-core`. */
  dir: string;
  /** The crate name in Rust paths; undefined without a library target. */
  lib: string | undefined;
  tests: Target[];
  bins: Target[];
  /** Source file -> module path (`contacts::client`). No entry for lib.rs and for the roots of binaries. */
  modules: Map<string, string>;
  /** Source files that `fake-platform` leaves out. */
  macosOnly: Set<string>;
  features: string[];
  dependencies: Set<string>;
}

/** What to run in one crate. */
interface Plan {
  crate: Crate;
  clippy: boolean;
  /** Module paths, as filters of the unit tests. */
  units: Set<string>;
  bins: Set<Target>;
  tests: Set<Target>;
}

type Table = Record<string, unknown>;
type Read = (path: string) => string;
/** A crate and one of its files. */
type Reader = [Crate, string];
type Readers = Map<string, Set<Reader>>;

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1);
const table = (value: unknown) => (value ?? {}) as Table;
/** `parent` is undefined for a module of the crate root. */
const childModule = (parent: string | undefined, name: string) => (parent ? `${parent}::${name}` : name);

// ---------------------------------------------------------------------------------------------------------------------
// The crates on disk
// ---------------------------------------------------------------------------------------------------------------------

/** Every `.rs` file under `dir`, relative to the root. */
function rustFiles(root: string, dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".rs"))
    .map((path) => join(dir, path))
    .sort();
}

/**
 * The targets cargo finds by itself under `dir` (`<name>.rs`, `<name>/main.rs`), merged with the declared ones.
 * `fallback` is the file of a declared target that has no `path` and was not found under `dir`.
 */
function targets(
  root: string,
  crateDir: string,
  dir: string,
  declared: unknown,
  fallback = (name: string) => `${dir}/${name}.rs`,
): Target[] {
  const folder = join(crateDir, dir);
  const found = new Map<string, Target>();
  for (const path of rustFiles(root, folder)) {
    const name = /^([^/]+)(?:\.rs|\/main\.rs)$/.exec(path.slice(folder.length + 1))?.[1];
    if (name) found.set(name, { name, path, features: [] });
  }
  for (const entry of (declared ?? []) as Table[]) {
    const name = String(entry.name);
    const path = entry.path
      ? join(crateDir, String(entry.path))
      : (found.get(name)?.path ?? join(crateDir, fallback(name)));
    found.set(name, { name, path, features: (entry["required-features"] ?? []) as string[] });
  }
  return [...found.values()].sort(byName);
}

function modulePaths(crateDir: string, files: string[], roots: Set<string>, read: Read): Map<string, string> {
  const modules = new Map<string, string>();
  for (const path of files) {
    if (roots.has(path)) continue;
    const parts = path.slice(crateDir.length + "/src/".length, -".rs".length).split("/");
    if (parts.at(-1) === "mod") parts.pop();
    modules.set(path, parts.join("::"));
  }
  for (const path of files) {
    for (const [, file, name] of read(path).matchAll(PATH_MOD)) {
      const target = join(dirname(path), file as string);
      if (modules.has(target)) modules.set(target, childModule(modules.get(path), name as string));
    }
  }
  return modules;
}

/** The files of the modules declared with `MACOS_ONLY`, and of the modules inside them. */
function macosOnlyFiles(sources: string[], modules: Map<string, string>, read: Read): Set<string> {
  const gated: string[] = [];
  for (const path of sources) {
    for (const [, name] of read(path).matchAll(MACOS_ONLY_FILE)) {
      gated.push(childModule(modules.get(path), name as string));
    }
  }
  const files = [...modules].filter(([, module]) => gated.some((name) => `${module}::`.startsWith(`${name}::`)));
  return new Set(files.map(([path]) => path));
}

function loadCrate(root: string, dir: string, read: Read): Crate {
  const manifest = Bun.TOML.parse(read(join(dir, "Cargo.toml"))) as Table;
  const name = String(table(manifest.package).name);
  const sources = rustFiles(root, join(dir, "src"));
  const libPath = join(dir, String(table(manifest.lib).path ?? "src/lib.rs"));
  const mainPath = join(dir, "src/main.rs");

  // A `[[bin]]` named after the package, without `path`, is src/main.rs.
  const binFile = (bin: string) => (bin === name && sources.includes(mainPath) ? "src/main.rs" : `src/bin/${bin}.rs`);
  const bins = targets(root, dir, "src/bin", manifest.bin, binFile);
  if (sources.includes(mainPath) && !bins.some((bin) => bin.path === mainPath)) {
    bins.push({ name, path: mainPath, features: [] });
  }
  const dependencies = new Set<string>();
  for (const owner of [manifest, ...Object.values(table(manifest.target)).map(table)]) {
    for (const key of DEPENDENCY_TABLES) for (const dep of Object.keys(table(owner[key]))) dependencies.add(dep);
  }
  const modules = modulePaths(dir, sources, new Set([libPath, ...bins.map((bin) => bin.path)]), read);
  return {
    name,
    dir,
    lib: sources.includes(libPath) ? String(table(manifest.lib).name ?? name.replaceAll("-", "_")) : undefined,
    tests: targets(root, dir, "tests", manifest.test),
    bins: bins.sort(byName),
    modules,
    macosOnly: macosOnlyFiles(sources, modules, read),
    features: Object.keys(table(manifest.features)),
    dependencies,
  };
}

function loadCrates(root: string, read: Read): Crate[] {
  if (!existsSync(join(root, "crates"))) return [];
  return readdirSync(join(root, "crates"))
    .map((entry) => join("crates", entry))
    .filter((dir) => existsSync(join(root, dir, "Cargo.toml")))
    .map((dir) => loadCrate(root, dir, read))
    .sort(byName);
}

// ---------------------------------------------------------------------------------------------------------------------
// Finding the nearest tests
// ---------------------------------------------------------------------------------------------------------------------

/** `client` -> client, clients; `companies` -> companies, companiess, companie, company. Wrong forms match nothing. */
function numberForms(name: string): string[] {
  return [name, `${name}s`, name.replace(/y$/, "ies"), name.replace(/ies$/, "y"), name.replace(/s$/, "")];
}

/** Targets named after `name`: `clients` and `client_service` for `client`. */
function namedAfter(name: string, tests: Target[]): Target[] {
  return tests.filter((test) =>
    numberForms(name).some((form) => test.name === form || test.name.startsWith(`${form}_`)),
  );
}

/** The schema tests of the entity `migration` starts with: `clients_schema` for `client_triggers`. */
function schemaTests(migration: string, tests: Target[]): Target[] {
  return tests.filter(({ name }) => {
    const entity = /^(\w+)_schema$/.exec(name)?.[1];
    return entity !== undefined && numberForms(entity).some((form) => `${migration}_`.startsWith(`${form}_`));
  });
}

/** The first segment of each path of `lib` in `source`: `a` and `b` for `lib::a::X` and `use lib::{a::X, b}`. */
function topLevelNames(source: string, lib: string): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(new RegExp(`\\b${lib}::(?:(\\w+)|\\{)`, "g"))) {
    if (match[1]) {
      names.add(match[1]);
      continue;
    }
    let depth = 1;
    let entry = "";
    for (let i = match.index + match[0].length; i < source.length && depth > 0; i++) {
      const char = source[i] as string;
      if (char === "{") depth++;
      if (char === "}") depth--;
      if (depth === 0 || (depth === 1 && char === ",")) {
        const name = /^\s*(\w+)/.exec(entry)?.[1];
        if (name) names.add(name);
        entry = "";
      } else {
        entry += char;
      }
    }
  }
  return names;
}

/** True when the source file `path` has a unit test that `fake-platform` builds. */
function hasUnitTest(crate: Crate, path: string, read: Read): boolean {
  return !crate.macosOnly.has(path) && HAS_TEST.test(read(path).replaceAll(MACOS_ONLY_BLOCK, ""));
}

/** Unit tests of the module `module`: its own (or its children's), else the `tests` file of the nearest parent. */
function unitFilter(crate: Crate, module: string, read: Read): string | undefined {
  const files = [...crate.modules];
  const hasTests = (name: string) =>
    files.some(([file, other]) => (other === name || other.startsWith(`${name}::`)) && hasUnitTest(crate, file, read));

  if (hasTests(module)) return module;
  const parents = module.split("::");
  while (parents.length > 1) {
    parents.pop();
    const tests = [...parents, "tests"].join("::");
    if (hasTests(tests)) return tests;
  }
  return undefined;
}

/** `client_service` -> client_service, client: a file named after a part of an entity belongs to its tests. */
function leadingWords(stem: string): string[] {
  const words = stem.split("_");
  return words.map((_, i) => words.slice(0, words.length - i).join("_"));
}

/** Integration tests of the module `module`: by its name, by an enclosing module's, by the modules they use. */
function integrationTests(crate: Crate, module: string, read: Read): Target[] {
  const tests = crate.tests.filter((test) => test.features.length === 0);
  const segments = module.split("::");
  const stem = segments.at(-1) as string;
  // A module of unit tests is a test itself.
  if (/(^|_)tests$/.test(stem)) return [];
  for (const name of [...leadingWords(stem), ...segments.slice(0, -1).reverse()]) {
    const named = namedAfter(name, tests);
    if (named.length > 0) return named;
  }
  const { lib } = crate;
  if (!lib) return [];
  return tests.filter((test) => topLevelNames(read(test.path), lib).has(segments[0] as string));
}

/** The targets a file under `tests/` belongs to: itself, or those that declare its folder or file (`mod common;`). */
function owningTests(crate: Crate, path: string, read: Read): Target[] {
  const own = crate.tests.filter((test) => test.path === path);
  if (own.length > 0) return own;
  const helper = (path.slice(`${crate.dir}/tests/`.length).split("/")[0] as string).replace(/\.rs$/, "");
  // tests/bin/ holds the writer process of the concurrency harness.
  const owner = helper === "bin" ? "concurrency" : helper;
  // Only an identifier can be a module; `a(.json` must not reach the pattern.
  const declares = /^\w+$/.test(owner) ? new RegExp(String.raw`^\s*${MOD}${owner};`, "m") : undefined;
  return crate.tests.filter((test) => test.name === owner || declares?.test(read(test.path)));
}

/**
 * Path (file or folder) -> the Rust files that name it in a string, resolved from the crate, the file and the root:
 * `include_str!("../tauri.conf.json")`, `join("tests/fixtures/richtext")`, `read("docs/adr/…/sample.json")`.
 */
function dataReaders(root: string, crates: Crate[], read: Read): Readers {
  const readers: Readers = new Map();
  for (const crate of crates) {
    const parents = [".", "crates", crate.dir, `${crate.dir}/src`, `${crate.dir}/tests`];
    for (const file of [...crate.modules.keys(), ...rustFiles(root, `${crate.dir}/tests`)]) {
      const reader: Reader = [crate, file];
      for (const [, literal] of read(file).matchAll(/"([\w./-]+)"/g)) {
        const name = (literal as string).replace(/^\/+/, "");
        const paths = [join(crate.dir, name), join(dirname(file), name)];
        if (name.includes("/")) paths.push(normalize(name));
        for (const path of new Set(paths.map((found) => found.replace(/\/$/, "")))) {
          if (path.startsWith("..") || parents.includes(path)) continue;
          readers.set(path, (readers.get(path) ?? new Set()).add(reader));
        }
      }
    }
  }
  return readers;
}

/** The readers of `path` or of a folder above it. */
function readersOf(readers: Readers, path: string): Reader[] {
  const found: Reader[] = [];
  for (let at = path; at !== "."; at = dirname(at)) found.push(...(readers.get(at) ?? []));
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------------------------------------------------

/** `cargo test` on some targets of one crate. */
function cargoTest(crate: Crate, selected: string[], features: string[], filters: string[] = []): string[] {
  return [
    // Without --no-fail-fast, cargo skips the targets that come after the first one that fails.
    ...["cargo", "test", "-p", crate.name, "--no-fail-fast", ...selected],
    ...(features.length > 0 ? ["--features", features.join(",")] : []),
    "--locked",
    ...(filters.length > 0 ? ["--", ...filters] : []),
  ];
}

const names = (list: { name: string }[]) =>
  list.length > 3 ? `${list.length} targets` : list.map((target) => target.name).join(", ");

function clippyStep({ name }: Crate): Step {
  const flags = ["--all-targets", "--all-features", "--locked", "--", "-D", "warnings"];
  return { name: `clippy ${name}`, cmd: ["cargo", "clippy", "-p", name, ...flags] };
}

function testSteps({ crate, units, bins, tests }: Plan): Step[] {
  const steps: Step[] = [];
  const fake = crate.features.includes("fake-platform") ? ["fake-platform"] : [];

  if (units.size > 0) {
    // The trailing `::` keeps `error` from matching every test with "error" in its name.
    const filters = [...units].sort().map((module) => `${module}::`);
    // Without a library, the modules belong to src/main.rs, whose binary a `[[bin]]` may rename.
    const main = crate.bins.find((bin) => bin.path === `${crate.dir}/src/main.rs`);
    const target = crate.lib ? ["--lib"] : ["--bin", main?.name ?? crate.name];
    steps.push({ name: `${crate.name} unit tests`, cmd: cargoTest(crate, target, fake, filters) });
  }
  if (bins.size > 0) {
    const list = [...bins].sort(byName);
    const features = [...new Set([...fake, ...list.flatMap((bin) => bin.features)])];
    const selected = list.flatMap((bin) => ["--bin", bin.name]);
    steps.push({ name: `${crate.name} binaries (${names(list)})`, cmd: cargoTest(crate, selected, features) });
  }
  const plain = [...tests].filter((test) => test.features.length === 0).sort(byName);
  if (plain.length > 0) {
    const selected = plain.flatMap((test) => ["--test", test.name]);
    steps.push({ name: `${crate.name} integration tests (${names(plain)})`, cmd: cargoTest(crate, selected, fake) });
  }
  // Built with their own features only, like the harness step of CI.
  for (const test of [...tests].filter(({ features }) => features.length > 0).sort(byName)) {
    const cmd = cargoTest(crate, ["--test", test.name], test.features);
    steps.push({ name: `${crate.name} ${test.name}`, cmd });
  }
  return steps;
}

function bindingsStep(app: Crate): Step {
  const cmd = cargoTest(app, ["--lib"], ["fake-platform"], ["export_bindings"]);
  return { name: "IPC bindings", cmd: ["bun", "scripts/check-changed/unchanged.ts", BINDINGS, "--", ...cmd] };
}

/** The crates that depend on one of `changed`, directly or not. */
function dependents(crates: Crate[], changed: Set<string>): string[] {
  const reached = new Set(changed);
  // The loop also visits the names added on the way.
  for (const dependency of reached) {
    for (const { name, dependencies } of crates) if (dependencies.has(dependency)) reached.add(name);
  }
  return [...reached].filter((name) => !changed.has(name));
}

export function selectRust(root: string, changed: ChangedFile[]): Selection {
  const texts = new Map<string, string>();
  const read: Read = (path) => {
    let text = texts.get(path);
    if (text === undefined) {
      text = existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : "";
      texts.set(path, text);
    }
    return text;
  };

  const crates = loadCrates(root, read);
  const plans = new Map<string, Plan>(
    crates.map((crate) => [crate.name, { crate, clippy: false, units: new Set(), bins: new Set(), tests: new Set() }]),
  );
  const planOf = (crate: Crate) => plans.get(crate.name) as Plan;
  const leftToCi = new Set<string>();
  /** Crates whose dependents may break. */
  const touched = new Set<string>();
  let bindings = false;
  let readers: Readers | undefined;

  /** False if there is nothing to add. */
  const addTests = (crate: Crate, tests: Target[]): boolean => {
    for (const test of tests) planOf(crate).tests.add(test);
    return tests.length > 0;
  };
  const addNamed = (crateName: string, ...wanted: string[]) => {
    const crate = plans.get(crateName)?.crate;
    if (crate)
      addTests(
        crate,
        crate.tests.filter(({ name }) => wanted.includes(name)),
      );
  };
  const noTest = (path: string) => leftToCi.add(`${path}: no test found`);

  /** A file under `src/`: its unit tests and its integration tests. False if it has none. */
  const addSource = (crate: Crate, path: string): boolean => {
    const plan = planOf(crate);
    const bin = crate.bins.find((target) => target.path === path);
    if (bin) {
      const runners = crate.tests.filter((test) => read(test.path).includes(`"CARGO_BIN_EXE_${bin.name}"`));
      const own = HAS_TEST.test(read(path));
      if (own) plan.bins.add(bin);
      return addTests(crate, runners) || own;
    }
    const module = crate.modules.get(path);
    if (module === undefined) return false;
    const unit = unitFilter(crate, module, read);
    if (unit) plan.units.add(unit);
    return addTests(crate, integrationTests(crate, module, read)) || unit !== undefined;
  };

  const addRustFile = (crate: Crate, { path, status }: ChangedFile) => {
    planOf(crate).clippy = true;
    if (path.startsWith(`${crate.dir}/tests/`)) {
      if (!addTests(crate, owningTests(crate, path, read)) && status !== "deleted") noTest(path);
      return;
    }
    const inSrc = path.startsWith(`${crate.dir}/src/`);
    if (inSrc || path === `${crate.dir}/build.rs`) touched.add(crate.name);
    if (inSrc) {
      if (crate.name === APP) addNamed(APP, "window_guard");
      if (path.startsWith(`crates/${APP}/src/commands/`) || /specta/.test(read(path))) bindings = true;
      const macosOnly = crate.macosOnly.has(path);
      if (macosOnly || new RegExp(MACOS_ONLY).test(read(path))) {
        leftToCi.add(`${path}: its macOS-only code (not built with fake-platform)`);
      }
      if (macosOnly) return;
    }
    if (status !== "deleted" && !(inSrc && addSource(crate, path))) noTest(path);
  };

  /** A file that is not Rust: the tests that read it. */
  const addDataFile = (path: string, crate: Crate | undefined) => {
    readers ??= dataReaders(root, crates, read);
    let found = false;
    for (const [owner, file] of readersOf(readers, path)) {
      if (file.startsWith(`${owner.dir}/tests/`)) {
        if (addTests(owner, owningTests(owner, file, read))) found = true;
      } else if (hasUnitTest(owner, file, read)) {
        planOf(owner).units.add(owner.modules.get(file) as string);
        found = true;
      }
    }
    // Test data next to its harness, e.g. tests/concurrency/migrations/.
    if (!found && crate && path.startsWith(`${crate.dir}/tests/`)) {
      found = addTests(crate, owningTests(crate, path, read));
    }
    // Docs, and the permission files tauri-build generates, need no test.
    if (!found && crate && !path.endsWith(".md") && !path.includes("/autogenerated/")) noTest(path);
  };

  for (const file of changed) {
    const { path } = file;
    const crate = crates.find(({ dir }) => path.startsWith(`${dir}/`));
    const migration = MIGRATION.exec(path)?.[1];

    if (BUILD_FILES.includes(path)) leftToCi.add(`${path}: its effect on every crate`);
    if (path === "Cargo.toml" || (crate && path === `${crate.dir}/Cargo.toml`)) {
      addNamed(CORE, "dependency_guard");
      addNamed(DB, "migrate_gate");
      if (crate) {
        planOf(crate).clippy = true;
        touched.add(crate.name);
      }
    } else if (migration) {
      addNamed(DB, "checksums", "migrate");
      // A migration is a file of harvey-db.
      if (crate) addTests(crate, schemaTests(migration, crate.tests));
      addNamed(CORE, "schema_registries");
      touched.add(DB);
    } else if (path.endsWith(".rs")) {
      if (crate) addRustFile(crate, file);
    } else if (path !== BINDINGS) {
      addDataFile(path, crate);
    }
  }

  const list = [...plans.values()];
  const steps = list.filter((plan) => plan.clippy).map((plan) => clippyStep(plan.crate));
  const app = plans.get(APP);
  if (bindings && app) {
    // Before harvey-app's unit tests: a filter such as `commands::` also runs `export_bindings`, and would hide the change.
    steps.push(bindingsStep(app.crate));
  } else if (changed.some(({ path }) => path === BINDINGS)) {
    leftToCi.add(`${BINDINGS}: generated, not compared with the Rust commands`);
  }
  steps.push(...list.flatMap(testSteps));

  const untested = dependents(crates, touched).filter((name) => !plans.get(name)?.clippy);
  if (untested.length > 0) {
    leftToCi.add(`crates that depend on ${[...touched].sort().join(", ")}: ${untested.sort().join(", ")}`);
  }
  return { steps, leftToCi: [...leftToCi].sort() };
}
