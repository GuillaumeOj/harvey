import { describe, expect, it } from "vitest";
import { tag } from "@/test/clients";
import { prospectSegments } from "./prospectSegments";

const section = (...counts: number[]) => ({ statuses: counts.map((count, i) => ({ status: tag(`s${i}`), count })) });
const read = (...counts: number[]) => {
  const { total, segments } = prospectSegments(section(...counts));
  return { total, segments: segments.map(({ status, count, share }) => [status?.id ?? "other", count, share]) };
};

describe("prospectSegments", () => {
  it("keeps the order of the list, with shares that add up to 100", () => {
    expect(read(1, 1, 1)).toEqual({
      total: 3,
      segments: [
        ["s0", 1, 34],
        ["s1", 1, 33],
        ["s2", 1, 33],
      ],
    });
    // The largest remainders take the points, not the first statuses.
    expect(read(4, 3, 2, 3).segments.map(([, , share]) => share)).toEqual([33, 25, 17, 25]);
    expect(read(1, 2, 4).segments.map(([, , share]) => share)).toEqual([14, 29, 57]);
  });

  it("leaves out a status without a prospect", () => {
    expect(read(2, 0).segments).toEqual([["s0", 2, 100]]);
    expect(read()).toEqual({ total: 0, segments: [] });
  });

  it("shows six statuses, and folds past six all but the five largest, in list order, into « Autres »", () => {
    expect(read(1, 1, 1, 1, 1, 1).segments).toHaveLength(6);
    const { total, segments } = read(1, 5, 2, 3, 1, 4, 6);
    expect(total).toBe(22);
    expect(segments.map(([id, count]) => [id, count])).toEqual([
      ["s1", 5],
      ["s2", 2],
      ["s3", 3],
      ["s5", 4],
      ["s6", 6],
      ["other", 2],
    ]);
    expect(segments.reduce((sum, [, , share]) => sum + Number(share), 0)).toBe(100);
  });
});
