import { HardDriveIcon, LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { openSettings } from "@/app/settingsWindow";
import type { BackupFailure } from "@/bindings";
import { FolderPicker } from "@/components/backup/FolderPicker";
import { KeyFlowBody } from "@/components/backup/KeyFlowBody";
import { DoneLine, ErrorLine, SMALL } from "@/components/backup/lines";
import { useKeyFlow } from "@/components/backup/useKeyFlow";
import { Button } from "@/components/ui/button";
import { ON_TINT_SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { ATTENTION_BOX } from "@/components/ui-kit/fileVault";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { backupErrorMessage, failureCause, failureSentences } from "@/lib/backup/messages";
import { type BackupStatus, isStuck, lastFailure, useBackupStatus } from "@/lib/backup/status";
import { type BackupRun, useBackupRun, useLasting } from "@/lib/backup/useBackupRun";
import { FOCUS_RING, ICON, ICON_SLOT } from "@/lib/controlClasses";
import { useLostFocus } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { ReadErrorRow } from "@/settings/backup/ReadErrorRow";
import { registerOnboardingStep, StepError, type StepProps, useStepActions } from "../registry";

/** The first backup of the folder chosen here: above the steps, so that leaving this one does not lose it. */
const FirstBackupContext = createContext<BackupRun | null>(null);

const ignore = () => {};

function FirstBackupProvider({ children }: { children: ReactNode }) {
  const { now } = useBackupCommands();
  // The line of the step speaks for itself; a restore covers the whole flow.
  const run = useBackupRun({ now, announce: ignore, onMaintenance: ignore });
  return <FirstBackupContext value={run}>{children}</FirstBackupContext>;
}

function useFirstBackup(): BackupRun {
  const run = useContext(FirstBackupContext);
  if (!run) throw new Error("FirstBackupProvider manquant");
  return run;
}

/** Their « what to do » names parts of Réglages that this screen does not have. */
const CAUSE_ONLY: ReadonlySet<BackupFailure> = new Set([
  "backup.key_unavailable",
  "backup.integrity_failed",
  "backup.too_large",
]);

/**
 * How the first backup goes, at the end of both screens (backup-ux.md §5.3). It never blocks « Continuer ».
 * `lasting`: it has run long enough to be said; the step knows, so that a change of screen does not wait again.
 */
function FirstBackupLine({ status, running, lasting }: FirstBackupState) {
  const { run, runError, start } = useFirstBackup();
  const root = useRef<HTMLDivElement>(null);
  const lostFocus = useLostFocus(root);
  // « Réessayer » leaves with its notice.
  useLayoutEffect(() => {
    if (lostFocus()) root.current?.focus();
  });

  const line = () => {
    if (!status || status.folder_state === "not_set") return null;
    if (running) {
      if (!lasting) return null;
      return (
        <p className="corps flex items-center gap-2 text-foreground">
          <span className={ICON_SLOT}>
            <LoaderCircleIcon
              className={cn(ICON, "animate-spin text-muted-foreground motion-reduce:animate-none")}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </span>
          {t("onboarding.backup.first.running")}
        </p>
      );
    }
    // Once it is done, the status that says otherwise is an old one.
    const failure = run === "done" ? null : lastFailure(status);
    const reason =
      runError ?? (failure && (CAUSE_ONLY.has(failure) ? failureCause(failure) : failureSentences(failure)));
    if (reason) {
      return (
        <div className={cn(ATTENTION_BOX, "flex gap-3 px-4 py-3")}>
          <span className={ICON_SLOT}>
            <TriangleAlertIcon className={cn(ICON, "text-statut-attention")} strokeWidth={1.5} aria-hidden="true" />
          </span>
          <div className="corps flex min-w-0 flex-col items-start gap-0.5 text-foreground">
            <p className="corps-fort">{t("onboarding.backup.first.failed")}</p>
            <p>{reason}</p>
            <Button
              type="button"
              variant="outline"
              className={cn(ON_TINT_SECONDARY_BUTTON, WRAPPING_BUTTON, "mt-2")}
              onClick={() => start()}
            >
              {t("settings.error.retry")}
            </Button>
          </div>
        </div>
      );
    }
    if (run !== "done" && status.last_success_at === null) return null;
    return <DoneLine>{t("onboarding.backup.first.done")}</DoneLine>;
  };

  return (
    // Always there, so that what comes in it is announced; empty, it takes no room.
    <div ref={root} role="status" tabIndex={-1} className="outline-none empty:-mt-6">
      {line()}
    </div>
  );
}

interface FirstBackupState {
  status: BackupStatus | undefined;
  running: boolean;
  lasting: boolean;
}

type ScreenProps = Pick<StepProps, "Heading" | "setActions" | "announce"> & { firstBackup: ReactNode };

/** Screen 1: where the backups go (backup-ux.md §5.1). */
function FolderScreen({ Heading, setActions, announce, firstBackup, toKey }: ScreenProps & { toKey: () => void }) {
  const { pickFolder } = useBackupCommands();
  const query = useBackupStatus();
  const { data: status } = query;
  const { start } = useFirstBackup();
  /** How many times « Continuer » found no folder: each one says so again. */
  const [refused, setRefused] = useState(0);
  const picker = useRef<HTMLDivElement>(null);
  const helpId = useId();
  const confirmed = Boolean(status?.recovery_key_saved_at);

  useStepActions(setActions, {
    continues: !confirmed,
    next: () => {
      if (!status) return false;
      if (status.folder_state === "not_set") {
        setRefused((times) => times + 1);
        picker.current?.querySelector<HTMLElement>("button:not([aria-disabled='true'])")?.focus();
        return false;
      }
      if (confirmed) return true;
      toKey();
      return false;
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Heading>{t("onboarding.backup.folder.title")}</Heading>
        <p className="corps text-texte-secondaire">{t("onboarding.backup.folder.intro")}</p>
      </div>
      {status ? (
        <div ref={picker} className="wrap-anywhere">
          <FolderPicker
            status={status}
            readAt={query.dataUpdatedAt}
            pickFolder={pickFolder}
            announce={announce}
            heading="h2"
            onChosen={() => {
              setRefused(0);
              start({ afterChange: true });
            }}
          />
          {refused > 0 && status.folder_state === "not_set" && (
            <ErrorLine key={refused} className="mt-3">
              {t("onboarding.backup.folder.missing")}
            </ErrorLine>
          )}
        </div>
      ) : (
        query.error && (
          <div className="rounded-(--rayon-moyen) border border-border bg-card">
            <ReadErrorRow error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />
          </div>
        )
      )}
      {firstBackup}
      <div className="flex flex-col items-start gap-0.5">
        <button
          type="button"
          aria-describedby={helpId}
          onClick={() => openSettings("backup")}
          className={cn("corps-fort rounded-(--rayon-petit) text-marque-primaire hover:underline", FOCUS_RING)}
        >
          {t("onboarding.backup.existing")}
        </button>
        <p id={helpId} className={cn(SMALL, "text-texte-secondaire")}>
          {t("onboarding.backup.existing_help")}
        </p>
      </div>
    </div>
  );
}

/** Screen 2: the recovery key (backup-ux.md §5.2). The key lives here, and leaves with the screen. */
function KeyScreen({ Heading, setActions, announce, firstBackup, toFolder }: ScreenProps & { toFolder: () => void }) {
  const failure = useRef<unknown>(undefined);
  const flow = useKeyFlow({
    commands: useBackupCommands(),
    announce,
    onConfirmFailed: (error) => {
      failure.current = error;
    },
  });

  useStepActions(setActions, {
    back: toFolder,
    next: async () => {
      if (flow.phase.kind === "unreadable") {
        flow.retry();
        return false;
      }
      failure.current = undefined;
      if (await flow.confirm()) return true;
      if (failure.current !== undefined) throw new StepError(backupErrorMessage(failure.current));
      return false;
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Heading>{t("backup.key.title")}</Heading>
        <KeyFlowBody
          flow={flow}
          blockClassName="bg-card"
          introClassName="mb-6 text-texte-secondaire"
          footnote={<p className={cn(SMALL, "mt-1 text-texte-secondaire")}>{t("onboarding.backup.key.later")}</p>}
        />
      </div>
      {firstBackup}
    </div>
  );
}

/** Sauvegarde (#66, backup-ux.md §5): the folder, then the recovery key, as two screens of one step. */
function BackupStep({ Heading, setActions, announce, focusHeading }: StepProps) {
  const [screen, setScreen] = useState<"folder" | "key">("folder");
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    focusHeading();
  }, [screen, focusHeading]);

  const { data: status } = useBackupStatus();
  const { run } = useFirstBackup();
  const running = run === "running" || Boolean(status?.in_progress && !isStuck(status));
  const lasting = useLasting(running);
  const firstBackup = <FirstBackupLine status={status} running={running} lasting={lasting} />;

  const props = { Heading, setActions, announce, firstBackup };
  return screen === "folder" ? (
    <FolderScreen {...props} toKey={() => setScreen("key")} />
  ) : (
    <KeyScreen {...props} toFolder={() => setScreen("folder")} />
  );
}

registerOnboardingStep({
  id: "backup",
  labelKey: "onboarding.step.backup.label",
  summaryKey: "onboarding.step.backup.summary",
  icon: HardDriveIcon,
  component: BackupStep,
  Provider: FirstBackupProvider,
});
