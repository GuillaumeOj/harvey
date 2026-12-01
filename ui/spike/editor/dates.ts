/** `YYYY-MM-DD`, the format of the `date` inline content prop. */
export const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Local calendar date as `YYYY-MM-DD` (the `date` inline content prop). */
export function isoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}
