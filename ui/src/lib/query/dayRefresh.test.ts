import { describe, expect, it } from "vitest";
import { msUntilNextMidnight } from "./dayRefresh";

const HOUR = 3_600_000;

describe("msUntilNextMidnight (Europe/Paris)", () => {
  it("counts to the next local midnight", () => {
    expect(msUntilNextMidnight(new Date(2026, 11, 21, 23, 59, 30))).toBe(30_000);
    expect(msUntilNextMidnight(new Date(2026, 11, 21, 0, 0, 0))).toBe(24 * HOUR);
  });

  it("is 23 hours on the spring-forward day and 25 on the fall-back day", () => {
    expect(msUntilNextMidnight(new Date(2026, 2, 29, 0, 0, 0))).toBe(23 * HOUR);
    expect(msUntilNextMidnight(new Date(2026, 9, 25, 0, 0, 0))).toBe(25 * HOUR);
  });
});
