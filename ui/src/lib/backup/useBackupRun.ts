import { useEffect, useRef, useState } from "react";
import type { BackupOutcome } from "@/bindings";
import { t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";
import { events, listenWhileActive, unwrap } from "@/lib/ipc";
import type { BackupCommands } from "./commands";
import { backupErrorMessage, failureCause } from "./messages";
import { useBackupStatus } from "./status";

/** A backup shorter than this shows no progress. */
export const PROGRESS_DELAY_MS = 400;

/** How long « Sauvegarde terminée » stays. */
export const DONE_MS = 4000;

/** `backup_finished` may come a little after the status that says so. */
export const IDLE_GRACE_MS = 1000;

/** True once `on` has lasted: a short backup shows no progress. */
export function useLasting(on: boolean): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) return setLasting(false);
    const timer = setTimeout(() => setLasting(true), PROGRESS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [on]);
  return on && lasting;
}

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
   * Starts a backup. `afterChange`: the folder or the key has just changed. A backup that already runs began before, so
   * another follows it, and only that one counts as done.
   */
  start: (options?: { afterChange?: boolean }) => void;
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
  /** When the last refusal set `waiting`; `null` once the wait is over. */
  const [refusedAt, setRefusedAt] = useState<number | null>(null);
  /** How a backup ended since the last attempt began. */
  const ended = useRef<BackupOutcome | null>(null);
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

  const attempt = async (afterChange: boolean) => {
    if (busy.current) {
      if (afterChange) waiting.current = "again";
      return;
    }
    busy.current = true;
    // A change still waits for its backup: this attempt is it, unless it is refused too.
    const followsChange = takeWaiting() === "again" || afterChange;
    setRunError(null);
    setRun("running");
    clearTimeout(sayRunning.current);
    sayRunning.current = setTimeout(() => latest.current.announce(t("backup.running")), PROGRESS_DELAY_MS);
    ended.current = null;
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
        waiting.current = followsChange || waiting.current === "again" ? "again" : "result";
        setRefusedAt(Date.now());
        // Its end may be here before the refusal.
        if (ended.current) onEnded(ended.current);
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
    setRefusedAt(null);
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
      ended.current = outcome;
      listener.current(outcome);
    });
    return () => {
      off();
      clearTimeout(sayRunning.current);
    };
  }, []);

  // What held the place may never say that it ended (a key that was being replaced, a backup refused before it began):
  // a later status that shows nothing running ends the wait as well.
  const { data: status, dataUpdatedAt } = useBackupStatus({ enabled: refusedAt !== null });
  const idle = refusedAt !== null && dataUpdatedAt > refusedAt && status?.in_progress === false;
  const onIdle = useRef(() => {});
  onIdle.current = () => {
    if (!busy.current && takeWaiting() === "again") void attempt(true);
  };
  useEffect(() => {
    if (!idle) return;
    const timer = setTimeout(() => onIdle.current(), IDLE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [idle]);

  useEffect(() => {
    if (run !== "done") return;
    const timer = setTimeout(() => setRun("idle"), DONE_MS);
    return () => clearTimeout(timer);
  }, [run]);

  return { run, runError, start: ({ afterChange = false } = {}) => void attempt(afterChange) };
}
