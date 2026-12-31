import { useQueryClient } from "@tanstack/react-query";
import { Check, LoaderCircle, type LucideIcon, ShieldAlert, TriangleAlert } from "lucide-react";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { openSettings } from "@/app/settingsWindow";
import type { BackupAlert } from "@/bindings";
import { useLiveRegion } from "@/components/editor/live-region";
import { toast } from "@/components/ui-kit";
import { GHOST_BUTTON, ON_TINT_SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { backupErrorMessage, failureCause } from "@/lib/backup/messages";
import {
  BACKUP_STATUS_KEY,
  type BackupStatus,
  isStuck,
  lastFailure,
  staleKind,
  useBackupStatus,
} from "@/lib/backup/status";
import { ICON } from "@/lib/controlClasses";
import { appErrorOf } from "@/lib/errors";
import { useLostFocus } from "@/lib/focus";
import { unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";

/** Read by the toaster. */
const STRIP_HEIGHT_VAR = "--bandeau-alerte-hauteur";

/** How long « Sauvegarde terminée » stays before the strip leaves. */
export const DONE_MS = 4000;

const TONES = {
  attention: { strip: "bg-statut-attention-fond", icon: "text-statut-attention" },
  error: { strip: "bg-statut-erreur-fond", icon: "text-statut-erreur" },
  success: { strip: "bg-statut-succes-fond", icon: "text-statut-succes" },
} as const;

interface Variant {
  /** Announced when it changes. */
  id: string;
  tone: keyof typeof TONES;
  icon: LucideIcon;
  title: string;
  body: string | null;
  /** « Sauvegarder maintenant » can help. */
  canBackUp: boolean;
}

/** What the strip says for `alert` (backup-ux.md §6). `now`: when the status was read. */
function variantOf(alert: BackupAlert, status: BackupStatus, now: number): Variant {
  const failure = lastFailure(status);
  const attention = { tone: "attention", icon: TriangleAlert, canBackUp: true } as const;
  switch (alert) {
    case "integrity_failed":
      return {
        id: alert,
        tone: "error",
        icon: ShieldAlert,
        title: t("backup.banner.integrity.title"),
        body: t("backup.banner.integrity.body"),
        canBackUp: false,
      };
    case "folder_not_set":
      return {
        ...attention,
        id: alert,
        title: t("backup.banner.no_folder.title"),
        body: t("backup.banner.no_folder.body"),
        canBackUp: false,
      };
    case "folder_unreachable":
      return {
        ...attention,
        id: alert,
        title: t("backup.banner.unreachable.title"),
        body:
          // A read-only folder does not answer either, and plugging the disk in again would not help.
          failure === "backup.folder_not_writable"
            ? failureCause(failure)
            : t(
                status.folder?.kind === "external"
                  ? "backup.banner.unreachable.body_external"
                  : "backup.banner.unreachable.body",
              ),
        canBackUp: !isStuck(status),
      };
    case "stale": {
      const stale = staleKind(status, now);
      return {
        ...attention,
        id: `stale.${stale.kind}`,
        title:
          stale.kind === "days"
            ? t("backup.banner.stale.title", { count: stale.count })
            : t(stale.kind === "never" ? "backup.banner.never.title" : "backup.banner.failed.title"),
        body: failure && failureCause(failure),
      };
    }
  }
}

const messageOf = ({ title, body }: Variant): string => [title, body].filter(Boolean).join(" ");

/**
 * `running`: the backup asked for here. `joined`: another one was already running, so its end is read in the status.
 * `done`: the success look.
 */
type Run =
  | { kind: "idle" | "running" | "done" }
  /** The last attempt known when the backup was asked for, and since when a status can tell how the joined one ended. */
  | { kind: "joined"; lastAttemptAt: string | undefined; since: number };

/** « Sauvegarder maintenant » from the strip. Scheduled backups never show here (D14). */
function useStripBackup(status: BackupStatus | undefined, readAt: number, onFailed: () => void) {
  const client = useQueryClient();
  const { now } = useBackupCommands();
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const refresh = useCallback(() => client.invalidateQueries({ queryKey: BACKUP_STATUS_KEY }), [client]);

  const start = async () => {
    const lastAttemptAt = status?.last_attempt?.at;
    setRun({ kind: "running" });
    try {
      const outcome = await unwrap(now());
      if (outcome.kind !== "failed") return setRun({ kind: "done" });
      await refresh();
      onFailed();
      setRun({ kind: "idle" });
    } catch (error) {
      const app = appErrorOf(error);
      const since = Date.now();
      await refresh();
      if (app?.kind === "conflict" && app.key === "backup.in_progress") {
        return setRun({ kind: "joined", lastAttemptAt, since });
      }
      setRun({ kind: "idle" });
      // A refusal about the folder is what the strip says.
      if (app?.kind !== "validation") toast.error(backupErrorMessage(error));
    }
  };

  useEffect(() => {
    // A status older than the conflict (the refresh failed) knows nothing of the backup that runs.
    if (run.kind !== "joined" || !status || status.in_progress || readAt < run.since) return;
    const failed = lastFailure(status) !== null;
    if (failed) onFailed();
    // No new attempt: nothing was saved, so there is no success to tell.
    const saved = !failed && status.last_attempt?.at !== run.lastAttemptAt;
    setRun({ kind: saved ? "done" : "idle" });
  }, [run, status, readAt, onFailed]);

  const { kind } = run;
  // The success look goes after 4 s, and not before the status was read again: the old alert would flash.
  useEffect(() => {
    if (kind !== "done") return;
    let active = true;
    const shown = new Promise((resolve) => setTimeout(resolve, DONE_MS));
    void Promise.all([shown, refresh()]).then(() => active && setRun({ kind: "idle" }));
    return () => {
      active = false;
    };
  }, [kind, refresh]);

  return { run: kind, start: () => void start() };
}

/**
 * Gives the toasts the strip's height, so they open under it (§7.2). Measured: its text wraps. 0 while focus mode
 * covers it, which shows as `inert` on the wrapper.
 */
function usePublishedHeight(wrapper: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const node = wrapper.current;
    if (!node) return;
    const root = document.documentElement;
    const publish = () => {
      const height = node.hasAttribute("inert") ? 0 : node.getBoundingClientRect().height;
      root.style.setProperty(STRIP_HEIGHT_VAR, `${height}px`);
    };
    publish();
    const resize = new ResizeObserver(publish);
    resize.observe(node);
    const inert = new MutationObserver(publish);
    inert.observe(node, { attributes: true, attributeFilter: ["inert"] });
    return () => {
      resize.disconnect();
      inert.disconnect();
      root.style.removeProperty(STRIP_HEIGHT_VAR);
    };
  }, [wrapper]);
}

const STRIP_BUTTON = "h-[1.75rem] px-2";

/**
 * The backup alert of the main window (#66 spec decision 4): one strip between the toolbar and the page, for the most
 * serious problem. No close button: it leaves with its cause. Nothing shows until a status was read.
 */
export function BackupBanner({ focusHeading }: { focusHeading: () => void }) {
  const client = useQueryClient();
  const { data, dataUpdatedAt } = useBackupStatus();
  const { ref: liveRegion, announce } = useLiveRegion<HTMLDivElement>();
  const wrapper = useRef<HTMLDivElement>(null);
  usePublishedHeight(wrapper);
  const strip = useRef<HTMLElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const lostFocus = useLostFocus(strip);

  const variant = data?.alert ? variantOf(data.alert, data, dataUpdatedAt) : null;
  // From the cache: after a refetch it is ahead of what is rendered.
  const announceVariant = useCallback(() => {
    const status = client.getQueryData<BackupStatus>(BACKUP_STATUS_KEY);
    if (status?.alert) announce(messageOf(variantOf(status.alert, status, Date.now())));
  }, [client, announce]);

  const { run, start } = useStripBackup(data, dataUpdatedAt, announceVariant);
  const done = run === "done";
  // The alert may end as the backup starts (the disk is back): the title stays until the backup ends.
  const [held, setHeld] = useState<Variant | null>(null);
  const startHeld = () => {
    setHeld(variant);
    start();
  };
  // A write stuck on a folder that is gone says nothing about its progress.
  const running = run === "running" || (run === "joined" && !!data && !isStuck(data));

  const variantId = variant?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: said when the variant changes, not when its count does.
  useEffect(() => announceVariant(), [variantId]);
  useEffect(() => {
    if (running) announce(t("backup.running"));
  }, [running, announce]);
  useEffect(() => {
    if (done) announce(t("backup.done"));
  }, [done, announce]);

  // The focused button was replaced: to « Ouvrir les réglages »; the strip has none left, or is gone: to the page.
  useLayoutEffect(() => {
    if (!lostFocus()) return;
    if (settingsButton.current) settingsButton.current.focus();
    else focusHeading();
  });

  const shown = done
    ? { tone: "success" as const, icon: Check, title: t("backup.done"), body: null, canBackUp: false }
    : (variant ?? (run === "idle" ? null : held));

  return (
    // Always there: focus mode makes inert what it finds when it starts, and an alert may come later.
    <div ref={wrapper} className="shrink-0">
      <div ref={liveRegion} role="status" aria-live="polite" aria-atomic="true" className="sr-only" />
      {shown && (
        <section
          ref={strip}
          aria-label={t("backup.banner.label")}
          className={cn("flex items-start gap-2 border-b border-border px-6 py-2", TONES[shown.tone].strip)}
        >
          <span className="flex h-[1.75rem] shrink-0 items-center">
            <shown.icon
              className={cn(ICON, TONES[shown.tone].icon)}
              strokeWidth={1.5}
              {...(done ? { "aria-hidden": true } : { role: "img", "aria-label": t("dashboard.card.warning") })}
            />
          </span>
          {/* The buttons wrap under the text, aligned with it. */}
          <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-2">
            <p className="min-w-[min(20rem,100%)] flex-1 py-[0.3125rem] text-foreground">
              <span className="corps-fort">{shown.title}</span>
              {shown.body && <span className="corps"> {shown.body}</span>}
            </p>
            {!done && (
              <div className="flex max-w-full flex-wrap items-center gap-2">
                {running ? (
                  <span className="corps flex h-[1.75rem] items-center gap-2 px-2 text-foreground">
                    <LoaderCircle
                      className={cn(ICON, "animate-spin text-muted-foreground motion-reduce:animate-none")}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    {t("backup.running")}
                  </span>
                ) : (
                  shown.canBackUp && (
                    <button type="button" onClick={startHeld} className={cn(ON_TINT_SECONDARY_BUTTON, STRIP_BUTTON)}>
                      {t("backup.now")}
                    </button>
                  )
                )}
                <button
                  ref={settingsButton}
                  type="button"
                  onClick={() => openSettings("backup")}
                  className={cn(
                    running || shown.canBackUp
                      ? `${GHOST_BUTTON} inline-flex shrink-0 items-center corps-fort hover:bg-marque-accent-teinte dark:hover:bg-marque-accent-teinte`
                      : ON_TINT_SECONDARY_BUTTON,
                    STRIP_BUTTON,
                  )}
                >
                  {t("backup.banner.settings")}
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
