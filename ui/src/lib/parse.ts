/**
 * Strict, integer-only parsers behind the form fields (spec decision 10). They never go through floating point and
 * reject ambiguous input instead of guessing. Each one round-trips with its formatter in `format.ts`
 * (`formatMoneyInput`, `formatDuration`, `formatDate`, and the `"HH:MM"` wire value itself for time).
 * Parsers reject `""`: an empty optional field is handled by the field, not here.
 */
import type { MessageKey } from "@/i18n";
import { isRealDate, type LocalDate } from "./format";

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: MessageKey };

const ok = <T>(value: T): ParseResult<T> => ({ ok: true, value });
const fail = (error: MessageKey): ParseResult<never> => ({ ok: false, error });

/** Space, NBSP, NNBSP: the group separators of `fr-FR`. */
const GROUP_SPACES = /[\s\u00a0\u202f]/g;
const MAX_INTEGER_DIGITS = 13;

/** « 1 234,56 » → 123456 cents. See decision 10 for what is accepted. */
export function parseMoney(input: string, opts: { allowNegative?: boolean } = {}): ParseResult<number> {
  let text = input.trim().replace(/\s*€$/, "");
  let negative = false;
  if (text.startsWith("-") || text.startsWith("\u2212")) {
    if (!opts.allowNegative) return fail("form.money.negative");
    negative = true;
    text = text.slice(1);
  }
  text = text.replace(GROUP_SPACES, "");
  if (!/^[\d.,]+$/.test(text) || !/\d/.test(text)) return fail("form.money.invalid");

  const commas = text.split(",").length - 1;
  const dots = text.split(".").length - 1;
  let whole: string;
  let fraction = "";
  if (commas === 0 && dots === 0) {
    whole = text;
  } else if (commas === 1 && dots === 0) {
    [whole = "", fraction = ""] = text.split(",");
    if (whole === "" || fraction === "") return fail("form.money.invalid");
    if (fraction.length > 2) return fail("form.money.decimals");
  } else if (commas === 0 && dots === 1) {
    [whole = "", fraction = ""] = text.split(".");
    if (whole === "" || fraction.length === 0 || fraction.length > 2) {
      return fail(whole === "" || fraction.length === 0 ? "form.money.invalid" : "form.money.ambiguous");
    }
  } else {
    return fail("form.money.ambiguous");
  }

  if (whole.replace(/^0+/, "").length > MAX_INTEGER_DIGITS) return fail("form.money.too_large");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return ok(negative && cents !== 0 ? -cents : cents);
}

const MAX_DURATION_DIGITS = 7;

/** « 90 », « 1h30 », « 1 h 30 », « 1h », « 1:30 », « 0h05 » → seconds (whole minutes). */
export function parseDuration(input: string): ParseResult<number> {
  const text = input.trim().toLowerCase();
  if (/^\d+\s*[.,]\s*\d+\s*h?$/.test(text)) return fail("form.duration.decimals");

  let hours = 0;
  let minutes: number;
  const bare = /^(\d+)$/.exec(text);
  const hm = /^(\d+)\s*h\s*(\d{1,2})?$/.exec(text) ?? /^(\d+):(\d{2})$/.exec(text);
  if (bare) {
    minutes = Number(bare[1]);
  } else if (hm) {
    hours = Number(hm[1]);
    minutes = Number(hm[2] ?? 0);
    if (minutes > 59) return fail("form.duration.minutes_over_59");
  } else {
    return fail("form.duration.invalid");
  }
  const digits = (bare ?? hm)?.[1]?.length ?? 0;
  if (digits > MAX_DURATION_DIGITS) return fail("form.duration.invalid");
  return ok((hours * 60 + minutes) * 60);
}

const MIN_YEAR = 1900;
const MAX_YEAR = 2199;
const pad2 = (n: number) => String(n).padStart(2, "0");

/** « 25/03/2026 » (or « 5/3/2026 ») → `LocalDate`, checked against the real calendar, never via `new Date`. */
export function parseLocalDate(input: string): ParseResult<LocalDate> {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{1,4})$/.exec(input.trim());
  if (!match) return fail("form.date.invalid");
  const [, d = "", m = "", y = ""] = match;
  if (y.length < 4) return fail("form.date.year_four_digits");
  const [day, month, year] = [Number(d), Number(m), Number(y)];
  if (year < MIN_YEAR || year > MAX_YEAR) return fail("form.date.year_range");
  if (!isRealDate(year, month, day)) return fail("form.date.impossible");
  return ok(`${y}-${pad2(month)}-${pad2(day)}` as LocalDate);
}

/** « 14:05 », « 9:05 », « 14h05 », « 14h » → `"HH:MM"`, 00:00–23:59. */
export function parseTime(input: string): ParseResult<string> {
  const match = /^(\d{1,2})(?:[:h](\d{2})|h)$/.exec(input.trim().toLowerCase());
  if (!match) return fail("form.time.invalid");
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (hours > 23 || minutes > 59) return fail("form.time.out_of_range");
  return ok(`${pad2(hours)}:${pad2(minutes)}`);
}
