import { t } from "@/i18n";
import { formatDate, type LocalDate, localDateOf } from "@/lib/format";

/** The period of an affiliation as its row says it (contacts-ux.md §7.1); `""` without any date. */
export function periodText(start: string | null, end: string | null): string {
  const date = (value: string) => formatDate(value as LocalDate);
  if (start && end) return t("contacts.affiliation.range", { start: date(start), end: date(end) });
  if (end) return t("contacts.affiliation.until", { date: date(end) });
  if (!start) return "";
  const now = new Date();
  const today = localDateOf(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return t(start > today ? "contacts.affiliation.from" : "contacts.affiliation.since", { date: date(start) });
}
