import { act, render } from "@testing-library/react";
import { useState } from "react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportActProblems, watchConsoleError } from "./actGuard";

// A second guard over a silent printer: the warnings provoked here stay out of the log.
const original = console.error;
const printed = vi.fn();
console.error = printed;
watchConsoleError();
afterAll(() => {
  console.error = original;
});
beforeEach(() => printed.mockClear());

let update: () => void = () => {};
function Probe() {
  const [count, setCount] = useState(0);
  update = () => setCount((n) => n + 1);
  return <p>{count}</p>;
}

describe("act guard", () => {
  it("reports an update outside act, names the component and still prints it", () => {
    render(<Probe />);
    update();
    update();
    expect(printed).toHaveBeenCalledWith(expect.stringContaining("not wrapped in act("), "Probe");
    expect(reportActProblems).toThrow(/An update to Probe inside a test was not wrapped in act\(\.\.\.\)\. \(×2\)/);
    expect(reportActProblems).not.toThrow();
  });

  it.each([
    "The current testing environment is not configured to support act(...)",
    "You seem to have overlapping act() calls, this is not supported.",
    "You called act(async () => ...) without await.",
    "A component suspended inside an `act` scope, but the `act` call was not awaited.",
  ])("reports « %s »", (message) => {
    console.error(message);
    expect(reportActProblems).toThrow(message);
  });

  it("ignores another console.error", () => {
    console.error("Failed to load %s", "act");
    expect(printed).toHaveBeenCalledWith("Failed to load %s", "act");
    expect(reportActProblems).not.toThrow();
  });

  it("keeps watching after a test's spy is restored", () => {
    vi.spyOn(console, "error");
    vi.restoreAllMocks();
    console.error("You called act(async () => ...) without await.");
    expect(reportActProblems).toThrow("without await");
  });

  it("stays quiet for an update inside act", () => {
    render(<Probe />);
    act(() => update());
    expect(reportActProblems).not.toThrow();
  });

  // `fails`: these pass only if the guard's own hook fails them.
  it.fails("fails the test that updates outside act", () => {
    render(<Probe />);
    update();
  });

  describe("at teardown", () => {
    // Returned by `beforeEach`: runs after every `afterEach`.
    beforeEach(() => () => update());
    afterEach(() => update());

    it.fails("fails the test for an update while it is torn down", () => {
      render(<Probe />);
    });
  });

  it("starts clean for the next test", () => {
    expect(reportActProblems).not.toThrow();
  });
});
