import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { commandLine, missingTool, runPlan } from "./check-changed/run.ts";
import { cleanUp, commitAll, git, repository, tree, write } from "./check-changed/testing.ts";
import type { Step } from "./check-changed/types.ts";
import { main } from "./check-changed.ts";

afterEach(cleanUp);

const UNCHANGED = resolve(import.meta.dir, "check-changed/unchanged.ts");
const bun = (code: string): string[] => [process.execPath, "-e", code];

function check(root: string, args: string[], cwd = root) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(
    args,
    root,
    cwd,
    (line) => out.push(line),
    (line) => err.push(line),
  );
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("command line", () => {
  test("no change: nothing to check, exit 0", () => {
    const { code, out } = check(repository({ a: "" }), []);
    expect(code).toBe(0);
    expect(out).toBe("check: 0 changed files since main\nnothing to check");
  });

  test("--dry-run prints the steps git's changed set selects, and runs nothing", () => {
    const root = repository({ "scripts/fmt.sh": "" });
    write(root, { "a.rs": "", "docs/a b.md": "" });
    const { code, out } = check(root, ["--dry-run"]);
    expect(code).toBe(0);
    expect(out).toBe(
      [
        "check: 2 changed files since main",
        "rustfmt (1 file)\n  scripts/fmt.sh a.rs",
        "markdownlint (1 file)\n  bunx markdownlint-cli2 --no-globs 'docs/a b.md'",
      ].join("\n"),
    );
  });

  test("the steps run lint first, then UI and scripts, then Rust, and so does what is left to CI", () => {
    const root = repository({
      "crates/a/Cargo.toml": '[package]\nname = "a"\n',
      "crates/a/src/lib.rs": "",
    });
    write(root, {
      "crates/a/src/orphan.rs": "",
      "scripts/x.ts": "",
      "scripts/x.test.ts": "",
      "scripts/untested.ts": "",
    });
    const { out } = check(root, ["--dry-run"]);
    const steps = ["rustfmt (", "biome (", "scripts tests (", "clippy a"].map((step) => out.indexOf(step));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    const left = ["scripts/untested.ts: no test found", "crates/a/src/orphan.rs: no test found"];
    expect(left.map((line) => out.indexOf(line))).not.toContain(-1);
    expect(out.indexOf(left[0] as string)).toBeLessThan(out.indexOf(left[1] as string));
  });

  test("--base changes the set", () => {
    const root = repository({ a: "" });
    write(root, { "a.md": "" });
    commitAll(root);
    expect(check(root, ["--dry-run"]).out).toContain("nothing to check");
    expect(check(root, ["--dry-run", "--base", "HEAD~1"]).out).toContain("--no-globs a.md");
  });

  test("file arguments replace the git set, relative to the current folder", () => {
    const root = repository({ "docs/a.md": "", "docs/gone.md": "", "Cargo.toml": "" });
    write(root, { "other.md": "" });
    git(root, "rm", "-q", "--cached", "docs/a.md");
    const { out } = check(root, ["--dry-run", "a.md", "./a.md"], join(root, "docs"));
    expect(out).toBe("markdownlint (1 file)\n  bunx markdownlint-cli2 --no-globs docs/a.md");
  });

  test("`bun run check` starts at the root: file arguments still follow the folder it was typed in", () => {
    // An outer `bun run` would pass its own folder on.
    const { npm_config_local_prefix: _, ...env } = process.env;
    const { stdout } = Bun.spawnSync([process.execPath, "run", "check", "--dry-run", "types.ts"], {
      cwd: resolve(import.meta.dir, "check-changed"),
      env,
    });
    expect(stdout.toString()).toContain(" scripts/check-changed/types.ts\n");
  });

  test("a file argument that is gone from the disk is a deleted file", () => {
    const root = repository({ "a.md": "", "Cargo.toml": "" });
    git(root, "rm", "-q", "--cached", "a.md", "Cargo.toml");
    Bun.spawnSync(["rm", "a.md", "Cargo.toml"], { cwd: root });
    expect(check(root, ["--dry-run", "a.md", "Cargo.toml"]).out).toStartWith("deps-exact\n");
  });

  test.each([
    [["--nope"], "check: unknown option: --nope"],
    [["--base"], "check: --base needs a ref"],
    [["--base", "nope"], "check: unknown base: nope"],
    [["--base", "main", "a.md"], "check: --base and files exclude each other"],
    [["missing.md"], "check: no such file: missing.md"],
    [["a.md/x"], "check: no such file: a.md/x"],
    [["dir"], "check: not a file: dir"],
    [["../a.md"], "check: not a file of this repository: ../a.md"],
  ])("%p is a usage error, exit 2", (args, message) => {
    const { code, err } = check(repository({ "a.md": "", "dir/a": "" }), args);
    expect(code).toBe(2);
    expect(err).toStartWith(message);
  });

  test("--help", () => {
    expect(check("/unused", ["--help"])).toMatchObject({ code: 0, out: expect.stringContaining("usage: ") });
  });

  test("a missing tool fails with the setup command", () => {
    const { code, out } = check(repository({ "a.md": "" }), ["a.md"]);
    expect(code).toBe(1);
    expect(out).toContain("markdownlint-cli2 not found; run `bun install --frozen-lockfile`");
  });
});

describe("runner", () => {
  function run(root: string, steps: Step[], leftToCi: string[] = []) {
    const lines: string[] = [];
    const code = runPlan(root, { steps, leftToCi }, (line) => lines.push(line));
    return {
      code,
      summary: lines
        .join("\n")
        .split("\nSummary: ")[1]
        ?.replace(/\d+\.\d+s/g, "0.0s"),
    };
  }

  test("every step runs, even after a failure, in its folder and environment", () => {
    const root = tree({ "ui/a": "" });
    const { code, summary } = run(
      root,
      [
        { name: "first", cmd: bun("process.exit(3)") },
        { name: "second", cmd: bun('await Bun.write("out", process.env.FACTOR)'), cwd: "ui", env: { FACTOR: "5" } },
        { name: "third", cmd: ["no-such-tool"] },
      ],
      ["a: no test found"],
    );
    expect(code).toBe(1);
    expect(readFileSync(join(root, "ui/out"), "utf8")).toBe("5");
    expect(summary).toBe(
      [
        "3 steps, 2 failed",
        "  FAIL first 0.0s (exit 3)",
        "  ok   second 0.0s",
        "  FAIL third 0.0s (no-such-tool not found (see docs/dev-setup.md))",
        "Left to CI:",
        "  - a: no test found",
      ].join("\n"),
    );
  });

  test("all steps pass: exit 0", () => {
    const { code, summary } = run(tree({}), [{ name: "one", cmd: bun("0") }]);
    expect({ code, summary }).toEqual({ code: 0, summary: "1 step, 0 failed\n  ok   one 0.0s" });
  });

  test("a step killed by a signal, or that cannot start, fails", () => {
    const root = tree({ "tool.sh": "" });
    chmodSync(join(root, "tool.sh"), 0o644);
    const { code, summary } = run(root, [
      { name: "killed", cmd: bun('process.kill(process.pid, "SIGKILL")') },
      { name: "not executable", cmd: ["./tool.sh"] },
    ]);
    expect(code).toBe(1);
    expect(summary).toStartWith("2 steps, 2 failed\n  FAIL killed 0.0s (killed by SIGKILL)");
  });

  test("missing tools: bunx packages, package scripts and wrappers", () => {
    const missing = (root: string, cmd: string[], cwd?: string) =>
      missingTool(root, { name: "", cmd, ...(cwd && { cwd }) });
    const empty = tree({});
    expect(missing(empty, ["bunx", "vitest"], "ui")).toContain("run `bun install");
    expect(missing(empty, ["bun", "run", "--cwd", "ui", "typecheck"])).toContain("run `bun install");
    expect(missing(empty, ["bun", "test", "a.test.ts"])).toBeUndefined();
    expect(missing(empty, ["scripts/fmt.sh"])).toBe("scripts/fmt.sh not found");
    const ready = tree({ "ui/node_modules/.bin/vitest": "", "node_modules/.bin/biome": "", "scripts/fmt.sh": "" });
    expect(missing(ready, ["bunx", "vitest"], "ui")).toBeUndefined();
    expect(missing(ready, ["bunx", "biome"])).toBeUndefined();
    expect(missing(ready, ["bun", "run", "--cwd", "ui", "typecheck"])).toBeUndefined();
    expect(missing(ready, ["scripts/fmt.sh"])).toBeUndefined();
  });

  test("printed commands can be pasted", () => {
    expect(commandLine({ name: "", cmd: ["bunx", "vitest", "it's"], cwd: "ui", env: { A: "5" } })).toBe(
      `(cd ui && A=5 bunx vitest 'it'\\''s')`,
    );
  });
});

describe("unchanged.ts", () => {
  function unchanged(root: string, ...args: string[]) {
    const proc = Bun.spawnSync([process.execPath, UNCHANGED, ...args], { cwd: root });
    return { code: proc.exitCode, err: proc.stderr.toString() };
  }

  test("fails only when the command changes the file, not when the branch did", () => {
    const root = repository({ "bindings.ts": "committed" });
    write(root, { "bindings.ts": "fresh" });
    const regenerate = ["bindings.ts", "--", ...bun('await Bun.write("bindings.ts", "fresh")')];
    expect(unchanged(root, ...regenerate).code).toBe(0);

    write(root, { "bindings.ts": "stale" });
    const { code, err } = unchanged(root, ...regenerate);
    expect(code).toBe(1);
    expect(err).toContain("bindings.ts was out of date");
    // The file is now right: the next run passes.
    expect(unchanged(root, ...regenerate).code).toBe(0);
  });

  test("a command that changes the file and then fails still says the file was out of date", () => {
    const root = tree({ "bindings.ts": "stale" });
    const code = 'await Bun.write("bindings.ts", "fresh"); process.exit(7)';
    const result = unchanged(root, "bindings.ts", "--", ...bun(code));
    expect(result.code).toBe(7);
    expect(result.err).toContain("bindings.ts was out of date");
  });

  test("passes the command's failure on; needs a file and a command", () => {
    const root = tree({});
    expect(unchanged(root, "a", "--", ...bun("process.exit(7)")).code).toBe(7);
    expect(unchanged(root, "a", "--", ...bun('await Bun.write("a", "")')).code).toBe(1);
    expect(existsSync(join(root, "a"))).toBe(true);
    expect(unchanged(root, "a").code).toBe(2);
  });
});
