/**
 * `fr-FR` formatting for dates, times, money, durations and percentages (§9.3, NFR-05). Integers only for money and
 * percentages: cents and basis points are split with integer arithmetic, never divided into floats. `*_date` columns
 * are `LocalDate` and never go through `new Date()` (no zone shift); `*_at` columns are `UtcInstant`.
 */

export type LocalDate = string & { readonly __brand: "LocalDate" };
export type UtcInstant = string & { readonly __brand: "UtcInstant" };

const NBSP = "\u00a0";
const NARROW_NBSP = "\u202f";
const MINUS = "\u2212";

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Date, hour, minute, optional second and fraction, then `Z` or an offset's hours and minutes. */
const UTC_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

const grouped = new Intl.NumberFormat("fr-FR", { useGrouping: true, maximumFractionDigits: 0 });
const oneDigit = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const shortDateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** `Date.UTC` maps years 0-99 to 1900-1999; this keeps the year as written. */
function utcDate(year: number, monthIndex: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, day);
  return date;
}

function daysInMonth(year: number, month: number): number {
  return utcDate(year, month, 0).getUTCDate();
}

/** Month 1-12 and a day that exists in that month (`2026-02-30` does not). */
export function isRealDate(year: number, month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** Brands a `YYYY-MM-DD` string; throws on a malformed or impossible date (`2026-02-30`). */
export function asLocalDate(s: string): LocalDate {
  const match = LOCAL_DATE.exec(s);
  if (!match || !isRealDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
    throw new RangeError(`Invalid local date: ${s}`);
  }
  return s as LocalDate;
}

/**
 * Brands an ISO-8601 instant; throws unless it ends in `Z` or an offset and every field is in range. Checked before
 * `Date.parse`, which rolls `2026-02-30` over to March and reads `24:00` as the next midnight.
 */
export function asUtcInstant(s: string): UtcInstant {
  const m = UTC_INSTANT.exec(s);
  const n = (i: number) => Number(m?.[i] ?? 0);
  const valid =
    m !== null &&
    isRealDate(n(1), n(2), n(3)) &&
    n(4) <= 23 &&
    n(5) <= 59 &&
    n(6) <= 59 &&
    n(7) <= 23 &&
    n(8) <= 59 &&
    !Number.isNaN(Date.parse(s));
  if (!valid) throw new RangeError(`Invalid UTC instant: ${s}`);
  return s as UtcInstant;
}

const isLocalDate = (d: LocalDate | UtcInstant): d is LocalDate => LOCAL_DATE.test(d);

/** « 27/11/2026 ». A `LocalDate` is sliced as is; a `UtcInstant` is shown in the system zone. */
export function formatDate(d: LocalDate | UtcInstant): string {
  if (isLocalDate(d)) return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  return dateFormat.format(new Date(d));
}

/** « 16 déc. », system zone. */
export function formatShortDate(date: Date): string {
  return shortDateFormat.format(date);
}

/** « 14:05 », 24 h, system zone. */
export function formatTime(i: UtcInstant): string {
  return timeFormat.format(new Date(i));
}

/** « 27/11/2026 14:05 ». */
export function formatDateTime(i: UtcInstant): string {
  return `${formatDate(i)} ${formatTime(i)}`;
}

function requireInteger(n: number, what: string): void {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${what} must be a safe integer, got ${n}`);
}

/** « 1 284 » (U+202F groups). */
export function formatInteger(n: number): string {
  requireInteger(n, "n");
  return grouped.format(n);
}

/** « 1 234,56 € » (U+202F groups, U+00A0 before €), « −1 234,56 € » for a debit. `cents` must be an integer. */
export function formatMoney(cents: number): string {
  requireInteger(cents, "cents");
  const abs = Math.abs(cents);
  const sign = cents < 0 ? MINUS : "";
  return `${sign}${grouped.format(Math.trunc(abs / 100))},${pad(abs % 100)}${NBSP}€`;
}

/** `formatMoney` without the trailing « € »: what a money field shows while it is edited, re-parsable. */
export function formatMoneyInput(cents: number): string {
  return formatMoney(cents).replace(`${NBSP}€`, "");
}

function requireDuration(seconds: number): void {
  if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError(`seconds must be >= 0, got ${seconds}`);
}

/** « 1 h 05 »: whole minutes, floored. */
export function formatDuration(seconds: number): string {
  requireDuration(seconds);
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)} h ${pad(minutes % 60)}`;
}

/** « 00:42:07 ». Hours may exceed 99. */
export function formatTimer(seconds: number): string {
  requireDuration(seconds);
  const whole = Math.floor(seconds);
  return `${pad(Math.floor(whole / 3600))}:${pad(Math.floor(whole / 60) % 60)}:${pad(whole % 60)}`;
}

/** Basis points as a percentage: 2000 → « 20 % », 1250 → « 12,5 % », 55 → « 0,55 % » (U+202F before %). */
export function formatPercentBp(bp: number): string {
  requireInteger(bp, "bp");
  const abs = Math.abs(bp);
  const hundredths = pad(abs % 100).replace(/0+$/, "");
  const fraction = hundredths === "" ? "" : `,${hundredths}`;
  return `${bp < 0 ? MINUS : ""}${grouped.format(Math.trunc(abs / 100))}${fraction}${NARROW_NBSP}%`;
}

const SIZE_UNITS = ["octets", "ko", "Mo", "Go", "To"] as const;

/** A file size in decimal units, as the Finder: « 12,4 Mo » (U+00A0 before the unit). */
export function formatFileSize(bytes: number): string {
  requireInteger(bytes, "bytes");
  let value = bytes;
  let unit = 0;
  // 999,95 ko would round to « 1 000 ko ».
  while (value >= (unit === 0 ? 1000 : 999.95) && unit < SIZE_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${oneDigit.format(value)}${NBSP}${SIZE_UNITS[unit]}`;
}

/** Weeks start on Monday (FR-142). */
export const WEEK_STARTS_ON = 1;

/** The calendar date `year-month-day` (month 1-12; out-of-range days roll over: day 0 is the previous month's last). */
export function localDateOf(year: number, month: number, day: number): LocalDate {
  const date = utcDate(year, month - 1, day);
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` as LocalDate;
}

/** Year, month (1-12) and day of a `LocalDate`. */
export function dateParts(d: LocalDate): [year: number, month: number, day: number] {
  const [year = 0, month = 1, day = 1] = d.split("-").map(Number);
  return [year, month, day];
}

/** `d` moved by `days` calendar days. Pure calendar arithmetic on the date's own digits. */
export function addDays(d: LocalDate, days: number): LocalDate {
  const [year, month, day] = dateParts(d);
  return localDateOf(year, month, day + days);
}

/** The Monday on or before `d`. */
export function startOfWeek(d: LocalDate): LocalDate {
  const [year, month, day] = dateParts(d);
  return addDays(d, -((utcDate(year, month - 1, day).getUTCDay() - WEEK_STARTS_ON + 7) % 7));
}

/** Today's date in the system zone. */
export function todayLocalDate(now: Date = new Date()): LocalDate {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` as LocalDate;
}

/** Whether `date` is today or yesterday in the system zone; `null` for any other day. */
export function recentDay(date: Date, now: Date = new Date()): "today" | "yesterday" | null {
  const day = todayLocalDate(date);
  const today = todayLocalDate(now);
  if (day === today) return "today";
  return day === addDays(today, -1) ? "yesterday" : null;
}
