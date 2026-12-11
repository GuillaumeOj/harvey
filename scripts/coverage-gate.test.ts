import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { crateOf, run } from "./coverage-gate.ts";

const SCRIPT = resolve(import.meta.dir, "coverage-gate.ts");
const FIXTURES = resolve(import.meta.dir, "fixtures/coverage-gate");
const fixture = (name: string) => join(FIXTURES, name);
const THRESHOLDS = ["--thresholds", fixture("thresholds.json")];

/** Table row of a crate, whitespace-collapsed. */
function row(stdout: string, crate: string): string | undefined {
  return stdout
    .split("\n")
    .find((line) => line.startsWith(`${crate} `))
    ?.replace(/\s+/g, " ");
}

describe("thresholds", () => {
  test("crate above, exactly at and below its threshold", () => {
    const { code, stdout, stderr } = run([
      fixture("report.json"),
      ...THRESHOLDS,
      "--crates",
      "crate-a,crate-b,crate-c",
    ]);
    expect(code).toBe(1);
    expect(row(stdout, "crate-a")).toBe("crate-a 95/100 95.00% 90.00% PASS");
    expect(row(stdout, "crate-b")).toBe("crate-b 90/100 90.00% 90.00% PASS");
    expect(row(stdout, "crate-c")).toBe("crate-c 80/100 80.00% 90.00% FAIL");
    expect(stderr).toContain("coverage-gate: crate-c 80.00% < 90%\n");
    expect(stderr).not.toContain("crate-a");
    expect(stderr).not.toContain("crate-b");
    expect(stdout).toContain("coverage-gate: 3 gated, 2 passed, 1 failed, 0 missing");
  });

  test("passes (exit 0, nothing on stderr) when every gated crate passes", () => {
    const { code, stderr } = run([fixture("report.json"), ...THRESHOLDS, "--crates", "crate-a,crate-b"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
  });

  test("the verdict uses the unrounded ratio: 89.996% prints 90.00% and fails", () => {
    const { code, stdout, stderr } = run([fixture("report-edge.json"), ...THRESHOLDS, "--crates", "crate-a"]);
    expect(code).toBe(1);
    expect(row(stdout, "crate-a")).toBe("crate-a 89996/100000 90.00% 90.00% FAIL");
    expect(stderr).toBe("coverage-gate: crate-a 90.00% < 90%\n");
  });

  test("a crate with no line counts as 100%", () => {
    const { code, stdout } = run([fixture("report-edge.json"), ...THRESHOLDS, "--crates", "crate-b"]);
    expect(code).toBe(0);
    expect(row(stdout, "crate-b")).toBe("crate-b 0/0 100.00% 90.00% PASS");
  });
});

describe("gated, not gated, skipped, missing", () => {
  test("a crate absent from the thresholds is reported but never gated", () => {
    const { stdout } = run([fixture("report.json"), ...THRESHOLDS, "--crates", "crate-a"]);
    expect(row(stdout, "crate-extra")).toBe("crate-extra 10/10 100.00% - not gated");
  });

  test("a gated crate absent from the report is MISSING and fails", () => {
    const { code, stdout, stderr } = run([fixture("report.json"), ...THRESHOLDS]);
    expect(code).toBe(1);
    expect(row(stdout, "crate-d")).toBe("crate-d - - 70.00% MISSING");
    expect(stderr).toBe("coverage-gate: crate-c 80.00% < 90%\ncoverage-gate: crate-d missing from the report\n");
    expect(stdout).toContain("coverage-gate: 4 gated, 2 passed, 1 failed, 1 missing");
  });

  test("--skip gates every threshold crate but the skipped ones", () => {
    const { code, stdout } = run([fixture("report.json"), ...THRESHOLDS, "--skip", "crate-c,crate-d"]);
    expect(code).toBe(0);
    expect(row(stdout, "crate-c")).toBe("crate-c 80/100 80.00% 90.00% skipped");
    expect(row(stdout, "crate-d")).toBeUndefined();
    expect(stdout).toContain("coverage-gate: 2 gated, 2 passed, 0 failed, 0 missing");
  });

  test("--crates leaves the other crates of the report as skipped", () => {
    const { stdout } = run([fixture("report.json"), ...THRESHOLDS, "--crates", "crate-a"]);
    expect(row(stdout, "crate-b")).toBe("crate-b 90/100 90.00% 90.00% skipped");
    expect(row(stdout, "crate-d")).toBeUndefined();
  });

  test("--flag=value form and rows sorted by crate name", () => {
    const { code, stdout } = run([
      fixture("report.json"),
      `--thresholds=${fixture("thresholds.json")}`,
      "--skip=crate-c,crate-d",
    ]);
    expect(code).toBe(0);
    const names = stdout
      .split("\n")
      .slice(1)
      .filter((line) => line.startsWith("crate-"))
      .map((line) => line.split(" ")[0]);
    expect(names).toEqual(["crate-a", "crate-b", "crate-c", "crate-extra"]);
  });
});

describe("file to crate mapping", () => {
  test("only crates/<name>/src/ counts: tests, build.rs, generated code and registry sources are ignored", () => {
    // crate-a: lib.rs 50/50 + nested/mod.rs 45/50 only; its tests/, build.rs and generated files hold 0 covered lines.
    const { stdout } = run([fixture("report.json"), ...THRESHOLDS, "--crates", "crate-a"]);
    expect(row(stdout, "crate-a")).toBe("crate-a 95/100 95.00% 90.00% PASS");
    expect(row(stdout, "serde")).toBeUndefined();
  });

  test("crateOf", () => {
    const root = "/work/spike-widgetkit-uniffi-x/crates";
    expect(crateOf(`${root}/harvey-core/src/lib.rs`)).toBe("harvey-core");
    expect(crateOf(`${root}/harvey-core/src/a/b.rs`)).toBe("harvey-core");
    expect(crateOf(`${root}/harvey-core/tests/it.rs`)).toBeUndefined();
    expect(crateOf(`${root}/harvey-core/build.rs`)).toBeUndefined();
    expect(crateOf(`${root}/harvey-ffi/src/generated/x.rs`)).toBeUndefined();
    expect(crateOf(`${root}/harvey-ffi/src/uniffi_bindings.rs`)).toBeUndefined();
    expect(crateOf(`${root}/harvey-ffi/src/lib_scaffolding.rs`)).toBeUndefined();
    expect(crateOf("/work/target/debug/build/x/out/lib.rs")).toBeUndefined();
  });

  test("a checkout directory named after uniffi or generated does not drop real files", () => {
    expect(crateOf("/home/uniffi/generated/crates/harvey-db/src/lib.rs")).toBe("harvey-db");
    expect(crateOf("/home/crates/proj/src/harvey/crates/harvey-db/src/lib.rs")).toBe("harvey-db");
  });
});

describe("usage and input errors (exit 2)", () => {
  const expectUsage = (argv: string[], message: string) => {
    const { code, stdout, stderr } = run(argv);
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain(message);
  };

  test("--crates and --skip together", () => {
    expectUsage(
      [fixture("report.json"), ...THRESHOLDS, "--crates", "crate-a", "--skip", "crate-b"],
      "mutually exclusive",
    );
  });

  test("unknown crate in --crates or --skip", () => {
    expectUsage([fixture("report.json"), ...THRESHOLDS, "--crates", "nope"], "unknown crate nope");
    expectUsage([fixture("report.json"), ...THRESHOLDS, "--skip", "nope"], "unknown crate nope");
  });

  test("invalid JSON report", () => {
    expectUsage([fixture("invalid.txt"), ...THRESHOLDS], "not valid JSON");
  });

  test("JSON that is not an llvm-cov export", () => {
    expectUsage([fixture("not-a-report.json"), ...THRESHOLDS], 'no "data" array');
  });

  test("missing report argument, unreadable report, unknown option, flag without value", () => {
    expectUsage([], "missing <report.json>");
    expectUsage([fixture("nope.json"), ...THRESHOLDS], "cannot read report");
    expectUsage([fixture("report.json"), "--bogus"], "unknown option --bogus");
    expectUsage([fixture("report.json"), "--crates"], "--crates needs a value");
  });

  test("flag followed by a flag, repeated flag, nothing left to gate", () => {
    expectUsage([fixture("report.json"), ...THRESHOLDS, "--crates", "--skip", "crate-a"], "--crates needs a value");
    expectUsage([fixture("report.json"), ...THRESHOLDS, "--crates", "crate-a", "--crates", "crate-b"], "given twice");
    expectUsage(
      [fixture("report.json"), ...THRESHOLDS, "--skip", "crate-a,crate-b,crate-c,crate-d"],
      "no crate to gate",
    );
  });

  test("invalid thresholds file", () => {
    expectUsage(
      [fixture("report.json"), "--thresholds", fixture("not-a-report.json")],
      "must be a number between 0 and 100",
    );
    expectUsage([fixture("report.json"), "--thresholds", fixture("invalid.txt")], "not valid JSON");
  });
});

describe("CLI", () => {
  test("default thresholds file is resolved from the repo root, not the cwd", () => {
    const proc = Bun.spawnSync([process.execPath, SCRIPT, fixture("report.json")], { cwd: FIXTURES });
    expect(proc.exitCode).toBe(1);
    // harvey-* crates of the real thresholds file are all absent from the fixture report
    expect(row(proc.stdout.toString(), "harvey-core")).toBe("harvey-core - - 90.00% MISSING");
  });

  test("exit code and streams", () => {
    const proc = Bun.spawnSync([
      process.execPath,
      SCRIPT,
      fixture("report.json"),
      ...THRESHOLDS,
      "--crates",
      "crate-a",
    ]);
    expect(proc.exitCode).toBe(0);
    expect(proc.stdout.toString()).toContain("crate-a");
    expect(proc.stderr.toString()).toBe("");
  });
});
