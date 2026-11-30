#!/usr/bin/env bun
// coverage-gate: per-crate line-coverage gate on `cargo llvm-cov report --json` output.
// Contract: .orchestrator/features/ci-workflows-lint-jobs-deps-exact-rust-a/api-contract.md (§ Coverage gate)
// No network, no third-party dependency (node:fs, node:path).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const USAGE =
  "usage: bun scripts/coverage-gate.ts <report.json> [--thresholds <file>] [--crates a,b,...] [--skip a,b,...]";

const REPO_ROOT = resolve(import.meta.dir, "..");
const DEFAULT_THRESHOLDS = resolve(REPO_ROOT, "coverage-thresholds.json");

/** Generated code, matched against the path relative to `crates/<name>/src/` only (never the absolute prefix). */
const GENERATED_MARKERS = ["/generated/", "uniffi", "_scaffolding"];

// Greedy prefix: the last `/crates/<name>/src/` wins, so a checkout under a directory with that shape is harmless.
const CRATE_FILE = /^.*\/crates\/([^/]+)\/src\/(.+)$/;

export type Status = "PASS" | "FAIL" | "MISSING" | "not gated" | "skipped";

export interface Row {
  crate: string;
  covered: number;
  count: number;
  threshold: number | undefined;
  status: Status;
}

export interface Result {
  code: 0 | 1 | 2;
  stdout: string;
  stderr: string;
}

/** Bad command line or unreadable/invalid input (exit code 2). */
export class UsageError extends Error {}

interface Totals {
  covered: number;
  count: number;
}

interface Options {
  report: string;
  thresholds: string;
  crates: string[] | undefined;
  skip: string[] | undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function readJson(path: string, what: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new UsageError(`cannot read ${what} ${path}: ${(error as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsageError(`${what} ${path} is not valid JSON: ${(error as Error).message}`);
  }
}

function parseList(flag: string, value: string): string[] {
  const names = value.split(",").map((name) => name.trim());
  if (names.some((name) => name === "")) throw new UsageError(`${flag}: empty crate name in "${value}"`);
  return names;
}

export function parseArgs(argv: string[]): Options {
  let report: string | undefined;
  let thresholds = DEFAULT_THRESHOLDS;
  let crates: string[] | undefined;
  let skip: string[] | undefined;
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (!arg.startsWith("--")) {
      if (report !== undefined) throw new UsageError(`unexpected argument ${arg}`);
      report = arg;
      continue;
    }
    const eq = arg.indexOf("=");
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (flag !== "--thresholds" && flag !== "--crates" && flag !== "--skip")
      throw new UsageError(`unknown option ${flag}`);
    let value: string | undefined;
    if (eq !== -1) {
      value = arg.slice(eq + 1);
    } else {
      value = argv[++i];
    }
    if (value === undefined || value === "" || value.startsWith("--")) throw new UsageError(`${flag} needs a value`);
    if (seen.has(flag)) throw new UsageError(`${flag} given twice`);
    seen.add(flag);
    if (flag === "--thresholds") thresholds = resolve(value);
    else if (flag === "--crates") crates = parseList(flag, value);
    else skip = parseList(flag, value);
  }
  if (report === undefined) throw new UsageError("missing <report.json>");
  if (crates !== undefined && skip !== undefined) throw new UsageError("--crates and --skip are mutually exclusive");
  return { report, thresholds, crates, skip };
}

function loadThresholds(path: string): Map<string, number> {
  const data = readJson(path, "thresholds file");
  if (!isObject(data)) throw new UsageError(`thresholds file ${path} must be a JSON object of crate -> percent`);
  const map = new Map<string, number>();
  for (const [crate, value] of Object.entries(data)) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
      throw new UsageError(`thresholds file ${path}: ${crate} must be a number between 0 and 100`);
    }
    map.set(crate, value);
  }
  return map;
}

/** The crate a report file belongs to, or undefined when it is out of scope (tests, build.rs, deps, generated). */
export function crateOf(filename: string): string | undefined {
  const match = CRATE_FILE.exec(filename.replaceAll("\\", "/"));
  if (match === null) return undefined;
  const [, crate, relative] = match as unknown as [string, string, string];
  const path = `/${relative}`;
  if (GENERATED_MARKERS.some((marker) => path.includes(marker))) return undefined;
  return crate;
}

/** Sums covered/count of line coverage per crate. */
export function aggregate(report: unknown, source: string): Map<string, Totals> {
  const data = isObject(report) ? report.data : undefined;
  if (!Array.isArray(data) || data.length === 0)
    throw new UsageError(`${source}: no "data" array (not an llvm-cov export?)`);
  const totals = new Map<string, Totals>();
  for (const entry of data) {
    const files = isObject(entry) ? entry.files : undefined;
    if (!Array.isArray(files)) throw new UsageError(`${source}: a "data" entry has no "files" array`);
    for (const file of files) {
      if (!isObject(file) || typeof file.filename !== "string")
        throw new UsageError(`${source}: file without "filename"`);
      const summary = isObject(file.summary) ? file.summary : undefined;
      const lines = summary !== undefined && isObject(summary.lines) ? summary.lines : undefined;
      if (lines === undefined || !isCount(lines.count) || !isCount(lines.covered)) {
        throw new UsageError(`${source}: ${file.filename} has no summary.lines.count/covered`);
      }
      const crate = crateOf(file.filename);
      if (crate === undefined) continue;
      const total = totals.get(crate) ?? { covered: 0, count: 0 };
      total.covered += lines.covered;
      total.count += lines.count;
      totals.set(crate, total);
    }
  }
  return totals;
}

/** A crate with no line counts as fully covered. */
function percent({ covered, count }: Totals): number {
  return count === 0 ? 100 : (covered * 100) / count;
}

function passes({ covered, count }: Totals, threshold: number): boolean {
  return count === 0 || covered * 100 >= threshold * count;
}

export function evaluate(
  totals: Map<string, Totals>,
  thresholds: Map<string, number>,
  crates: string[] | undefined,
  skip: string[] | undefined,
): Row[] {
  for (const name of [...(crates ?? []), ...(skip ?? [])]) {
    if (!thresholds.has(name)) throw new UsageError(`unknown crate ${name} (not in the thresholds file)`);
  }
  const gated = (crate: string): boolean =>
    thresholds.has(crate) && (crates ? crates.includes(crate) : !skip?.includes(crate));
  const names = new Set([...totals.keys(), ...[...thresholds.keys()].filter(gated)]);
  return [...names].sort().map((crate): Row => {
    const total = totals.get(crate);
    const threshold = thresholds.get(crate);
    const base = { crate, covered: total?.covered ?? 0, count: total?.count ?? 0, threshold };
    if (threshold === undefined) return { ...base, status: "not gated" };
    if (!gated(crate)) return { ...base, status: "skipped" };
    if (total === undefined) return { ...base, status: "MISSING" };
    return { ...base, status: passes(total, threshold) ? "PASS" : "FAIL" };
  });
}

function formatTable(rows: Row[]): string {
  const header = ["crate", "lines", "coverage", "threshold", "status"];
  const body = rows.map((row) => [
    row.crate,
    row.status === "MISSING" ? "-" : `${row.covered}/${row.count}`,
    row.status === "MISSING" ? "-" : `${percent(row).toFixed(2)}%`,
    row.threshold === undefined ? "-" : `${row.threshold.toFixed(2)}%`,
    row.status,
  ]);
  const widths = header.map((title, col) =>
    Math.max(title.length, ...body.map((cells) => (cells[col] as string).length)),
  );
  const line = (cells: string[]) =>
    cells
      .map((cell, col) =>
        col === 1 || col === 2 || col === 3 ? cell.padStart(widths[col] as number) : cell.padEnd(widths[col] as number),
      )
      .join("  ")
      .trimEnd();
  return [line(header), ...body.map(line)].join("\n");
}

export function run(argv: string[]): Result {
  try {
    const options = parseArgs(argv);
    const thresholds = loadThresholds(options.thresholds);
    const totals = aggregate(readJson(options.report, "report"), options.report);
    const rows = evaluate(totals, thresholds, options.crates, options.skip);
    const gatedRows = rows.filter((row) => row.status !== "not gated" && row.status !== "skipped");
    if (gatedRows.length === 0) throw new UsageError("no crate to gate (--crates/--skip leave nothing)");
    const failing = gatedRows.filter((row) => row.status !== "PASS");
    const missing = failing.filter((row) => row.status === "MISSING").length;
    const summary =
      `coverage-gate: ${gatedRows.length} gated, ${gatedRows.length - failing.length} passed, ` +
      `${failing.length - missing} failed, ${missing} missing`;
    const stderr = failing.map((row) =>
      row.status === "MISSING"
        ? `coverage-gate: ${row.crate} missing from the report\n`
        : `coverage-gate: ${row.crate} ${percent(row).toFixed(2)}% < ${row.threshold}%\n`,
    );
    return {
      code: failing.length > 0 ? 1 : 0,
      stdout: `${formatTable(rows)}\n\n${summary}\n`,
      stderr: stderr.join(""),
    };
  } catch (error) {
    // Any unexpected error is exit 2 too: exit 1 means "coverage below threshold", never an internal error.
    const message = error instanceof Error ? error.message : String(error);
    return { code: 2, stdout: "", stderr: `coverage-gate: ${message}\n${USAGE}\n` };
  }
}

if (import.meta.main) {
  const result = run(Bun.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exit(result.code);
}
