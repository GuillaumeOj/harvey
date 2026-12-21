/**
 * Date helpers of the `@date` menu and picker (spec §3.10–3.12). Everything is a `LocalDate` and calendar-field
 * arithmetic (`addDays` from `lib/format`), never milliseconds: DST days and midnight stay exact. "Today" is read from
 * the system zone at the call, so callers read it when the entry is chosen.
 */
import {
  addDays,
  dateParts,
  type LocalDate,
  localDateOf,
  startOfWeek,
  todayLocalDate,
  WEEK_STARTS_ON,
} from "@/lib/format";

export { addDays, WEEK_STARTS_ON };

/** Any Monday: the names of the week do not depend on the clock. */
const REFERENCE_MONDAY = localDateOf(2026, 1, 5);
const WEEKS_IN_GRID = 6;
const DAYS_IN_WEEK = 7;

const utc = (d: LocalDate): Date => {
  const [year, month, day] = dateParts(d);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
};

const longFormat = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" });
const weekdayFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "long", timeZone: "UTC" });

export const today = (now: Date = new Date()): LocalDate => todayLocalDate(now);

export const tomorrow = (now: Date = new Date()): LocalDate => addDays(today(now), 1);

/** The first Monday strictly after today: on a Monday, +7 days. */
export const nextMonday = (now: Date = new Date()): LocalDate => addDays(startOfWeek(today(now)), 7);

export type MonthCell = { date: LocalDate; inMonth: boolean };

/**
 * The picker's grid for `month` (1-12) of `year`: always 6 weeks of 7 days, Monday first, so the popover never
 * changes height. Days of the neighbouring months are included and flagged `inMonth: false`.
 */
export function monthGrid(year: number, month: number): MonthCell[][] {
  const first = localDateOf(year, month, 1);
  const [, firstMonth] = dateParts(first);
  const start = startOfWeek(first);
  return Array.from({ length: WEEKS_IN_GRID }, (_, week) =>
    Array.from({ length: DAYS_IN_WEEK }, (_, day) => {
      const date = addDays(start, week * DAYS_IN_WEEK + day);
      return { date, inMonth: dateParts(date)[1] === firstMonth };
    }),
  );
}

/** « décembre » for month 1-12. */
export const frenchMonthName = (month: number): string => monthFormat.format(utc(localDateOf(2026, month, 1)));

/** « décembre 2026 », the picker's title. */
export const monthTitle = (year: number, month: number): string => `${frenchMonthName(month)} ${year}`;

/** The seven weekday names of a grid row, Monday first (« lundi »…« dimanche »). */
export const weekdayNames = (): string[] =>
  Array.from({ length: DAYS_IN_WEEK }, (_, i) => weekdayFormat.format(utc(addDays(REFERENCE_MONDAY, i))));

/** « vendredi 27 novembre 2026 »: the chip's `aria-label` and the picker's day names. */
export const longDateLabel = (d: LocalDate): string => longFormat.format(utc(d));

/** `d` moved by `months`, the day clamped to the target month's length (31 oct + 1 → 30 nov). */
export function addMonths(d: LocalDate, months: number): LocalDate {
  const [year, month, day] = dateParts(d);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  const lastDay = dateParts(localDateOf(targetYear, targetMonth + 1, 0))[2];
  return localDateOf(targetYear, targetMonth, Math.min(day, lastDay));
}
