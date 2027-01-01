// The job order of ci.yml (docs/ci.md, « Job order »): every Ubuntu job first, then the macOS jobs one at a time.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

interface Job {
  name?: string;
  "runs-on"?: unknown;
  needs?: string | string[];
  if?: unknown;
  "continue-on-error"?: unknown;
  strategy?: unknown;
}
interface Workflow {
  jobs: Record<string, Job>;
}

const LAST = "build-macos";

/** What breaks the order, one line each. */
function orderProblems({ jobs }: Workflow): string[] {
  const problems: string[] = [];
  const ubuntu: string[] = [];
  const macos: string[] = [];
  for (const [id, job] of Object.entries(jobs)) {
    if (job.if !== undefined) problems.push(`${id}: job-level if`);
    if (job["continue-on-error"] !== undefined) problems.push(`${id}: job-level continue-on-error`);
    const label = job["runs-on"];
    if (typeof label !== "string" || label.includes("${{")) problems.push(`${id}: runs-on is not a plain label`);
    else if (label.startsWith("ubuntu-")) ubuntu.push(id);
    else {
      macos.push(id);
      // One job id, several runners at once.
      if (job.strategy !== undefined) problems.push(`${id}: matrix on a macOS job`);
    }
  }

  // In file order: the first macOS job needs every Ubuntu job, each next one the job before it.
  for (const [i, id] of macos.entries()) {
    const expected = i === 0 ? ubuntu : macos.slice(i - 1, i);
    const needs = [jobs[id]?.needs ?? []].flat();
    if (!Bun.deepEquals(needs.toSorted(), expected.toSorted())) {
      problems.push(`${id}: must need exactly ${expected.join(", ")}`);
    }
  }
  if (macos.at(-1) !== LAST) problems.push(`${LAST}: not the last macOS job`);
  return problems;
}

const read = (path: string) => readFileSync(resolve(import.meta.dir, "..", path), "utf8");
const ci = Bun.YAML.parse(read(".github/workflows/ci.yml")) as Workflow;

test("ci.yml: every Ubuntu job, then one macOS job at a time", () => {
  expect(orderProblems(ci)).toEqual([]);
});

// A skipped required check counts as passed: a job left out of the list could fail, skip the next ones and be merged.
test("docs/ci.md lists every job of ci.yml as a required check", () => {
  const list = /\*\*required checks\*\*.*\n((?: {2}- `.+`\n)+)/.exec(read("docs/ci.md"))?.[1] ?? "";
  const required = [...list.matchAll(/`(.+)`/g)].map(([, name]) => name);
  expect(required.toSorted()).toEqual(
    Object.entries(ci.jobs)
      .map(([id, { name }]) => name ?? id)
      .toSorted(),
  );
});

describe("a broken order is reported", () => {
  const ubuntu: Job = { "runs-on": "ubuntu-24.04" };
  const good: Workflow["jobs"] = {
    lint: ubuntu,
    unit: ubuntu,
    first: { "runs-on": "xcode-27", needs: ["lint", "unit"] },
    second: { "runs-on": "macos-15", needs: "first" },
    "build-macos": { "runs-on": "macos-15", needs: ["second"] },
  };
  const problemsWith = (jobs: Workflow["jobs"]) => orderProblems({ jobs: { ...good, ...jobs } });

  test("the good one has none", () => {
    expect(problemsWith({})).toEqual([]);
  });

  test.each<[string, Workflow["jobs"], string[]]>([
    [
      "an Ubuntu job that the first macOS job does not need",
      { docs: ubuntu },
      ["first: must need exactly lint, unit, docs"],
    ],
    ["a macOS job that waits for no other", { second: { "runs-on": "macos-15" } }, ["second: must need exactly first"]],
    [
      "two macOS jobs after the same one",
      { "build-macos": { "runs-on": "macos-15", needs: ["first"] } },
      ["build-macos: must need exactly second"],
    ],
    [
      "a macOS job after build-macos",
      { widget: { "runs-on": "macos-15", needs: ["build-macos"] } },
      ["build-macos: not the last macOS job"],
    ],
    ["a job-level if", { lint: { ...ubuntu, if: "always()" } }, ["lint: job-level if"]],
    [
      "a job-level continue-on-error",
      { lint: { ...ubuntu, "continue-on-error": true } },
      ["lint: job-level continue-on-error"],
    ],
    [
      "a matrix over operating systems",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub expression
      { docs: { "runs-on": "${{ matrix.os }}", strategy: { matrix: { os: ["ubuntu-24.04", "macos-15"] } } } },
      ["docs: runs-on is not a plain label"],
    ],
    ["a list of labels", { docs: { "runs-on": ["ubuntu-24.04"] } }, ["docs: runs-on is not a plain label"]],
    [
      "a matrix on a macOS job",
      { second: { "runs-on": "macos-15", needs: ["first"], strategy: { matrix: { shard: [1, 2] } } } },
      ["second: matrix on a macOS job"],
    ],
  ])("%s", (_name, jobs, expected) => {
    expect(problemsWith(jobs)).toEqual(expected);
  });

  test("no build-macos", () => {
    const { "build-macos": _last, ...jobs } = good;
    expect(orderProblems({ jobs })).toContain("build-macos: not the last macOS job");
  });
});
