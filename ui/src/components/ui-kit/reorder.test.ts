import { describe, expect, it } from "vitest";
import { landingIndex, moveTo, sameMembers } from "./reorder";

describe("moveTo", () => {
  it("moves an id to an index, clamped to the ends", () => {
    expect(moveTo(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveTo(["a", "b", "c"], "b", -3)).toEqual(["b", "a", "c"]);
    expect(moveTo(["a", "b", "c"], "b", 9)).toEqual(["a", "c", "b"]);
  });
});

describe("landingIndex", () => {
  const rows = [
    { top: 0, bottom: 48 },
    { top: 48, bottom: 96 },
    { top: 96, bottom: 144 },
  ];
  it("counts the other rows whose middle is above the pointer", () => {
    expect(landingIndex(rows, -10)).toBe(0);
    expect(landingIndex(rows, 30)).toBe(1);
    expect(landingIndex(rows, 100)).toBe(2);
    expect(landingIndex(rows, 500)).toBe(3);
  });
});

describe("sameMembers", () => {
  it("compares the sets of ids", () => {
    expect(sameMembers(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameMembers(["a", "b"], ["a", "c"])).toBe(false);
    expect(sameMembers(["a"], ["a", "b"])).toBe(false);
  });
});
