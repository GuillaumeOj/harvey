// Runs the steps of `bun run check` one at a time and prints the summary.
// Contract: .orchestrator/features/run-targeted-tests-locally/spec.md (decisions 7 and 8).

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Selection, Step } from "./types.ts";

export type Log = (line: string) => void;

const BUN_SETUP = "run `bun install --frozen-lockfile`";

/** A command as one can paste it in a shell, from the root. */
export function commandLine({ cmd, cwd, env }: Step): string {
  const quote = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);
  const line = [...Object.entries(env ?? {}).map(([key, value]) => `${key}=${quote(value)}`), ...cmd.map(quote)];
  return cwd ? `(cd ${quote(cwd)} && ${line.join(" ")})` : line.join(" ");
}

/**
 * Why `step` cannot start, with the setup command; undefined if it can. `bunx` would otherwise download any version of a
 * tool that is not installed. The scripts/*.sh wrappers check their own tool (.venv, swift).
 */
export function missingTool(root: string, { cmd, cwd = "." }: Step): string | undefined {
  const [program = "", ...args] = cmd;
  const dir = join(root, cwd);
  if (program === "bunx") {
    const bin = join("node_modules/.bin", args[0] ?? "");
    return existsSync(join(dir, bin)) || existsSync(join(root, bin)) ? undefined : `${args[0]} not found; ${BUN_SETUP}`;
  }
  // A package script (`bun run --cwd ui typecheck`) needs the packages.
  if (program === "bun" && args[0] === "run" && !existsSync(join(root, "node_modules"))) {
    return `node_modules not found; ${BUN_SETUP}`;
  }
  if (program.includes("/")) return existsSync(resolve(dir, program)) ? undefined : `${program} not found`;
  if (Bun.which(program)) return undefined;
  return program === "cargo"
    ? "cargo not found; install rustup, then run `rustup toolchain install` (see docs/dev-setup.md)"
    : `${program} not found (see docs/dev-setup.md)`;
}

/** Runs one step. Returns why it failed, undefined if it passed. */
function runStep(root: string, step: Step): string | undefined {
  const missing = missingTool(root, step);
  if (missing) return missing;
  try {
    const { exitCode, signalCode } = Bun.spawnSync(step.cmd, {
      cwd: join(root, step.cwd ?? "."),
      env: { ...process.env, ...step.env },
      stdio: ["inherit", "inherit", "inherit"],
    });
    if (exitCode === 0) return undefined;
    return signalCode ? `killed by ${signalCode}` : `exit ${exitCode}`;
  } catch (error) {
    return (error as Error).message;
  }
}

function logLeftToCi(leftToCi: string[], log: Log) {
  if (leftToCi.length === 0) return;
  log("Left to CI:");
  for (const line of leftToCi) log(`  - ${line}`);
}

/** `--dry-run`: the steps and what is left to CI. */
export function printPlan({ steps, leftToCi }: Selection, log: Log) {
  for (const step of steps) log(`${step.name}\n  ${commandLine(step)}`);
  if (steps.length === 0) log("nothing to check");
  logLeftToCi(leftToCi, log);
}

/** Runs every step, even after a failure, then prints the summary. Returns the exit code. */
export function runPlan(root: string, { steps, leftToCi }: Selection, log: Log): 0 | 1 {
  const results = steps.map((step) => {
    log(`\n▶ ${step.name}\n  ${commandLine(step)}`);
    const start = performance.now();
    const failure = runStep(root, step);
    if (failure) log(`${step.name}: ${failure}`);
    return { name: step.name, failure, seconds: ((performance.now() - start) / 1000).toFixed(1) };
  });
  const failed = results.filter((result) => result.failure).length;

  if (steps.length === 0) log("nothing to check");
  else log(`\nSummary: ${steps.length} ${steps.length === 1 ? "step" : "steps"}, ${failed} failed`);
  for (const { name, failure, seconds } of results) {
    log(`  ${failure ? "FAIL" : "ok  "} ${name} ${seconds}s${failure ? ` (${failure})` : ""}`);
  }
  logLeftToCi(leftToCi, log);
  return failed > 0 ? 1 : 0;
}
