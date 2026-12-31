import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { bunEval, cleanUp, repository, tree, write } from "./testing.ts";

afterEach(cleanUp);

const UNCHANGED = resolve(import.meta.dir, "unchanged.ts");

describe("unchanged.ts", () => {
  function unchanged(root: string, ...args: string[]) {
    const proc = Bun.spawnSync([process.execPath, UNCHANGED, ...args], { cwd: root });
    return { code: proc.exitCode, err: proc.stderr.toString() };
  }

  test("fails only when the command changes the file, not when the branch did", () => {
    const root = repository({ "bindings.ts": "committed" });
    write(root, { "bindings.ts": "fresh" });
    const regenerate = ["bindings.ts", "--", ...bunEval('await Bun.write("bindings.ts", "fresh")')];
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
    const result = unchanged(root, "bindings.ts", "--", ...bunEval(code));
    expect(result.code).toBe(7);
    expect(result.err).toContain("bindings.ts was out of date");
  });

  test("passes the command's failure on; needs a file and a command", () => {
    const root = tree({});
    expect(unchanged(root, "a", "--", ...bunEval("process.exit(7)")).code).toBe(7);
    expect(unchanged(root, "a", "--", ...bunEval('await Bun.write("a", "")')).code).toBe(1);
    expect(existsSync(join(root, "a"))).toBe(true);
    expect(unchanged(root, "a").code).toBe(2);
  });
});
