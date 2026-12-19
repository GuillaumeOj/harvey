import { z } from "zod";
import type { MessageKey } from "@/i18n";
import { isRealDate, type LocalDate } from "@/lib/format";

/**
 * Wire-value schemas for page schemas to compose: what the form state holds, never the typed text. Every issue
 * message is a `MessageKey` (the field translates it): `form.required` for a missing value, the field type's own
 * `form.*` key for anything else.
 */
const invalid = (key: MessageKey) => (issue: { input?: unknown }) =>
  issue.input === null || issue.input === undefined ? "form.required" : key;

export const centsSchema = z
  .number({ error: invalid("form.money.invalid") })
  .int("form.money.invalid")
  .safe("form.money.too_large");

export const secondsSchema = z
  .number({ error: invalid("form.duration.invalid") })
  .int("form.duration.invalid")
  .nonnegative("form.duration.invalid")
  .multipleOf(60, "form.duration.invalid");

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const localDateSchema = z.custom<LocalDate>(
  (value) => {
    const match = typeof value === "string" ? LOCAL_DATE.exec(value) : null;
    return match !== null && isRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
  },
  { error: invalid("form.date.invalid") },
);

export const timeSchema = z
  .string({ error: invalid("form.time.invalid") })
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "form.time.invalid");
