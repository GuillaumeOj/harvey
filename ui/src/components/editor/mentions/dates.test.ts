import { afterEach, describe, expect, it, vi } from "vitest";
import { asLocalDate } from "@/lib/format";
import {
  addMonths,
  frenchMonthName,
  longDateLabel,
  monthGrid,
  monthTitle,
  nextMonday,
  today,
  tomorrow,
  weekdayNames,
} from "./dates";

const d = asLocalDate;
afterEach(() => vi.useRealTimers());

describe("shortcuts", () => {
  it("reads today from the clock at the call", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 19, 10, 0));
    expect(today()).toBe("2026-12-19");
    vi.setSystemTime(new Date(2026, 11, 20, 0, 0, 1));
    expect(today()).toBe("2026-12-20");
  });

  it("is exact around midnight", () => {
    expect(today(new Date(2026, 10, 27, 23, 59, 59))).toBe("2026-11-27");
    expect(tomorrow(new Date(2026, 10, 27, 23, 59, 59))).toBe("2026-11-28");
    expect(today(new Date(2026, 10, 28, 0, 0, 0))).toBe("2026-11-28");
  });

  it("adds a calendar day across month and year ends", () => {
    expect(tomorrow(new Date(2026, 11, 31, 12))).toBe("2027-01-01");
    expect(tomorrow(new Date(2028, 1, 28, 12))).toBe("2028-02-29");
  });

  it("is exact on the DST Sundays of Europe/Paris (March 29 and October 25, 2026)", () => {
    // 23 h and 25 h days: a 86 400 000 ms step would land on the wrong date.
    expect(tomorrow(new Date(2026, 2, 28, 23, 30))).toBe("2026-03-29");
    expect(tomorrow(new Date(2026, 2, 29, 23, 30))).toBe("2026-03-30");
    expect(nextMonday(new Date(2026, 2, 29, 12))).toBe("2026-03-30");
    expect(tomorrow(new Date(2026, 9, 24, 23, 30))).toBe("2026-10-25");
    expect(tomorrow(new Date(2026, 9, 25, 23, 30))).toBe("2026-10-26");
    expect(nextMonday(new Date(2026, 9, 25, 0, 30))).toBe("2026-10-26");
  });

  it("nextMonday is strictly after today: a Monday gives +7", () => {
    expect(nextMonday(new Date(2026, 11, 21, 9))).toBe("2026-12-28"); // Monday
    expect(nextMonday(new Date(2026, 11, 20, 9))).toBe("2026-12-21"); // Sunday
    expect(nextMonday(new Date(2026, 11, 22, 9))).toBe("2026-12-28"); // Tuesday
    expect(nextMonday(new Date(2026, 11, 26, 9))).toBe("2026-12-28"); // Saturday
  });
});

describe("monthGrid", () => {
  it("has 6 weeks of 7 days, Monday first", () => {
    const grid = monthGrid(2026, 12);
    expect(grid).toHaveLength(6);
    expect(grid.every((week) => week.length === 7)).toBe(true);
    expect(grid[0]?.[0]?.date).toBe("2026-11-30"); // 1 Dec 2026 is a Tuesday
    expect(grid[5]?.[6]?.date).toBe("2027-01-10");
  });

  it("flags the days of the month", () => {
    const flat = monthGrid(2026, 12).flat();
    expect(flat.filter((c) => c.inMonth).map((c) => c.date)).toHaveLength(31);
    expect(flat[0]?.inMonth).toBe(false);
  });

  it("starts the week on the 1st when it is a Monday", () => {
    expect(monthGrid(2026, 6)[0]?.[0]).toEqual({ date: "2026-06-01", inMonth: true });
  });

  it("handles February of a leap year", () => {
    expect(
      monthGrid(2028, 2)
        .flat()
        .filter((c) => c.inMonth),
    ).toHaveLength(29);
  });
});

describe("French names", () => {
  it("names months and titles the picker", () => {
    expect(frenchMonthName(1)).toBe("janvier");
    expect(frenchMonthName(8)).toBe("août");
    expect(frenchMonthName(12)).toBe("décembre");
    expect(monthTitle(2026, 12)).toBe("décembre 2026");
  });

  it("lists weekdays Monday first", () => {
    expect(weekdayNames()).toEqual(["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]);
  });

  it("builds the long label", () => {
    expect(longDateLabel(d("2026-11-27"))).toBe("vendredi 27 novembre 2026");
    expect(longDateLabel(d("2026-12-20"))).toBe("dimanche 20 décembre 2026");
  });
});

describe("addMonths", () => {
  it("clamps the day to the target month", () => {
    expect(addMonths(d("2026-10-31"), 1)).toBe("2026-11-30");
    expect(addMonths(d("2026-01-31"), 1)).toBe("2026-02-28");
  });
  it("crosses years both ways", () => {
    expect(addMonths(d("2026-12-15"), 1)).toBe("2027-01-15");
    expect(addMonths(d("2026-01-15"), -1)).toBe("2025-12-15");
    expect(addMonths(d("2026-03-15"), -12)).toBe("2025-03-15");
  });
});
