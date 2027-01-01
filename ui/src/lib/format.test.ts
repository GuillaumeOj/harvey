import { describe, expect, it } from "vitest";
import {
  asLocalDate,
  asUtcInstant,
  formatDate,
  formatDateTime,
  formatDuration,
  formatFileSize,
  formatInteger,
  formatMoney,
  formatPercentBp,
  formatTime,
  formatTimer,
  startOfWeek,
  todayLocalDate,
  WEEK_STARTS_ON,
} from "@/lib/format";

describe("asLocalDate", () => {
  it("accepts real dates, leap days included", () => {
    expect(asLocalDate("2026-11-27")).toBe("2026-11-27");
    expect(asLocalDate("2028-02-29")).toBe("2028-02-29");
  });

  it("rejects malformed and impossible dates", () => {
    for (const bad of [
      "",
      "2026-1-1",
      "27/11/2026",
      "2026-02-30",
      "2027-02-29",
      "2026-13-01",
      "2026-00-10",
      "2026-04-31",
      "2026-11-27T10:00:00Z",
    ]) {
      expect(() => asLocalDate(bad)).toThrow(RangeError);
    }
  });
});

describe("asUtcInstant", () => {
  it("accepts Z and offsets, with or without seconds and fractions", () => {
    for (const ok of [
      "2026-11-27T13:05:00Z",
      "2026-11-27T14:05:00+01:00",
      "2026-11-27T13:05Z",
      "2026-11-27T13:05:00.123Z",
    ]) {
      expect(asUtcInstant(ok)).toBe(ok);
    }
  });

  it("rejects a missing zone, a bare date and garbage", () => {
    for (const bad of [
      "2026-11-27T13:05:00",
      "2026-11-27",
      "now",
      "",
      "2026-13-27T13:05:00Z",
      "2026-11-27T25:05:00Z",
    ]) {
      expect(() => asUtcInstant(bad)).toThrow(RangeError);
    }
  });

  it("rejects impossible fields that Date.parse would roll over", () => {
    for (const bad of [
      "2026-02-30T10:00:00Z",
      "2026-04-31T10:00:00Z",
      "2026-11-27T24:00:00Z",
      "2026-11-27T13:60:00Z",
      "2026-11-27T13:05:60Z",
      "2026-11-27T13:05:00+24:00",
      "2026-11-27T13:05:00+01:60",
    ]) {
      expect(() => asUtcInstant(bad)).toThrow(RangeError);
    }
  });
});

describe("dates and times", () => {
  it("formats a LocalDate by slicing, with no zone shift", () => {
    expect(formatDate(asLocalDate("2026-11-27"))).toBe("27/11/2026");
    expect(formatDate(asLocalDate("2026-01-01"))).toBe("01/01/2026");
  });

  it("formats a UtcInstant in the system zone, 24 h", () => {
    const instant = asUtcInstant("2026-11-27T13:05:00Z");
    const local = new Date(instant);
    const two = (n: number) => String(n).padStart(2, "0");
    const date = `${two(local.getDate())}/${two(local.getMonth() + 1)}/${local.getFullYear()}`;
    const time = `${two(local.getHours())}:${two(local.getMinutes())}`;
    expect(formatDate(instant)).toBe(date);
    expect(formatTime(instant)).toBe(time);
    expect(formatDateTime(instant)).toBe(`${date} ${time}`);
  });

  it("shows midnight as 00:xx, never 24:xx", () => {
    const midnight = new Date(2026, 10, 27, 0, 7).toISOString();
    expect(formatTime(asUtcInstant(midnight))).toBe("00:07");
  });
});

describe("formatInteger", () => {
  it("groups thousands with a narrow no-break space and refuses a fraction", () => {
    expect(formatInteger(1284)).toBe("1\u202f284");
    expect(formatInteger(0)).toBe("0");
    expect(() => formatInteger(1.5)).toThrow(RangeError);
  });
});

describe("formatMoney", () => {
  it("pins the separators: U+202F groups, U+00A0 before €, U+2212 minus", () => {
    expect(formatMoney(123456)).toBe("1\u202f234,56\u00a0€");
    expect(formatMoney(-123456)).toBe("\u22121\u202f234,56\u00a0€");
    expect(formatMoney(0)).toBe("0,00\u00a0€");
    expect(formatMoney(-0)).toBe("0,00\u00a0€");
  });

  it("keeps two digits for the cents and handles big and tiny amounts", () => {
    expect(formatMoney(5)).toBe("0,05\u00a0€");
    expect(formatMoney(-5)).toBe("\u22120,05\u00a0€");
    expect(formatMoney(100)).toBe("1,00\u00a0€");
    expect(formatMoney(123456789012)).toBe("1\u202f234\u202f567\u202f890,12\u00a0€");
  });

  it("throws on a non-integer or unsafe number", () => {
    for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60])
      expect(() => formatMoney(bad)).toThrow(RangeError);
  });
});

describe("formatDuration and formatTimer", () => {
  it("floors to whole minutes", () => {
    expect(formatDuration(3900)).toBe("1 h 05");
    expect(formatDuration(300)).toBe("0 h 05");
    expect(formatDuration(359)).toBe("0 h 05");
    expect(formatDuration(0)).toBe("0 h 00");
    expect(formatDuration(36000 + 59 * 60)).toBe("10 h 59");
  });

  it("formats the running timer, hours past 99 included", () => {
    expect(formatTimer(42 * 60 + 7)).toBe("00:42:07");
    expect(formatTimer(0)).toBe("00:00:00");
    expect(formatTimer(100 * 3600 + 5)).toBe("100:00:05");
    expect(formatTimer(61.9)).toBe("00:01:01");
  });

  it("rejects negative and non-finite durations", () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => formatDuration(bad)).toThrow(RangeError);
      expect(() => formatTimer(bad)).toThrow(RangeError);
    }
  });
});

describe("formatPercentBp", () => {
  it("trims decimals and uses U+202F before %", () => {
    expect(formatPercentBp(2000)).toBe("20\u202f%");
    expect(formatPercentBp(1250)).toBe("12,5\u202f%");
    expect(formatPercentBp(55)).toBe("0,55\u202f%");
    expect(formatPercentBp(0)).toBe("0\u202f%");
    expect(formatPercentBp(10000)).toBe("100\u202f%");
    expect(formatPercentBp(1234500)).toBe("12\u202f345\u202f%");
    expect(formatPercentBp(-250)).toBe("\u22122,5\u202f%");
  });

  it("throws on a non-integer", () => {
    expect(() => formatPercentBp(12.5)).toThrow(RangeError);
  });
});

describe("weeks", () => {
  it("starts on Monday", () => {
    expect(WEEK_STARTS_ON).toBe(1);
  });

  it("returns the Monday on or before a date, across month and year boundaries", () => {
    expect(startOfWeek(asLocalDate("2026-11-27"))).toBe("2026-11-23"); // Friday
    expect(startOfWeek(asLocalDate("2026-11-23"))).toBe("2026-11-23"); // Monday
    expect(startOfWeek(asLocalDate("0050-03-01"))).toBe("0050-02-28"); // years below 100 keep their century
    expect(startOfWeek(asLocalDate("2026-11-29"))).toBe("2026-11-23"); // Sunday
    expect(startOfWeek(asLocalDate("2026-01-01"))).toBe("2025-12-29");
    expect(startOfWeek(asLocalDate("2024-03-01"))).toBe("2024-02-26");
  });

  it("takes today from the system zone", () => {
    expect(todayLocalDate(new Date(2026, 11, 5, 23, 59))).toBe("2026-12-05");
    expect(todayLocalDate(new Date(2026, 0, 1, 0, 0))).toBe("2026-01-01");
    expect(todayLocalDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("Europe/Paris (fixed by the vitest config)", () => {
  it("shows winter and summer offsets", () => {
    expect(formatDateTime(asUtcInstant("2026-01-15T13:05:00Z"))).toBe("15/01/2026 14:05");
    expect(formatDateTime(asUtcInstant("2026-07-15T13:05:00Z"))).toBe("15/07/2026 15:05");
  });

  it("jumps over the spring-forward gap (last Sunday of March, 2026-03-29)", () => {
    expect(formatTime(asUtcInstant("2026-03-29T00:59:00Z"))).toBe("01:59");
    expect(formatTime(asUtcInstant("2026-03-29T01:00:00Z"))).toBe("03:00");
  });

  it("repeats the hour on fall-back (last Sunday of October, 2026-10-25)", () => {
    expect(formatTime(asUtcInstant("2026-10-25T00:30:00Z"))).toBe("02:30");
    expect(formatTime(asUtcInstant("2026-10-25T01:30:00Z"))).toBe("02:30");
    expect(formatTime(asUtcInstant("2026-10-25T02:00:00Z"))).toBe("03:00");
  });

  it("moves the date across local midnight (23:59 / 00:00)", () => {
    expect(formatDateTime(asUtcInstant("2026-11-27T22:59:00Z"))).toBe("27/11/2026 23:59");
    expect(formatDateTime(asUtcInstant("2026-11-27T23:00:00Z"))).toBe("28/11/2026 00:00");
    expect(formatDateTime(asUtcInstant("2026-06-30T22:00:00Z"))).toBe("01/07/2026 00:00");
  });

  it("reads today's date from the local clock around midnight and DST days", () => {
    expect(todayLocalDate(new Date("2026-11-27T22:59:00Z"))).toBe("2026-11-27");
    expect(todayLocalDate(new Date("2026-11-27T23:00:00Z"))).toBe("2026-11-28");
    expect(todayLocalDate(new Date("2026-03-28T23:30:00Z"))).toBe("2026-03-29");
  });

  it("keeps a LocalDate untouched by the zone", () => {
    expect(formatDate(asLocalDate("2026-03-29"))).toBe("29/03/2026");
    expect(startOfWeek(asLocalDate("2026-03-30"))).toBe("2026-03-30");
    expect(startOfWeek(asLocalDate("2026-10-26"))).toBe("2026-10-26");
  });
});

describe("formatFileSize", () => {
  it.each([
    [0, "0\u00a0octets"],
    [999, "999\u00a0octets"],
    [1000, "1\u00a0ko"],
    [999_949, "999,9\u00a0ko"],
    [999_950, "1\u00a0Mo"],
    [12_400_000, "12,4\u00a0Mo"],
    [3_210_000_000, "3,2\u00a0Go"],
  ])("%d", (bytes, text) => expect(formatFileSize(bytes)).toBe(text));
});
