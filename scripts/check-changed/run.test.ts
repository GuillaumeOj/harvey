import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { commandLine, missingTool, runPlan } from "./run.ts";
import { bunEval, cleanUp, tree } from "./testing.ts";
import type { Step } from "./types.ts";

afterEach(cleanUp);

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
        { name: "first", cmd: bunEval("process.exit(3)") },
        { name: "second", cmd: bunEval('await Bun.write("out", process.env.FACTOR)'), cwd: "ui", env: { FACTOR: "5" } },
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
    const { code, summary } = run(tree({}), [{ name: "one", cmd: bunEval("0") }]);
    expect({ code, summary }).toEqual({ code: 0, summary: "1 step, 0 failed\n  ok   one 0.0s" });
  });

  test("a step killed by a signal, or that cannot start, fails", () => {
    const root = tree({ "tool.sh": "" });
    chmodSync(join(root, "tool.sh"), 0o644);
    const { code, summary } = run(root, [
      { name: "killed", cmd: bunEval('process.kill(process.pid, "SIGKILL")') },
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
