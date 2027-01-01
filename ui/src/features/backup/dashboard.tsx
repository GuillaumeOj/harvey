import { Check, Clock } from "lucide-react";
import { openSettings } from "@/app/settingsWindow";
import type { BackupAlert, BackupSection_Serialize as BackupSection } from "@/bindings";
import { type ChipTone, StatusChip } from "@/features/dashboard/chrome/StatusChips";
import { Bar } from "@/features/dashboard/chrome/shared";
import { DASHBOARD_ORDER, registerDashboardCard } from "@/features/dashboard/registry";
import { type MessageKey, t } from "@/i18n";
import { isCovered, type StaleKind, staleKind, useBackupStatus } from "@/lib/backup/status";
import { addDays, asUtcInstant, formatTime, todayLocalDate } from "@/lib/format";

const shortDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

/** « aujourd’hui 08:12 », « hier 08:12 », « 12 déc. »: the short form of the chips. */
export function formatChipWhen(at: string, now: Date = new Date()): string {
  const date = new Date(at);
  const day = todayLocalDate(date);
  const today = todayLocalDate(now);
  const time = formatTime(asUtcInstant(at));
  if (day === today) return t("dashboard.backup.when.today", { time });
  if (day === addDays(today, -1)) return t("dashboard.backup.when.yesterday", { time });
  return shortDate.format(date);
}

type Chip = { tone: ChipTone; value: string };

const warning = (key: MessageKey, params?: { count: number }): Chip => ({
  tone: "warning",
  value: t(key, params),
});

function staleChip(stale: StaleKind): Chip {
  if (stale.kind === "days") return warning("dashboard.backup.stale", { count: stale.count });
  return warning(stale.kind === "never" ? "dashboard.backup.never" : "dashboard.backup.failed");
}

/**
 * First match wins (backup-ux.md §7.1). `stale` is `undefined` while its date is not known yet, or while the section
 * has yet to hear of the backup that the status counts.
 */
function chipOf(
  section: BackupSection,
  live: BackupAlert | null | undefined,
  stale: StaleKind | undefined,
): Chip | null {
  if (section.alert === "integrity_failed") return warning("dashboard.backup.integrity");
  if (section.alert === "folder_not_set") return warning("dashboard.backup.no_folder");
  if (live === "folder_unreachable") return warning("dashboard.backup.unreachable");
  // The status is read again on a timer, the section is not: the strip may be first to say it.
  if (section.alert === "stale" || live === "stale") return stale ? staleChip(stale) : null;
  if (section.last_attempt_failed) return warning("dashboard.backup.failed");
  if (!section.recovery_key_saved) return warning("dashboard.backup.key");
  if (section.last_success_at === null) {
    return { tone: "neutral", value: t("dashboard.backup.first") };
  }
  return { tone: "ok", value: formatChipWhen(section.last_success_at) };
}

/**
 * The « Sauvegarde » chip: the dashboard section, completed by the shared status query for what the section does not
 * know yet or at all: a folder that does not answer, a backup gone stale and the date the strip counts from.
 */
export function BackupChip({ section }: { section: BackupSection }) {
  const { data, dataUpdatedAt, isPending } = useBackupStatus();
  const stale = data
    ? isCovered(data, Date.now())
      ? undefined
      : staleKind(data, dataUpdatedAt)
    : isPending
      ? undefined
      : staleKind({ covered_at: section.last_success_at, last_success_at: section.last_success_at }, Date.now());
  const chip = chipOf(section, data?.alert, stale);
  if (!chip) return <Bar className="h-6 w-28 rounded-full" />;
  const icon =
    chip.tone === "ok" ? (
      <Check className="size-3.5 shrink-0 text-statut-succes" aria-hidden="true" />
    ) : (
      <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    );
  return (
    <StatusChip
      tone={chip.tone}
      icon={icon}
      // Without a folder there is no backup to call encrypted.
      label={t(section.alert === "folder_not_set" ? "dashboard.backup.title" : "dashboard.backup.title_encrypted")}
      value={chip.value}
      onPress={() => openSettings("backup")}
    />
  );
}

registerDashboardCard<"backup", BackupSection>({
  id: "backup",
  order: DASHBOARD_ORDER.backup,
  region: "status",
  titleKey: "dashboard.backup.title",
  select: (d) => d.cards.backup as BackupSection | null | undefined,
  component: BackupChip,
});
