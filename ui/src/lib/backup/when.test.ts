import { describe, expect, it } from "vitest";
import { formatWhen, formatWhenDate } from "./when";

describe("formatWhen", () => {
  const now = new Date("2026-12-31T11:00:00Z");
  it.each([
    ["2026-12-31T07:12:00Z", "aujourd’hui à 08:12"],
    ["2026-12-30T17:40:00Z", "hier à 18:40"],
    ["2026-12-31T23:30:00Z", "demain à 00:30"],
    ["2026-12-28T17:22:00Z", "28/12/2026 à 18:22"],
  ])("%s", (at, text) => expect(formatWhen(at, now)).toBe(text));

  it("always gives the date after « du »", () => {
    expect(formatWhenDate("2026-12-31T07:12:00Z")).toBe("31/12/2026 à 08:12");
  });
});
