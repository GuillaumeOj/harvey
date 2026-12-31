import { afterAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { selectRust } from "./rust.ts";
import { cleanUp, deleted, modified, tree } from "./testing.ts";
import type { ChangedFile } from "./types.ts";

afterAll(cleanUp);

const TEST = "#[test]\nfn works() {}\n";
const manifest = (name: string, rest = "") => `[package]\nname = "${name}"\n[features]\nfake-platform = []\n${rest}`;
const dependsOn = (...names: string[]) =>
  `[dependencies]\n${names.map((name) => `${name} = { workspace = true }\n`).join("")}`;

/** A small workspace with the crate names the rules know. */
const ROOT = tree({
  "Cargo.toml": "[workspace]\n",
  "crates/harvey-db/Cargo.toml": manifest(
    "harvey-db",
    '[[bin]]\nname = "dev"\npath = "src/bin/dev.rs"\nrequired-features = ["migrate"]\n',
  ),
  "crates/harvey-db/migrations/0001_client.sql": "",
  "crates/harvey-db/migrations/0002_client_triggers.sql": "",
  "crates/harvey-db/migrations/CHECKSUMS": "",
  "crates/harvey-db/src/lib.rs": "",
  "crates/harvey-db/src/bin/dev.rs": TEST,
  "crates/harvey-db/tests/checksums.rs": 'dir.join("migrations")',
  "crates/harvey-db/tests/client_schema.rs": "",
  "crates/harvey-db/tests/dev_tool.rs": 'env!("CARGO_BIN_EXE_dev")',
  "crates/harvey-db/tests/migrate.rs": "",
  "crates/harvey-db/tests/migrate_gate.rs": "",
  "crates/harvey-db/tests/person_schema.rs": "",

  "crates/harvey-core/Cargo.toml": manifest(
    "harvey-core",
    `${dependsOn("harvey-db")}[[test]]\nname = "concurrency"\nrequired-features = ["harness"]\n`,
  ),
  "crates/harvey-core/src/lib.rs": TEST,
  "crates/harvey-core/src/contacts/mod.rs": "",
  "crates/harvey-core/src/contacts/client.rs": `mod tests { ${TEST} }`,
  "crates/harvey-core/src/contacts/client_types.rs": "",
  "crates/harvey-core/src/contacts/company.rs": "#[tokio::test(start_paused = true)]\nasync fn works() {}",
  "crates/harvey-core/src/dashboard/mod.rs": "",
  "crates/harvey-core/src/dashboard/repo.rs": "",
  "crates/harvey-core/src/dashboard/tests.rs": TEST,
  "crates/harvey-core/src/linked_data.rs": "",
  "crates/harvey-core/src/links.rs": "",
  "crates/harvey-core/src/lonely.rs": "",
  "crates/harvey-core/src/richtext/mod.rs": "",
  "crates/harvey-core/src/richtext/parse.rs": "",
  "crates/harvey-core/src/units.rs": "#[derive(specta::Type)]\nstruct Money;\nproptest! {}",
  "crates/harvey-core/tests/bin/writer.rs": "",
  "crates/harvey-core/tests/clients.rs": "mod common;\nuse harvey_core::contacts::X;",
  "crates/harvey-core/tests/client_service.rs": "",
  "crates/harvey-core/tests/common/mod.rs": "",
  "crates/harvey-core/tests/companies.rs": "  mod common;",
  "crates/harvey-core/tests/concurrency.rs": "use harvey_core::linked_data::X;",
  "crates/harvey-core/tests/concurrency/spawn.rs": "",
  "crates/harvey-core/tests/concurrency/t1.sql": "",
  "crates/harvey-core/tests/dependency_guard.rs": "",
  "crates/harvey-core/tests/fixtures/golden/a.md": "",
  "crates/harvey-core/tests/fixtures/seed.json": "",
  "crates/harvey-core/tests/reference.rs": 'include_str!("fixtures/seed.json")',
  "crates/harvey-core/tests/richtext.rs":
    'read("docs/sample.json"); dir.join("tests/fixtures/golden"); dir.join("../../ui/src/document.ts")',
  "crates/harvey-core/tests/richtext_props.rs": "",
  "crates/harvey-core/tests/schema_registries.rs":
    "use harvey_core::{\n    contacts::{A, links},\n    linked_data::B,\n};",

  "crates/harvey-app/Cargo.toml": manifest("harvey-app", dependsOn("harvey-core")),
  "crates/harvey-app/capabilities/main.json": "",
  "crates/harvey-app/src/lib.rs": "",
  "crates/harvey-app/src/capabilities.rs": `${TEST} join("capabilities")`,
  "crates/harvey-app/src/commands/mod.rs": `${TEST} join("../../ui/src/bindings.ts")`,
  "crates/harvey-app/src/commands/restore.rs": '#[path = "restore_tests.rs"]\nmod tests;',
  "crates/harvey-app/src/commands/restore_tests.rs": TEST,
  "crates/harvey-app/tests/window_guard.rs": "",
  "crates/harvey-app/swift/a.swift": "",

  // No library, no fake-platform feature.
  "crates/harvey-bench/Cargo.toml": '[package]\nname = "harvey-bench"\n[target.x.dependencies]\nharvey-core = "1"\n',
  "crates/harvey-bench/src/main.rs": "",
  "crates/harvey-bench/src/report.rs": TEST,
});

const CLIPPY = (name: string) => `cargo clippy -p ${name} --all-targets --all-features --locked -- -D warnings`;
const LIB = (name: string, ...filters: string[]) =>
  `cargo test -p ${name} --no-fail-fast --lib --features fake-platform --locked -- ${filters.join(" ")}`;
const TESTS = (name: string, ...targets: string[]) =>
  `cargo test -p ${name} --no-fail-fast ${targets.map((target) => `--test ${target}`).join(" ")} --features fake-platform --locked`;
const EXPORT_BINDINGS = `bun scripts/check-changed/unchanged.ts ui/src/bindings.ts -- ${LIB("harvey-app", "export_bindings")}`;
const WINDOW_GUARD = TESTS("harvey-app", "window_guard");
const CONCURRENCY = "cargo test -p harvey-core --no-fail-fast --test concurrency --features harness --locked";

function plan(changed: ChangedFile[]) {
  const { steps, leftToCi } = selectRust(ROOT, changed);
  return { commands: steps.map((step) => step.cmd.join(" ")), leftToCi };
}
const core = (path: string) => `crates/harvey-core/${path}`;
/** The commands for one changed file of harvey-core, after its clippy. */
function testsOf(path: string): string[] {
  const { commands } = plan(modified(core(path)));
  expect(commands[0]).toBe(CLIPPY("harvey-core"));
  return commands.slice(1);
}

describe("sources", () => {
  test.each([
    [
      "own unit tests, and targets named after the file, plural or prefix",
      "src/contacts/client.rs",
      [LIB("harvey-core", "contacts::client::"), TESTS("harvey-core", "client_service", "clients")],
    ],
    [
      "plural in -ies, and #[tokio::test]",
      "src/contacts/company.rs",
      [LIB("harvey-core", "contacts::company::"), TESTS("harvey-core", "companies")],
    ],
    [
      "a file named after a part of an entity",
      "src/contacts/client_types.rs",
      [TESTS("harvey-core", "client_service", "clients")],
    ],
    [
      "targets named after an enclosing module",
      "src/richtext/parse.rs",
      [TESTS("harvey-core", "richtext", "richtext_props")],
    ],
    [
      "targets that use the top-level module, never the harness",
      "src/linked_data.rs",
      [TESTS("harvey-core", "schema_registries")],
    ],
    ["mod.rs stands for its folder", "src/dashboard/mod.rs", [LIB("harvey-core", "dashboard::")]],
    ["the tests file of the enclosing module", "src/dashboard/repo.rs", [LIB("harvey-core", "dashboard::tests::")]],
    ["a file of unit tests", "src/dashboard/tests.rs", [LIB("harvey-core", "dashboard::tests::")]],
    [
      "targets that use mod.rs's module",
      "src/contacts/mod.rs",
      [LIB("harvey-core", "contacts::"), TESTS("harvey-core", "clients", "schema_registries")],
    ],
  ])("%s", (_, path, expected) => {
    expect(testsOf(path)).toEqual(expected);
  });

  test.each(["src/lib.rs", "src/lonely.rs", "src/links.rs", "build.rs", "examples/demo.rs"])(
    "%s has no test: clippy only, and left to CI",
    (path) => {
      expect(testsOf(path)).toEqual([]);
      expect(plan(modified(core(path))).leftToCi).toContain(`${core(path)}: no test found`);
    },
  );

  test("a module with another name than its file (#[path])", () => {
    const { commands } = plan(modified("crates/harvey-app/src/commands/restore_tests.rs"));
    expect(commands).toContain(LIB("harvey-app", "commands::restore::tests::"));
  });

  test("macOS-only code, which fake-platform leaves out: no unit test that would match nothing, and left to CI", () => {
    const gate = '#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]\n';
    const root = tree({
      "crates/mac/Cargo.toml": manifest("mac"),
      "crates/mac/src/lib.rs": "mod disk;\nmod open;\n",
      "crates/mac/src/disk/mod.rs": `${gate}mod macos;\nmod name;\n`,
      "crates/mac/src/disk/macos.rs": "mod inner;\n",
      "crates/mac/src/disk/macos/inner.rs": TEST,
      "crates/mac/src/disk/name.rs": TEST,
      "crates/mac/src/open.rs": `${gate}mod real {\n    #[test]\n    fn opens() {}\n}\n`,
    });
    const select = (path: string) => {
      const { steps, leftToCi } = selectRust(root, modified(path));
      return { commands: steps.map((step) => step.cmd.join(" ")), leftToCi };
    };
    const macosOnly = (path: string) => `${path}: its macOS-only code (not built with fake-platform)`;

    for (const path of ["crates/mac/src/disk/macos.rs", "crates/mac/src/disk/macos/inner.rs"]) {
      expect(select(path)).toEqual({ commands: [CLIPPY("mac")], leftToCi: [macosOnly(path)] });
    }
    const open = "crates/mac/src/open.rs";
    expect(select(open)).toEqual({
      commands: [CLIPPY("mac")],
      leftToCi: [macosOnly(open), `${open}: no test found`],
    });
    expect(select("crates/mac/src/disk/name.rs")).toEqual({
      commands: [CLIPPY("mac"), LIB("mac", "disk::name::")],
      leftToCi: [],
    });
  });

  test("a binary: its own tests with its required features, and the targets that run it", () => {
    expect(plan(modified("crates/harvey-db/src/bin/dev.rs")).commands).toEqual([
      CLIPPY("harvey-db"),
      "cargo test -p harvey-db --no-fail-fast --bin dev --features fake-platform,migrate --locked",
      TESTS("harvey-db", "dev_tool"),
    ]);
  });

  test("a crate without a library never gets --lib, nor a feature it lacks", () => {
    expect(plan(modified("crates/harvey-bench/src/report.rs")).commands).toEqual([
      CLIPPY("harvey-bench"),
      "cargo test -p harvey-bench --no-fail-fast --bin harvey-bench --locked -- report::",
    ]);
  });

  test.each([
    ['name = "tool"\npath = "src/main.rs"', "tool"],
    ['name = "solo"', "solo"],
  ])("without a library, unit tests run in the binary of main.rs: [[bin]] %p", (bin, name) => {
    const root = tree({
      "crates/solo/Cargo.toml": `[package]\nname = "solo"\n[[bin]]\n${bin}\n`,
      "crates/solo/src/main.rs": "mod part;",
      "crates/solo/src/part.rs": TEST,
    });
    expect(selectRust(root, modified("crates/solo/src/part.rs")).steps.at(-1)?.cmd.join(" ")).toBe(
      `cargo test -p solo --no-fail-fast --bin ${name} --locked -- part::`,
    );
  });

  test("a [[bin]] without path keeps its required features", () => {
    const root = tree({
      "crates/solo/Cargo.toml": manifest("solo", '[[bin]]\nname = "solo"\nrequired-features = ["extra"]\n'),
      "crates/solo/src/main.rs": TEST,
    });
    expect(selectRust(root, modified("crates/solo/src/main.rs")).steps.at(-1)?.cmd.join(" ")).toContain(
      "--bin solo --features fake-platform,extra",
    );
  });

  test("a declared test target whose file is gone does not stop the plan", () => {
    const root = tree({
      "crates/solo/Cargo.toml": manifest("solo", '[[test]]\nname = "gone"\n'),
      "crates/solo/src/lib.rs": "",
      "crates/solo/src/part.rs": TEST,
    });
    const { steps } = selectRust(root, modified("crates/solo/src/part.rs", "crates/solo/tests/common/mod.rs"));
    expect(steps.map((step) => step.name)).toEqual(["clippy solo", "solo unit tests"]);
  });

  test("a deleted source: clippy only", () => {
    expect(plan(deleted(core("src/contacts/gone.rs"))).commands).toEqual([CLIPPY("harvey-core")]);
    expect(plan(deleted(core("src/contacts/gone.rs"))).leftToCi).toEqual([
      "crates that depend on harvey-core: harvey-app, harvey-bench",
    ]);
  });
});

describe("files under tests/", () => {
  test.each([
    ["tests/clients.rs", [TESTS("harvey-core", "clients")]],
    ["tests/common/mod.rs", [TESTS("harvey-core", "clients", "companies")]],
    ["tests/concurrency.rs", [CONCURRENCY]],
    ["tests/concurrency/spawn.rs", [CONCURRENCY]],
    ["tests/bin/writer.rs", [CONCURRENCY]],
  ])("%s", (path, expected) => {
    expect(testsOf(path)).toEqual(expected);
    // Nothing depends on test code.
    expect(plan(modified(core(path))).leftToCi).toEqual([]);
  });

  test("a file name that is no module name does not break the plan", () => {
    const path = core("tests/a(.json");
    expect(plan(modified(path))).toEqual({ commands: [], leftToCi: [`${path}: no test found`] });
  });

  test("a deleted target is not run, a deleted helper runs the targets that declare it", () => {
    expect(plan(deleted(core("tests/gone.rs")))).toEqual({ commands: [CLIPPY("harvey-core")], leftToCi: [] });
    expect(plan(deleted(core("tests/common/gone.rs"))).commands).toEqual([
      CLIPPY("harvey-core"),
      TESTS("harvey-core", "clients", "companies"),
    ]);
  });
});

describe("extra triggers", () => {
  test.each(["0001_client.sql", "0002_client_triggers.sql"])("migration %s", (name) => {
    expect(plan(modified(`crates/harvey-db/migrations/${name}`))).toEqual({
      commands: [
        TESTS("harvey-core", "schema_registries"),
        TESTS("harvey-db", "checksums", "client_schema", "migrate"),
      ],
      leftToCi: ["crates that depend on harvey-db: harvey-app, harvey-bench, harvey-core"],
    });
  });

  test("a crate's Cargo.toml", () => {
    expect(plan(modified("crates/harvey-bench/Cargo.toml"))).toEqual({
      commands: [CLIPPY("harvey-bench"), TESTS("harvey-core", "dependency_guard"), TESTS("harvey-db", "migrate_gate")],
      leftToCi: [],
    });
  });

  test("the root Cargo.toml: the guards, never the workspace", () => {
    expect(plan(modified("Cargo.toml"))).toEqual({
      commands: [TESTS("harvey-core", "dependency_guard"), TESTS("harvey-db", "migrate_gate")],
      leftToCi: ["Cargo.toml: its effect on every crate"],
    });
  });

  test("a source of harvey-app: window_guard", () => {
    expect(plan(modified("crates/harvey-app/src/capabilities.rs")).commands).toEqual([
      CLIPPY("harvey-app"),
      LIB("harvey-app", "capabilities::"),
      WINDOW_GUARD,
    ]);
  });

  test("a command: the bindings, before unit tests that could rewrite them", () => {
    expect(plan(modified("crates/harvey-app/src/commands/mod.rs")).commands).toEqual([
      CLIPPY("harvey-app"),
      EXPORT_BINDINGS,
      LIB("harvey-app", "commands::"),
      WINDOW_GUARD,
    ]);
  });

  test("a type exported through specta, in any crate: the bindings", () => {
    expect(testsOf("src/units.rs")).toEqual([EXPORT_BINDINGS, LIB("harvey-core", "units::")]);
  });

  test("the generated bindings alone run nothing", () => {
    expect(plan(modified("ui/src/bindings.ts"))).toEqual({
      commands: [],
      leftToCi: ["ui/src/bindings.ts: generated, not compared with the Rust commands"],
    });
  });

  test.each([
    ["crates/harvey-app/capabilities/main.json", [LIB("harvey-app", "capabilities::")]],
    ["crates/harvey-core/tests/fixtures/golden/a.md", [TESTS("harvey-core", "richtext")]],
    ["crates/harvey-core/tests/fixtures/seed.json", [TESTS("harvey-core", "reference")]],
    ["crates/harvey-core/tests/concurrency/t1.sql", [CONCURRENCY]],
    ["crates/harvey-db/migrations/CHECKSUMS", [TESTS("harvey-db", "checksums")]],
    ["docs/sample.json", [TESTS("harvey-core", "richtext")]],
    ["ui/src/document.ts", [TESTS("harvey-core", "richtext")]],
  ])("%s, read by tests", (path, expected) => {
    expect(plan(modified(path))).toEqual({ commands: expected, leftToCi: [] });
    expect(plan(deleted(path)).commands).toEqual(expected);
  });

  test("a file of a crate that no test reads is left to CI", () => {
    expect(plan(modified("crates/harvey-app/swift/a.swift"))).toEqual({
      commands: [],
      leftToCi: ["crates/harvey-app/swift/a.swift: no test found"],
    });
  });
});

test("paths of others are ignored", () => {
  expect(plan(modified("ui/src/a.tsx", "docs/a.md", "crates/README.md", "scripts/a.ts"))).toEqual({
    commands: [],
    leftToCi: [],
  });
  expect(selectRust(tree({}), modified("crates/gone/src/lib.rs"))).toEqual({ steps: [], leftToCi: [] });
});

test("several files: one step per crate and kind, sorted; checked crates are not left to CI", () => {
  const files = modified(
    core("tests/companies.rs"),
    core("src/richtext/parse.rs"),
    core("src/contacts/company.rs"),
    core("src/contacts/client.rs"),
    "crates/harvey-app/src/capabilities.rs",
  );
  const expected = {
    commands: [
      CLIPPY("harvey-app"),
      CLIPPY("harvey-core"),
      LIB("harvey-app", "capabilities::"),
      WINDOW_GUARD,
      LIB("harvey-core", "contacts::client::", "contacts::company::"),
      TESTS("harvey-core", "client_service", "clients", "companies", "richtext", "richtext_props"),
    ],
    leftToCi: ["crates that depend on harvey-app, harvey-core: harvey-bench"],
  };
  expect(plan(files)).toEqual(expected);
  expect(plan(files.toReversed())).toEqual(expected);
});

/** The rules name crates and targets of this repository: a rename there must fail here. */
describe("this repository", () => {
  const repo = resolve(import.meta.dir, "../..");
  const commands = (...paths: string[]) => selectRust(repo, modified(...paths)).steps.map((step) => step.cmd.join(" "));

  test("the targets of the extra triggers exist", () => {
    const all = commands(
      "Cargo.toml",
      "crates/harvey-app/src/commands/mod.rs",
      "crates/harvey-core/tests/concurrency.rs",
      "crates/harvey-db/migrations/0001_base.sql",
    ).join("\n");
    for (const target of ["dependency_guard", "migrate_gate", "window_guard", "checksums", "migrate", "base_schema"]) {
      expect(all).toMatch(new RegExp(`--test ${target}\\b`));
    }
    expect(all).toContain("--test schema_registries ");
    expect(all).toContain(EXPORT_BINDINGS);
    expect(all).toContain("--test concurrency --features concurrency-harness --locked");
    expect(all).not.toContain("--workspace");
  });

  test("the data files of the spec have readers", () => {
    expect(commands("docs/export-format.md")).toEqual([TESTS("harvey-core", "export")]);
    expect(commands("ui/src/lib/richtext/document.ts")).toEqual([TESTS("harvey-core", "richtext_types")]);
    expect(commands("crates/harvey-app/tauri.conf.json").at(-1)).toBe(TESTS("harvey-app", "window_config"));
  });
});
