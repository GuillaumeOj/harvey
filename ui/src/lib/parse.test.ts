import { describe, expect, it } from "vitest";
import { asLocalDate, formatDate, formatDuration, formatMoneyInput } from "./format";
import { parseDuration, parseLocalDate, parseMoney, parseTime } from "./parse";

const ok = <T>(value: T) => ({ ok: true, value });
const err = (error: string) => ({ ok: false, error });

describe("parseMoney", () => {
  it.each([
    ["1 234,56", 123456],
    ["1\u00a0234,56", 123456],
    ["1\u202f234,56 €", 123456],
    ["1234,5", 123450],
    ["12", 1200],
    ["0,05", 5],
    ["12.5", 1250],
    ["12.50", 1250],
    ["  7,00€ ", 700],
    ["9 999 999 999 999,99", 999999999999999],
    ["0", 0],
  ])("reads %j as %i cents", (input, cents) => {
    expect(parseMoney(input)).toEqual(ok(cents));
  });

  it("reads negatives only when allowed, and never gives -0", () => {
    expect(parseMoney("-1,50")).toEqual(err("form.money.negative"));
    expect(parseMoney("−1 234,56", { allowNegative: true })).toEqual(ok(-123456));
    expect(parseMoney("-0", { allowNegative: true })).toEqual(ok(0));
    expect(Object.is((parseMoney("-0", { allowNegative: true }) as { value: number }).value, -0)).toBe(false);
  });

  it.each([
    ["", "form.money.invalid"],
    ["abc", "form.money.invalid"],
    ["€", "form.money.invalid"],
    [",5", "form.money.invalid"],
    ["12,", "form.money.invalid"],
    [".5", "form.money.invalid"],
    ["12.", "form.money.invalid"],
    ["1.234", "form.money.ambiguous"],
    ["1.234,56", "form.money.ambiguous"],
    ["1,234.56", "form.money.ambiguous"],
    ["1,2,3", "form.money.ambiguous"],
    ["1.2.3", "form.money.ambiguous"],
    ["1,234", "form.money.decimals"],
    ["10,999", "form.money.decimals"],
    ["10 000 000 000 000", "form.money.too_large"],
  ])("rejects %j with %s", (input, error) => {
    expect(parseMoney(input)).toEqual(err(error));
  });

  it("round-trips with formatMoneyInput over generated values", () => {
    for (const cents of [0, 1, 99, 100, 123456, 100000000, 999999999999999, -5, -123456, 7_000_000_001]) {
      expect(parseMoney(formatMoneyInput(cents), { allowNegative: true })).toEqual(ok(cents));
    }
    for (let i = 0, cents = 7; i < 500; i += 1, cents = (cents * 48271) % 1_000_000_000_007) {
      expect(parseMoney(formatMoneyInput(cents))).toEqual(ok(cents));
    }
  });
});

describe("parseDuration", () => {
  it.each([
    ["90", 5400],
    ["1h30", 5400],
    ["1 h 30", 5400],
    ["1H", 3600],
    ["1:30", 5400],
    ["0h05", 300],
    ["2h5", 7500],
    ["0", 0],
    [" 45 ", 2700],
  ])("reads %j as %i s", (input, seconds) => {
    expect(parseDuration(input)).toEqual(ok(seconds));
  });

  it.each([
    ["", "form.duration.invalid"],
    ["abc", "form.duration.invalid"],
    ["1h-3", "form.duration.invalid"],
    ["12345678", "form.duration.invalid"],
    ["1h75", "form.duration.minutes_over_59"],
    ["1:60", "form.duration.minutes_over_59"],
    ["1,5", "form.duration.decimals"],
    ["1.5h", "form.duration.decimals"],
    ["1,5 h", "form.duration.decimals"],
  ])("rejects %j with %s", (input, error) => {
    expect(parseDuration(input)).toEqual(err(error));
  });

  it("round-trips with formatDuration over every minute of three days", () => {
    for (let minutes = 0; minutes < 3 * 24 * 60; minutes += 1) {
      expect(parseDuration(formatDuration(minutes * 60))).toEqual(ok(minutes * 60));
    }
  });
});

describe("parseLocalDate", () => {
  it.each([
    ["25/03/2026", "2026-03-25"],
    ["5/3/2026", "2026-03-05"],
    ["29/02/2024", "2024-02-29"],
    ["01/01/1900", "1900-01-01"],
    ["31/12/2199", "2199-12-31"],
    [" 25/03/2026 ", "2026-03-25"],
  ])("reads %j", (input, date) => {
    expect(parseLocalDate(input)).toEqual(ok(date));
  });

  it.each([
    ["", "form.date.invalid"],
    ["2026-03-25", "form.date.invalid"],
    ["25-03-2026", "form.date.invalid"],
    ["25/03", "form.date.invalid"],
    ["25/03/20266", "form.date.invalid"],
    ["25/03/26", "form.date.year_four_digits"],
    ["25/03/202", "form.date.year_four_digits"],
    ["25/03/1899", "form.date.year_range"],
    ["25/03/2200", "form.date.year_range"],
    ["31/02/2026", "form.date.impossible"],
    ["29/02/2025", "form.date.impossible"],
    ["00/01/2026", "form.date.impossible"],
    ["01/13/2026", "form.date.impossible"],
  ])("rejects %j with %s", (input, error) => {
    expect(parseLocalDate(input)).toEqual(err(error));
  });

  it("round-trips with formatDate over every day of 2023-2025 and the range edges", () => {
    const day = new Date(Date.UTC(2023, 0, 1));
    while (day.getUTCFullYear() < 2026) {
      const iso = day.toISOString().slice(0, 10);
      expect(parseLocalDate(formatDate(asLocalDate(iso)))).toEqual(ok(iso));
      day.setUTCDate(day.getUTCDate() + 1);
    }
    for (const iso of ["1900-01-01", "2199-12-31", "2100-02-28"]) {
      expect(parseLocalDate(formatDate(asLocalDate(iso)))).toEqual(ok(iso));
    }
  });
});

describe("parseTime", () => {
  it.each([
    ["14:05", "14:05"],
    ["9:05", "09:05"],
    ["14h05", "14:05"],
    ["14h", "14:00"],
    ["14H05", "14:05"],
    ["00:00", "00:00"],
    ["23:59", "23:59"],
  ])("reads %j", (input, time) => {
    expect(parseTime(input)).toEqual(ok(time));
  });

  it.each([
    ["", "form.time.invalid"],
    ["14", "form.time.invalid"],
    ["14:5", "form.time.invalid"],
    ["abc", "form.time.invalid"],
    ["24:00", "form.time.out_of_range"],
    ["12:75", "form.time.out_of_range"],
    ["25h", "form.time.out_of_range"],
  ])("rejects %j with %s", (input, error) => {
    expect(parseTime(input)).toEqual(err(error));
  });

  it("round-trips with the HH:MM display over every minute of the day", () => {
    for (let minutes = 0; minutes < 24 * 60; minutes += 1) {
      const shown = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      expect(parseTime(shown)).toEqual(ok(shown));
    }
  });
});
