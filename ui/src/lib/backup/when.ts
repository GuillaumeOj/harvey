import { t } from "@/i18n";
import { addDays, asUtcInstant, formatDate, formatTime, todayLocalDate } from "@/lib/format";

/** « 31/12/2026 à 08:12 »: in the lists, and after « du », where « aujourd’hui » is not French. */
export function formatWhenDate(at: string): string {
  const instant = asUtcInstant(at);
  return t("backup.when.date", { date: formatDate(instant), time: formatTime(instant) });
}

/** « aujourd’hui à 08:12 », « hier à … », « demain à … », else the date (backup-ux.md §2.6). */
export function formatWhen(at: string, now: Date = new Date()): string {
  const day = todayLocalDate(new Date(at));
  const today = todayLocalDate(now);
  const time = formatTime(asUtcInstant(at));
  if (day === today) return t("backup.when.today", { time });
  if (day === addDays(today, -1)) return t("backup.when.yesterday", { time });
  if (day === addDays(today, 1)) return t("backup.when.tomorrow", { time });
  return formatWhenDate(at);
}
