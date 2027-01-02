// Fails the test during which the console reports a problem: React's `act`, TanStack Query's undefined data, jsdom's
// « Not implemented ». Loaded by `setup.ts` in every test file, DOM or not.
import { afterAll, beforeEach } from "vitest";

/** In the format string React 19 gives to `console.error`; the component's name is one of the arguments. */
const ACT_PROBLEMS = [
  "not wrapped in act(",
  "not configured to support act(",
  "overlapping act() calls",
  "act(async () => ...) without await",
  "`act` call was not awaited",
];

/** In the message TanStack Query gives to `console.error`, which ends with the query key. */
const UNDEFINED_DATA = "Query data cannot be undefined";

const KINDS = {
  act: "React reported act problems",
  data: "A query answered undefined: the test's `mockIPC` lacks an answer",
  jsdom: "jsdom lacks something the test used",
};
type Kind = keyof typeof KINDS;

const reported: { kind: Kind; message: string }[] = [];

/** Wraps `console.error`: everything is still printed, the problems are also kept for the next report. */
export function watchConsoleError(): void {
  // A plain assignment, not a spy: `vi.restoreAllMocks` leaves it, and restores a test's spy to it.
  const print = console.error;
  console.error = (...args: unknown[]) => {
    const [format, ...values] = args;
    if (typeof format === "string") {
      if (ACT_PROBLEMS.some((problem) => format.includes(problem))) {
        const message = format.replace(/%s/g, () => String(values.shift()));
        reported.push({ kind: "act", message: message.split("\n", 1)[0] as string });
      } else if (format.includes(UNDEFINED_DATA)) {
        reported.push({ kind: "data", message: format });
      }
    }
    print(...args);
  };
}

/** The part of jsdom's `VirtualConsole` the guard listens to. */
export interface JsdomConsole {
  on(event: "jsdomError", listener: (error: Error & { type?: string }) => void): unknown;
}

/** jsdom does not print through the `console` the tests see: it tells its virtual console, which forwards. */
export function watchJsdom(virtualConsole: JsdomConsole): void {
  virtualConsole.on("jsdomError", (error) => {
    if (error.type === "not-implemented") reported.push({ kind: "jsdom", message: error.message });
  });
}

/** Throws with what has been reported since the last call, and forgets it. */
export function reportConsoleProblems(): void {
  const problems = reported.splice(0);
  const sections = (Object.keys(KINDS) as Kind[]).flatMap((kind) => {
    const counts = new Map<string, number>();
    for (const problem of problems) {
      if (problem.kind === kind) counts.set(problem.message, (counts.get(problem.message) ?? 0) + 1);
    }
    if (counts.size === 0) return [];
    const lines = [...counts].map(([message, count]) => `- ${message} (×${count})`);
    return [`${KINDS[kind]} (see ui/README.md, « Console messages that fail a test »):\n${lines.join("\n")}`];
  });
  if (sections.length > 0) throw new Error(sections.join("\n\n"));
}

/** To be called from a setup file, before any other hook is registered. */
export function installConsoleGuard(): void {
  watchConsoleError();
  // Set by Vitest's jsdom environment; the node-environment tests have none.
  const { jsdom } = globalThis as { jsdom?: { virtualConsole: JsdomConsole } };
  if (jsdom) watchJsdom(jsdom.virtualConsole);
  // `onTestFinished` comes after every `afterEach` (Testing Library's cleanup included) and after the teardowns
  // that a `beforeEach` returned. Registered first, it runs last.
  beforeEach(({ onTestFinished }) => onTestFinished(reportConsoleProblems));
  // What is reported after the last test.
  afterAll(reportConsoleProblems);
}
