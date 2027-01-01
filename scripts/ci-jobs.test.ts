// The job order of ci.yml (docs/ci.md, « Job order »): every Ubuntu job first, then the macOS jobs one at a time.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

interface Job {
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
  const macos = new Map<string, Job>();
  for (const [id, job] of Object.entries(jobs)) {
    if (job.if !== undefined) problems.push(`${id}: job-level if`);
    if (job["continue-on-error"] !== undefined) problems.push(`${id}: job-level continue-on-error`);
    const label = job["runs-on"];
    if (typeof label !== "string" || label.includes("${{")) problems.push(`${id}: runs-on is not a plain label`);
    else if (label.startsWith("ubuntu-")) ubuntu.push(id);
    else {
      macos.set(id, job);
      // One job id, several runners at once.
      if (job.strategy !== undefined) problems.push(`${id}: matrix on a macOS job`);
    }
  }

  // From the last job back to the first one: each macOS job needs exactly one other.
  const chain = new Set<string>();
  let first = LAST;
  for (let id: string | undefined = LAST; id !== undefined && !chain.has(id); ) {
    chain.add(id);
    first = id;
    const previous = needsOf(macos.get(id)).filter((need) => macos.has(need));
    if (previous.length > 1) problems.push(`${id}: needs several macOS jobs (${previous.join(", ")})`);
    id = previous[0];
  }
  if (!macos.has(LAST)) problems.push(`${LAST}: no such macOS job`);
  for (const id of macos.keys()) {
    if (!chain.has(id)) problems.push(`${id}: outside the macOS chain that ends with ${LAST}`);
  }

  const gates = needsOf(macos.get(first));
  for (const id of ubuntu) if (!gates.includes(id)) problems.push(`${first}: does not need ${id}`);
  return problems;
}

function needsOf(job: Job | undefined): string[] {
  return [job?.needs ?? []].flat();
}

test("ci.yml: every Ubuntu job, then one macOS job at a time", () => {
  const text = readFileSync(resolve(import.meta.dir, "../.github/workflows/ci.yml"), "utf8");
  expect(orderProblems(Bun.YAML.parse(text) as Workflow)).toEqual([]);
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
    ["an Ubuntu job that the first macOS job does not need", { docs: ubuntu }, ["first: does not need docs"]],
    [
      "a macOS job without needs",
      { widget: { "runs-on": "macos-15" } },
      ["widget: outside the macOS chain that ends with build-macos"],
    ],
    [
      "two macOS jobs after the same one",
      { widget: { "runs-on": "macos-15", needs: ["first"] } },
      ["widget: outside the macOS chain that ends with build-macos"],
    ],
    [
      "two macOS jobs side by side, both needed by the last",
      {
        widget: { "runs-on": "macos-15", needs: ["first"] },
        "build-macos": { "runs-on": "macos-15", needs: ["second", "widget"] },
      },
      [
        "build-macos: needs several macOS jobs (second, widget)",
        "widget: outside the macOS chain that ends with build-macos",
      ],
    ],
    [
      "a macOS job after build-macos",
      { widget: { "runs-on": "macos-15", needs: ["build-macos"] } },
      ["widget: outside the macOS chain that ends with build-macos"],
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
      { lint: { "runs-on": "${{ matrix.os }}", strategy: { matrix: { os: ["ubuntu-24.04", "macos-15"] } } } },
      ["lint: runs-on is not a plain label"],
    ],
    ["a list of labels", { lint: { "runs-on": ["ubuntu-24.04"] } }, ["lint: runs-on is not a plain label"]],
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
    expect(orderProblems({ jobs })).toContain("build-macos: no such macOS job");
  });
});
