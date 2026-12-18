import { z } from "zod";
import { isRealDate, type LocalDate } from "@/lib/format";

/** Wire-value schemas for page schemas to compose: what the form state holds, never the typed text. */
export const centsSchema = z.number().int().safe();
export const secondsSchema = z.number().int().safe().nonnegative().multipleOf(60);

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const localDateSchema = z.custom<LocalDate>((value) => {
  const match = typeof value === "string" ? LOCAL_DATE.exec(value) : null;
  return match !== null && isRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
});

export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
