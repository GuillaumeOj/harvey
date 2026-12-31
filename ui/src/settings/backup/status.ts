import { CheckIcon, ClockIcon, KeyRoundIcon, type LucideIcon, ShieldAlertIcon, TriangleAlertIcon } from "lucide-react";
import type { BackupFailure } from "@/bindings";
import { t } from "@/i18n";
import { failureAction, failureCause } from "@/lib/backup/messages";
import { type BackupStatus, isStale, lastFailure, staleKind } from "@/lib/backup/status";

/** One line of the status card: its headline, or another problem under it (title only). */
export interface StatusLine {
  id: "integrity" | "no_folder" | "unreachable" | "stale" | "failed" | "key" | "first" | "ok";
  tone: "attention" | "error" | "neutral" | "success";
  icon: LucideIcon;
  title: string;
  body: string;
}

/** What the key group shows (backup-ux.md §4.1). */
export type KeyState = "confirmed" | "unconfirmed" | "unavailable" | "refused";

/**
 * What a key command answered, until the attempt that follows it: `last_attempt` goes on saying `key_unavailable`
 * after the key was put back, and knows nothing of a refusal.
 */
export interface KeyMark {
  state: "restored" | "unavailable" | "refused";
  /** The last attempt when the command answered. */
  attemptAt: string | null;
}

export function keyStateOf(status: BackupStatus, mark: KeyMark | null): KeyState {
  const known = mark?.attemptAt === (status.last_attempt?.at ?? null) ? mark?.state : undefined;
  if (known === "refused" || known === "unavailable") return known;
  if (known !== "restored" && lastFailure(status) === "backup.key_unavailable") return "unavailable";
  return status.recovery_key_saved_at === null ? "unconfirmed" : "confirmed";
}

const sentences = (failure: BackupFailure | null): string =>
  failure ? `${failureCause(failure)} ${failureAction(failure)}` : "";

const attention = { tone: "attention", icon: TriangleAlertIcon } as const;

/** Every problem that is true, the most serious first (§2.2, lines 1 to 7). */
function problemsOf(status: BackupStatus, key: KeyState, now: number): StatusLine[] {
  const failure = lastFailure(status);
  const lines: StatusLine[] = [];
  if (status.alert === "integrity_failed") {
    lines.push({
      id: "integrity",
      tone: "error",
      icon: ShieldAlertIcon,
      title: t("backup.status.integrity.title"),
      body: t("backup.status.integrity.body"),
    });
  }
  if (status.folder_state === "not_set") {
    // One thing at a time: the folder comes before everything about the backups in it.
    lines.push({
      ...attention,
      id: "no_folder",
      title: t("backup.status.no_folder.title"),
      body: t("backup.status.no_folder.body"),
    });
    return lines;
  }
  const unreachable = status.folder_state === "unreachable";
  if (unreachable) {
    lines.push({
      ...attention,
      id: "unreachable",
      title: t("backup.status.unreachable.title"),
      // Rust says « unreachable » of a read-only folder too, and plugging the disk in again would not help.
      body: failure === "backup.folder_not_writable" ? sentences(failure) : failureAction("backup.folder_unreachable"),
    });
  }
  const stale = isStale(status, now) ? staleKind(status, now) : null;
  if (stale && stale.kind !== "failed") {
    lines.push({
      ...attention,
      id: "stale",
      title:
        stale.kind === "days" ? t("backup.status.stale.title", { count: stale.count }) : t("backup.status.never.title"),
      body: sentences(failure) || t("backup.status.stale.body"),
    });
  } else if (failure && !saidAbove(failure, status.alert === "integrity_failed", unreachable)) {
    lines.push({ ...attention, id: "failed", title: t("backup.status.failed.title"), body: sentences(failure) });
  }
  if (key === "unconfirmed") {
    lines.push({
      ...attention,
      id: "key",
      icon: KeyRoundIcon,
      title: t("backup.status.key.title"),
      body: t("backup.status.key.body"),
    });
  }
  return lines;
}

/** The failure is what a line above it already says. */
const saidAbove = (failure: BackupFailure, integrity: boolean, unreachable: boolean): boolean =>
  (integrity && failure === "backup.integrity_failed") ||
  (unreachable && (failure === "backup.folder_unreachable" || failure === "backup.folder_not_writable"));

/** The headline of the status card, and the other problems. `now`: when the status was read. */
export function statusLines(
  status: BackupStatus,
  key: KeyState,
  now: number,
): { headline: StatusLine; others: StatusLine[] } {
  const [first, ...others] = problemsOf(status, key, now);
  if (first) return { headline: first, others };
  if (status.last_attempt === null) {
    return {
      headline: {
        id: "first",
        tone: "neutral",
        icon: ClockIcon,
        title: t("backup.status.first.title"),
        body: t("backup.status.first.body"),
      },
      others: [],
    };
  }
  const unchanged = status.last_attempt.outcome.kind === "skipped_no_change";
  return {
    headline: {
      id: "ok",
      tone: "success",
      icon: CheckIcon,
      title: t("backup.status.ok.title"),
      body: t(unchanged ? "backup.status.ok.unchanged" : "backup.status.ok.body"),
    },
    others: [],
  };
}
