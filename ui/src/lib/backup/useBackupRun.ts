import { useEffect, useRef, useState } from "react";
import type { BackupOutcome } from "@/bindings";
import { t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";
import { events, listenWhileActive, unwrap } from "@/lib/ipc";
import type { BackupCommands } from "./commands";
import { backupErrorMessage, failureCause } from "./messages";

/** A backup shorter than this shows no progress. */
export const PROGRESS_DELAY_MS = 400;

/** How long « Sauvegarde terminée » stays. */
export const DONE_MS = 4000;

export interface BackupRunOptions {
  now: BackupCommands["now"];
  announce: (message: string) => void;
  onMaintenance: () => void;
  /** The backup that was asked for failed: the status says why. */
  onFailed?: () => void;
}

export interface BackupRun {
  /** The backup asked for in this window. What runs, whoever started it, is `in_progress` of the status. */
  run: "idle" | "running" | "done";
  /** Why the backup was refused: nothing was attempted. */
  runError: string | null;
  /**
   * Starts a backup. `newFolder`: one that already runs still writes to the previous folder, so another follows it, and
   * only that one counts as done.
   */
  start: (options?: { newFolder?: boolean }) => void;
}

/**
 * « Sauvegarder maintenant » and the first backup of a new folder, for either window. Mounted above whatever can be left
 * meanwhile (a section, a step): a backup that waits for its turn is lost with it.
 */
export function useBackupRun(options: BackupRunOptions): BackupRun {
  const latest = useRef(options);
  latest.current = options;
  const [run, setRun] = useState<BackupRun["run"]>("idle");
  const [runError, setRunError] = useState<string | null>(null);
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
      latest.current.announce(t("backup.toast.failed", { cause: failureCause(outcome.key) }));
      latest.current.onFailed?.();
    } else {
      setRun("done");
      latest.current.announce(t("backup.done"));
    }
  };

  const attempt = async (newFolder: boolean) => {
    if (busy.current) {
      if (newFolder) waiting.current = "again";
      return;
    }
    busy.current = true;
    // A new folder still waits for its first backup: this attempt is it, unless it is refused too.
    const forNewFolder = newFolder || waiting.current === "again";
    waiting.current = null;
    setRunError(null);
    setRun("running");
    clearTimeout(sayRunning.current);
    sayRunning.current = setTimeout(() => latest.current.announce(t("backup.running")), PROGRESS_DELAY_MS);
    const before = ended.current.count;
    try {
      const outcome = await unwrap(latest.current.now());
      busy.current = false;
      if (takeWaiting() === "again") return void attempt(true);
      finish(outcome);
    } catch (error) {
      busy.current = false;
      const app = appErrorOf(error);
      if (app?.kind === "conflict" && app.key === "backup.in_progress") {
        // Another backup runs: the status shows it.
        setRun("idle");
        waiting.current = forNewFolder || waiting.current === "again" ? "again" : "result";
        // Its end may be here before the refusal.
        if (ended.current.count > before && ended.current.outcome) onEnded(ended.current.outcome);
        return;
      }
      waiting.current = null;
      clearTimeout(sayRunning.current);
      setRun("idle");
      if (app?.kind === "maintenance") latest.current.onMaintenance();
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
  const listener = useRef(onEnded);
  listener.current = onEnded;

  useEffect(() => {
    const off = listenWhileActive(events.backupFinished, "backup_finished", ({ outcome }) => {
      ended.current = { count: ended.current.count + 1, outcome };
      listener.current(outcome);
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

  return { run, runError, start: ({ newFolder = false } = {}) => void attempt(newFolder) };
}
