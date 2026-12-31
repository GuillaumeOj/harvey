#!/usr/bin/env bun
// check-changed: format, lint, typecheck and test the files a branch changed, and nothing else (`bun run check`).
// Contract: .orchestrator/features/run-targeted-tests-locally/{spec,api-contract}.md
// No network, no third-party dependency. CI runs the full suites.

import { existsSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { changedFiles, detectBase, isInHead, UsageError } from "./check-changed/git.ts";
import { selectLint } from "./check-changed/lint.ts";
import { type Log, printPlan, runPlan } from "./check-changed/run.ts";
import { selectRust } from "./check-changed/rust.ts";
import type { ChangedFile, Selection } from "./check-changed/types.ts";
import { selectUi } from "./check-changed/ui.ts";

const USAGE = `usage: bun run check [--base <ref>] [--dry-run] [files…]
  --base <ref>  compare with <ref> (default: the feature's integration branch, else origin/main, else main)
  --dry-run     print the steps and run nothing
  files…        check these files instead of the ones git reports`;

interface Options {
  base: string | undefined;
  dryRun: boolean;
  help: boolean;
  files: string[];
}

function parseArgs(args: string[]): Options {
  const options: Options = { base: undefined, dryRun: false, help: false, files: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--base") {
      options.base = args[++i];
      if (!options.base) throw new UsageError(`--base needs a ref\n${USAGE}`);
    } else if (arg === "--") {
      // `npm run` habit: what follows is files.
      options.files.push(...args.slice(i + 1));
      break;
    } else if (arg.startsWith("-")) throw new UsageError(`unknown option: ${arg}\n${USAGE}`);
    else options.files.push(arg);
  }
  if (options.base && options.files.length > 0) throw new UsageError(`--base and files exclude each other\n${USAGE}`);
  return options;
}

/** File arguments, relative to `cwd`, as a changed set. */
function fromArguments(root: string, cwd: string, files: string[]): ChangedFile[] {
  const paths = files.map((file) => {
    const path = relative(root, resolve(cwd, file)).split(sep).join("/");
    if (path === "" || path.startsWith("../")) throw new UsageError(`not a file of this repository: ${file}`);
    return path;
  });
  return [...new Set(paths)].sort().map((path) => {
    // Not `throwIfNoEntry`: a path that goes through a file (`a.md/x`) still throws ENOTDIR.
    const full = resolve(root, path);
    const stat = existsSync(full) ? statSync(full) : undefined;
    if (stat?.isDirectory()) throw new UsageError(`not a file: ${path}`);
    if (!stat && !isInHead(root, path)) throw new UsageError(`no such file: ${path}`);
    return { path, status: stat ? "modified" : "deleted" };
  });
}

function select(root: string, changed: ChangedFile[]): Selection {
  // Cheapest first. The lint steps also fix files, so the tests see the final sources.
  const selections = [selectLint(root, changed), selectUi(root, changed), selectRust(root, changed)];
  return {
    steps: selections.flatMap((selection) => selection.steps),
    leftToCi: selections.flatMap((selection) => selection.leftToCi),
  };
}

/** Exit code: 0 all passed or nothing to check, 1 a step failed, 2 usage error or unknown base. */
export function main(args: string[], root: string, cwd: string, log: Log, logError: Log): 0 | 1 | 2 {
  try {
    const { base, dryRun, help, files } = parseArgs(args);
    if (help) {
      log(USAGE);
      return 0;
    }
    let changed: ChangedFile[];
    if (files.length > 0) {
      changed = fromArguments(root, cwd, files);
    } else {
      const ref = detectBase(root, base);
      changed = changedFiles(root, ref);
      log(`check: ${changed.length} changed ${changed.length === 1 ? "file" : "files"} since ${ref}`);
    }
    const plan = select(root, changed);
    if (!dryRun) return runPlan(root, plan, log);
    printPlan(plan, log);
    return 0;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    logError(`check: ${error.message}`);
    return 2;
  }
}

/**
 * Where the command was typed: `bun run` starts a script at the root and keeps the first folder in the environment. A
 * script started from another folder did not come from there: that environment is an outer `bun run`'s.
 */
function callerDir(root: string, cwd: string, env: Record<string, string | undefined>): string {
  const ours =
    cwd === root && env.npm_lifecycle_event === "check" && env.npm_package_json === resolve(root, "package.json");
  return (ours && env.npm_config_local_prefix) || cwd;
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "..");
  const cwd = callerDir(root, process.cwd(), process.env);
  process.exitCode = main(process.argv.slice(2), root, cwd, console.log, console.error);
}
