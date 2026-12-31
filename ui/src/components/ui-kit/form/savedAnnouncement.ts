import { t } from "@/i18n";

/** Says « Nom : enregistré » for the fields a save has stored. */
export function savedAnnouncement(labels: readonly string[]): string {
  return labels.length === 1
    ? t("settings.saved_announce", { label: labels[0] ?? "" })
    : t("firm.saved_announce_many", { labels: labels.join(", ") });
}
