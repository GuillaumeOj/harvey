import { EventEmitter } from "node:events";
import { QueryClient } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { useState } from "react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportConsoleProblems, watchConsoleError, watchJsdom } from "./consoleGuard";

const environmentConsole = () =>
  (globalThis as unknown as { jsdom: { virtualConsole: EventEmitter } }).jsdom.virtualConsole;

// A second guard over a silent printer: the warnings provoked here stay out of the log.
const original = console.error;
const printed = vi.fn();
console.error = printed;
watchConsoleError();
afterAll(() => {
  console.error = original;
});
// A block body: `mockClear` returns the mock, and a function returned by `beforeEach` is run as a teardown.
beforeEach(() => {
  printed.mockClear();
});

let update: () => void = () => {};
function Probe() {
  const [count, setCount] = useState(0);
  update = () => setCount((n) => n + 1);
  return <p>{count}</p>;
}

// The tests below wire their own listeners: only this one sees that the setup file wired the guard's.
describe("console guard: setup", () => {
  it("watches console.error and jsdom's virtual console", () => {
    expect(original.name).toBe("guardedConsoleError");
    expect(
      environmentConsole()
        .listeners("jsdomError")
        .map(({ name }) => name),
    ).toContain("keepNotImplemented");
  });
});

describe("console guard: act", () => {
  it("reports an update outside act, names the component and still prints it", () => {
    render(<Probe />);
    update();
    update();
    expect(printed).toHaveBeenCalledWith(expect.stringContaining("not wrapped in act("), "Probe");
    expect(reportConsoleProblems).toThrow(/An update to Probe inside a test was not wrapped in act\(\.\.\.\)\. \(×2\)/);
    expect(reportConsoleProblems).not.toThrow();
  });

  it.each([
    "The current testing environment is not configured to support act(...)",
    "You seem to have overlapping act() calls, this is not supported.",
    "You called act(async () => ...) without await.",
    "A component suspended inside an `act` scope, but the `act` call was not awaited.",
  ])("reports « %s »", (message) => {
    console.error(message);
    expect(reportConsoleProblems).toThrow(message);
  });

  it("ignores another console.error", () => {
    console.error("Failed to load %s", "act");
    expect(printed).toHaveBeenCalledWith("Failed to load %s", "act");
    expect(reportConsoleProblems).not.toThrow();
  });

  it("keeps watching after a test's spy is restored", () => {
    vi.spyOn(console, "error");
    vi.restoreAllMocks();
    console.error("You called act(async () => ...) without await.");
    expect(reportConsoleProblems).toThrow("without await");
  });

  it("stays quiet for an update inside act", () => {
    render(<Probe />);
    act(() => update());
    expect(reportConsoleProblems).not.toThrow();
  });

  // `fails`: these pass only if the guard's own hook fails them.
  it.fails("fails the test that updates outside act", () => {
    render(<Probe />);
    update();
  });

  describe("in an afterEach", () => {
    // Runs before Testing Library's cleanup: the page is still mounted.
    afterEach(() => update());

    it.fails("fails the test for an update while it is torn down", () => {
      render(<Probe />);
    });
  });

  describe("in a teardown returned by beforeEach", () => {
    // Runs after every `afterEach`, cleanup included: nothing is mounted any more, so React itself would say nothing.
    beforeEach(() => () => console.error("You called act(async () => ...) without await."));

    it.fails("fails the test for a report made that late", () => {});
  });

  it("starts clean for the next test", () => {
    expect(reportConsoleProblems).not.toThrow();
  });
});

const UNDEFINED_DATA =
  "Query data cannot be undefined. Please make sure to return a value other than undefined from your query function. Affected query key: ";

describe("console guard: undefined query data", () => {
  it("names the query key and still prints the message", () => {
    console.error(`${UNDEFINED_DATA}["settings"]`);
    console.error(`${UNDEFINED_DATA}["settings"]`);
    console.error(`${UNDEFINED_DATA}["dashboard"]`);
    expect(printed).toHaveBeenCalledTimes(3);
    expect(reportConsoleProblems).toThrow(
      /Affected query key: \["settings"\] \(×2\)\n- .*Affected query key: \["dashboard"\] \(×1\)/,
    );
    expect(reportConsoleProblems).not.toThrow();
  });

  it("fails the test in which a query answers undefined", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await expect(queryClient.fetchQuery({ queryKey: ["probe"], queryFn: async () => undefined })).rejects.toThrow(
      "data is undefined",
    );
    expect(reportConsoleProblems).toThrow('Affected query key: ["probe"]');
  });

  it("reports both kinds at once", () => {
    console.error("You called act(async () => ...) without await.");
    console.error(`${UNDEFINED_DATA}["probe"]`);
    expect(reportConsoleProblems).toThrow(/React reported act problems[\s\S]*A query answered undefined/);
  });
});

describe("console guard: jsdom « Not implemented »", () => {
  const notImplemented = (type: string) =>
    Object.assign(new Error("Not implemented: Window's alert() method"), { type });

  it("reports what a virtual console says is not implemented, and nothing else", () => {
    const virtualConsole = new EventEmitter();
    watchJsdom(virtualConsole);
    virtualConsole.emit("jsdomError", notImplemented("css-parsing"));
    expect(reportConsoleProblems).not.toThrow();
    virtualConsole.emit("jsdomError", notImplemented("not-implemented"));
    expect(reportConsoleProblems).toThrow("- Not implemented: Window's alert() method (×1)");
  });

  /** Without the printers of the environment's virtual console: the message provoked here stays out of the log. */
  function silently(run: () => void) {
    const virtualConsole = environmentConsole();
    const printers = (virtualConsole.listeners("jsdomError") as ((error: Error) => void)[]).filter(
      ({ name }) => name !== "keepNotImplemented",
    );
    for (const printer of printers) virtualConsole.off("jsdomError", printer);
    try {
      run();
    } finally {
      for (const printer of printers) virtualConsole.on("jsdomError", printer);
    }
  }

  // `fails`: this passes only if jsdom's message reaches the guard's own hook.
  it.fails("fails the test that uses what jsdom lacks", () => {
    silently(() => window.alert("x"));
  });

  it("starts clean for the next test", () => {
    expect(reportConsoleProblems).not.toThrow();
  });
});
