import { createContext, type ReactNode, type RefObject, useContext, useEffect, useRef, useState } from "react";
import type { BackupOutcome, RestoreSource } from "@/bindings";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { backupErrorMessage, failureCause } from "@/lib/backup/messages";
import { appErrorOf } from "@/lib/errors";
import { events, listenWhileActive, unwrap } from "@/lib/ipc";
import { useAnnounce, useMaintenanceContext } from "../context";
import type { KeyMark } from "./status";

/** A backup shorter than this shows no progress. */
export const PROGRESS_DELAY_MS = 400;

/** How long « Sauvegarde terminée » stays. */
export const DONE_MS = 4000;

export interface BackupController {
  /** The backup asked for in this window. What runs, whoever started it, is `in_progress` of the status. */
  run: "idle" | "running" | "done";
  /** Why the backup was refused: nothing was attempted. */
  runError: string | null;
  /**
   * Starts a backup. `newFolder`: one that already runs still writes to the previous folder, so another follows it.
   */
  start: (options?: { newFolder?: boolean }) => void;
  /** The status card: a failure scrolls it into view. */
  cardRef: RefObject<HTMLDivElement | null>;
  keyMark: KeyMark | null;
  setKeyMark: (mark: KeyMark) => void;
  /** The restore that was asked for. `source`: the backup to start from, else the wizard asks. */
  restore: { source: RestoreSource | null } | null;
  /** The one way into the restore wizard. */
  openRestore: (source?: RestoreSource) => void;
}

const BackupContext = createContext<BackupController | null>(null);

export function useBackup(): BackupController {
  const controller = useContext(BackupContext);
  if (!controller) throw new Error("useBackup must be used inside a <BackupProvider>");
  return controller;
}

/**
 * What the backup section started, held above the sections as the export is: a backup that waits for its turn, and the
 * restore, go on when another section is shown.
 */
export function BackupProvider({ children }: { children: ReactNode }) {
  const { now } = useBackupCommands();
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const [run, setRun] = useState<BackupController["run"]>("idle");
  const [runError, setRunError] = useState<string | null>(null);
  const [keyMark, setKeyMark] = useState<KeyMark | null>(null);
  const [restore, setRestore] = useState<BackupController["restore"]>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  /** What the end of the backup that runs is awaited for: its result, or the start of another one. */
  const waiting = useRef<"result" | "again" | null>(null);
  /** The backups that ended since the window opened, and how the last one did. */
  const ended = useRef<{ count: number; outcome: BackupOutcome | null }>({ count: 0, outcome: null });
  const sayRunning = useRef<ReturnType<typeof setTimeout>>(undefined);

  const finish = (outcome: BackupOutcome) => {
    clearTimeout(sayRunning.current);
    if (outcome.kind === "failed") {
      setRun("idle");
      announce(t("backup.toast.failed", { cause: failureCause(outcome.key) }));
      cardRef.current?.scrollIntoView({ block: "nearest" });
    } else {
      setRun("done");
      announce(t("backup.done"));
    }
  };

  const attempt = async (newFolder: boolean) => {
    if (busy.current) {
      if (newFolder) waiting.current = "again";
      return;
    }
    busy.current = true;
    waiting.current = null;
    setRunError(null);
    setRun("running");
    clearTimeout(sayRunning.current);
    sayRunning.current = setTimeout(() => announce(t("backup.running")), PROGRESS_DELAY_MS);
    const before = ended.current.count;
    try {
      const outcome = await unwrap(now());
      busy.current = false;
      if (takeWaiting() === "again") return void attempt(true);
      finish(outcome);
    } catch (error) {
      busy.current = false;
      const app = appErrorOf(error);
      if (app?.kind === "conflict" && app.key === "backup.in_progress") {
        // Another backup runs: the status shows it.
        setRun("idle");
        waiting.current = newFolder || waiting.current === "again" ? "again" : "result";
        // Its end may be here before the refusal.
        if (ended.current.count > before && ended.current.outcome) onEnded(ended.current.outcome);
        return;
      }
      waiting.current = null;
      clearTimeout(sayRunning.current);
      setRun("idle");
      if (app?.kind === "maintenance") maintenance.markActive();
      else setRunError(backupErrorMessage(error));
    }
  };

  const takeWaiting = () => {
    const taken = waiting.current;
    waiting.current = null;
    return taken;
  };

  const onEnded = (outcome: BackupOutcome) => {
    // Ours: the command answers.
    if (busy.current) return;
    const taken = takeWaiting();
    if (taken === "again") void attempt(true);
    else if (taken === "result") finish(outcome);
  };
  const latest = useRef(onEnded);
  latest.current = onEnded;

  useEffect(() => {
    const off = listenWhileActive(events.backupFinished, "backup_finished", ({ outcome }) => {
      ended.current = { count: ended.current.count + 1, outcome };
      latest.current(outcome);
    });
    return () => {
      off();
      clearTimeout(sayRunning.current);
    };
  }, []);

  useEffect(() => {
    if (run !== "done") return;
    const timer = setTimeout(() => setRun("idle"), DONE_MS);
    return () => clearTimeout(timer);
  }, [run]);

  return (
    <BackupContext
      value={{
        run,
        runError,
        start: ({ newFolder = false } = {}) => void attempt(newFolder),
        cardRef,
        keyMark,
        setKeyMark,
        restore,
        openRestore: (source) => setRestore({ source: source ?? null }),
      }}
    >
      {children}
    </BackupContext>
  );
}
