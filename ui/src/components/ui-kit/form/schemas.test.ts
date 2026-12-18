import { describe, expect, it } from "vitest";
import { centsSchema, localDateSchema, secondsSchema, timeSchema } from "./schemas";

const valid = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe("wire-value schemas", () => {
  it("cents: safe integers only, negatives allowed", () => {
    expect([123456, -5, 0].map((v) => valid(centsSchema, v))).toEqual([true, true, true]);
    expect([1.5, Number.MAX_SAFE_INTEGER + 1, "12", null, Number.NaN].map((v) => valid(centsSchema, v))).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
  it("seconds: non-negative whole minutes", () => {
    expect([0, 60, 5400].map((v) => valid(secondsSchema, v))).toEqual([true, true, true]);
    expect([-60, 90, 1.5, "60"].map((v) => valid(secondsSchema, v))).toEqual([false, false, false, false]);
  });
  it("local date: a real YYYY-MM-DD", () => {
    expect(["2026-03-25", "2024-02-29"].map((v) => valid(localDateSchema, v))).toEqual([true, true]);
    expect(["2025-02-29", "25/03/2026", "2026-3-5", 20260325, null].map((v) => valid(localDateSchema, v))).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
  it("time: HH:MM, 00:00–23:59", () => {
    expect(["00:00", "14:05", "23:59"].map((v) => valid(timeSchema, v))).toEqual([true, true, true]);
    expect(["24:00", "9:05", "12:60", "14h05"].map((v) => valid(timeSchema, v))).toEqual([false, false, false, false]);
  });
});
