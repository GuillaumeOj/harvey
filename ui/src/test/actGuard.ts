// Fails the test during which React reports an `act` problem. Loaded by `setup.ts` in every test file, DOM or not.
import { afterAll, beforeEach } from "vitest";

/** In the format string React 19 gives to `console.error`; the component's name is one of the arguments. */
const ACT_PROBLEMS = [
  "not wrapped in act(",
  "not configured to support act(",
  "overlapping act() calls",
  "act(async () => ...) without await",
  "`act` call was not awaited",
];

const reported: string[] = [];

/** Wraps `console.error`: everything is still printed, `act` problems are also kept for the next report. */
export function watchConsoleError(): void {
  // A plain assignment, not a spy: `vi.restoreAllMocks` leaves it, and restores a test's spy to it.
  const print = console.error;
  console.error = (...args: unknown[]) => {
    const [format, ...values] = args;
    if (typeof format === "string" && ACT_PROBLEMS.some((problem) => format.includes(problem))) {
      const message = format.replace(/%s/g, () => String(values.shift()));
      reported.push(message.split("\n", 1)[0] as string);
    }
    print(...args);
  };
}

/** Throws with what React has reported since the last call, and forgets it. */
export function reportActProblems(): void {
  const counts = new Map<string, number>();
  for (const message of reported.splice(0)) counts.set(message, (counts.get(message) ?? 0) + 1);
  if (counts.size === 0) return;
  const lines = [...counts].map(([message, count]) => `- ${message} (×${count})`);
  throw new Error(`React reported act problems (see ui/README.md, « act warnings »):\n${lines.join("\n")}`);
}

/** To be called from a setup file, before any other hook is registered. */
export function installActGuard(): void {
  watchConsoleError();
  // `onTestFinished` comes after every `afterEach` (Testing Library's cleanup included) and after the teardowns
  // that a `beforeEach` returned. Registered first, it runs last.
  beforeEach(({ onTestFinished }) => onTestFinished(reportActProblems));
  // What is reported after the last test.
  afterAll(reportActProblems);
}
