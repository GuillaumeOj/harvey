import { describe, expect, it } from "vitest";
import { percentile, summarise } from "./stats";

describe("percentile", () => {
  it("uses the nearest rank", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(values, 50)).toBe(50);
    expect(percentile(values, 95)).toBe(95);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBe(0);
  });
});

describe("summarise", () => {
  it("sorts, rounds and counts", () => {
    expect(summarise([3.33, 1, 2, 10])).toEqual({ n: 4, p50: 2, p95: 10, max: 10 });
    expect(summarise([])).toEqual({ n: 0, p50: 0, p95: 0, max: 0 });
  });
});
