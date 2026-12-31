import { afterEach, describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { cleanUp, commitAll, git, repository, write } from "./check-changed/testing.ts";
import { main } from "./check-changed.ts";

afterEach(cleanUp);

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
    expect(out).toMatch(
      /rustfmt \([\s\S]*biome \([\s\S]*scripts tests \([\s\S]*clippy a[\s\S]*untested\.ts: no test found[\s\S]*orphan\.rs: no test found/,
    );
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

  test("what follows `--` is files, even with a leading dash", () => {
    const root = repository({ "-a.md": "" });
    expect(check(root, ["--dry-run", "--", "-a.md"]).out).toContain("--no-globs -a.md");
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
