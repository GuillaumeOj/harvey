import { CheckIcon, LoaderCircleIcon, LockIcon } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ErrorLine, ROW, ROW_BUTTON, SMALL } from "@/components/backup/lines";
import { Button } from "@/components/ui/button";
import { ON_TINT_SECONDARY_BUTTON, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { type BackupStatus, isStuck } from "@/lib/backup/status";
import { PROGRESS_DELAY_MS } from "@/lib/backup/useBackupRun";
import { formatWhen } from "@/lib/backup/when";
import { ICON, ICON_14, ICON_SLOT } from "@/lib/controlClasses";
import { useLostFocus } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { useMaintenanceContext } from "../context";
import { SettingGroup } from "../SettingGroup";
import { useBackup } from "./BackupProvider";
import { type KeyState, type StatusLine, statusLines } from "./status";

const TINT = { attention: "bg-statut-attention-fond", error: "bg-statut-erreur-fond", neutral: "", success: "" };
const ICON_COLOR = {
  attention: "text-statut-attention",
  error: "text-statut-erreur",
  neutral: "text-muted-foreground",
  success: "text-statut-succes",
};

function LineIcon({ line }: { line: StatusLine }) {
  return (
    <span className={ICON_SLOT}>
      <line.icon className={cn(ICON, ICON_COLOR[line.tone])} strokeWidth={1.5} aria-hidden="true" />
    </span>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="corps flex justify-between gap-x-4 @max-[18rem]:flex-col">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-2 text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

/** True once `on` has lasted: a short backup shows no progress. */
function useLasting(on: boolean): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) return setLasting(false);
    const timer = setTimeout(() => setLasting(true), PROGRESS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [on]);
  return on && lasting;
}

/** « État »: what is wrong, the dates, « Restaurer… » and « Sauvegarder maintenant » (backup-ux.md §2). */
export function StatusGroup({
  status,
  readAt,
  keyState,
  onShowKey,
}: {
  status: BackupStatus;
  readAt: number;
  keyState: KeyState;
  onShowKey: () => void;
}) {
  const { run, runError, start, cardRef, openRestore } = useBackup();
  const maintenance = useMaintenanceContext();
  const { headline, others } = statusLines(status, keyState, readAt);
  // Ours is not stuck: a failure on an unreachable folder ends by itself, and the button must keep the focus.
  // A status read before it ended still counts it. Not corrected in the cache: that write renders after `run` does, and
  // the button would go in between.
  const oursUntil = useRef(0);
  if (run === "running") oursUntil.current = Number.POSITIVE_INFINITY;
  else if (oursUntil.current === Number.POSITIVE_INFINITY) oursUntil.current = Date.now();
  const stuck = isStuck(status) && readAt > oursUntil.current;
  const active = !stuck && (run === "running" || status.in_progress);
  const progress = useLasting(active);
  const done = run === "done" && !active;
  const next = status.next_scheduled_at;

  const root = useRef<HTMLDivElement>(null);
  const showKeyRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLButtonElement>(null);
  const nowRef = useRef<HTMLButtonElement>(null);
  const lostFocus = useLostFocus(root);
  useLayoutEffect(() => {
    const lost = lostFocus();
    if (!lost) return;
    // « Afficher la clé… » may have moved to another row.
    const same = lost.matches("[data-show-key]") ? showKeyRef : nowRef;
    (same.current ?? restoreRef.current)?.focus();
  });

  const showKey = (tinted: boolean) => (
    <Button
      ref={showKeyRef}
      data-show-key
      variant="outline"
      className={cn(tinted ? ON_TINT_SECONDARY_BUTTON : SECONDARY_BUTTON, ROW_BUTTON)}
      disabled={maintenance.active}
      onClick={onShowKey}
    >
      {t("backup.key.show")}
    </Button>
  );

  return (
    <SettingGroup title={t("settings.backup.status.title")} className="wrap-anywhere">
      <div ref={root} className="divide-y divide-border">
        <div
          ref={cardRef}
          className={cn(
            ROW,
            "flex items-start gap-2 rounded-t-[calc(var(--rayon-moyen)-1px)] text-foreground",
            TINT[headline.tone],
          )}
        >
          <LineIcon line={headline} />
          <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-2">
            <div className="min-w-[min(12rem,100%)] flex-1">
              <p className="corps-fort">{headline.title}</p>
              <p className="corps mt-0.5">{headline.body}</p>
            </div>
            {headline.id === "key" && showKey(true)}
          </div>
        </div>
        {others.map((line) => (
          <div key={line.id} className={cn(ROW, "flex items-center gap-2 text-foreground @max-[18rem]:items-start")}>
            <LineIcon line={line} />
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
              <p className="corps min-w-[min(10rem,100%)] flex-1">{line.title}</p>
              {line.id === "key" && showKey(false)}
            </div>
          </div>
        ))}
        <dl className={cn(ROW, "flex flex-col gap-2")}>
          <Fact label={t("settings.backup.fact.last")}>
            {status.last_success_at ? formatWhen(status.last_success_at) : t("settings.backup.fact.last.none")}
          </Fact>
          {next && (
            <Fact label={t("settings.backup.fact.next")}>
              {Date.parse(next) <= Date.now() ? t("settings.backup.fact.next.soon") : formatWhen(next)}
            </Fact>
          )}
          <Fact label={t("settings.backup.fact.protection")}>
            <LockIcon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
            {t("backup.encrypted")}
          </Fact>
        </dl>
        <div className={ROW}>
          {/* Narrow: the progress takes a line of its own, above the buttons. */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              ref={restoreRef}
              variant="outline"
              className={cn(SECONDARY_BUTTON, ROW_BUTTON)}
              disabled={maintenance.active}
              onClick={() => openRestore()}
            >
              {t("settings.backup.restore.open")}
            </Button>
            {(progress || done) && (
              <p
                className={cn(
                  SMALL,
                  "ml-auto flex items-center gap-1.5 text-muted-foreground @max-[25.5rem]:order-first @max-[25.5rem]:ml-0 @max-[25.5rem]:w-full",
                )}
              >
                {progress ? (
                  <LoaderCircleIcon
                    className={cn(ICON_14, "animate-spin motion-reduce:animate-none")}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                ) : (
                  <CheckIcon className={cn(ICON_14, "text-statut-succes")} strokeWidth={1.5} aria-hidden="true" />
                )}
                {t(progress ? "backup.running" : "backup.done")}
              </p>
            )}
            {status.folder_state !== "not_set" && !stuck && (
              <Button
                ref={nowRef}
                className={cn(
                  PRIMARY_BUTTON,
                  ROW_BUTTON,
                  progress && "opacity-50",
                  progress || done ? "@max-[25.5rem]:ml-auto" : "ml-auto",
                )}
                disabled={maintenance.active}
                aria-disabled={active || undefined}
                onClick={() => active || start()}
              >
                {t("backup.now")}
              </Button>
            )}
          </div>
          {runError && <ErrorLine className="mt-2">{runError}</ErrorLine>}
        </div>
      </div>
    </SettingGroup>
  );
}
