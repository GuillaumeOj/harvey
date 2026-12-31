import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { BackupFile } from "@/bindings";
import { BACKUP_KEY, BACKUP_LIST_KEY } from "@/lib/backup/status";
import { appErrorOf } from "@/lib/errors";
import { commands, events, listenWhileActive, type RestoreProgress_Serialize, unwrap } from "@/lib/ipc";
import { type MaintenanceContextValue, useMaintenanceContext } from "../../context";
import { type Chosen, CLOSED, type RestoreEvent, type RestoreState, restoreReducer } from "./machine";

/** A prepare shorter than this shows nothing. */
export const SHOW_AFTER_MS = 400;
/** Once shown, the prepare screen and each of its sentences stay at least this long. */
export const HOLD_MS = 600;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const ignore = () => {};

/** Listens before the command of the caller is sent, until the caller stops it: these events carry no id. */
const listenDuring = <T>(event: Parameters<typeof listenWhileActive<T>>[0], name: string, on: (payload: T) => void) =>
  new Promise<() => void>((ready) => {
    const off: () => void = listenWhileActive(
      event,
      name,
      on,
      () => ready(off),
      () => ready(off),
    );
  });

export interface RestoreController {
  state: RestoreState;
  open: () => void;
  /** Prepares a backup of the list. */
  choose: (chosen: Chosen) => void;
  pickFile: () => void;
  /** Resolves to true once the key is accepted: the caller drops it. */
  submitKey: (text: string) => Promise<boolean>;
  editKey: () => void;
  toConfirm: () => void;
  back: () => void;
  commit: () => void;
  /** Repeats the call that failed. */
  retry: () => void;
  prepareAgain: () => void;
  other: () => void;
  /** « Annuler », « Fermer » and Échap. Nothing while the restore runs. */
  close: () => void;
}

/**
 * The restore wizard's calls, around its reducer. Mounted above the sections, so that a change of section leaves neither
 * the wizard nor the prepared copy behind.
 */
export function useRestore({ onKeyAccepted }: { onKeyAccepted: () => void }): RestoreController {
  const client = useQueryClient();
  const maintenance = useMaintenanceContext();
  const [state, setState] = useState<RestoreState>(CLOSED);
  // Read and written at once: two clicks before a render must see each other.
  const current = useRef(state);
  const lastId = useRef(0);
  /** Settled once Rust holds no prepare and no copy that was given up: the next call waits for it. */
  const quiet = useRef<Promise<unknown>>(Promise.resolve());
  const markActive = useRef<MaintenanceContextValue["markActive"]>(ignore);
  markActive.current = maintenance.markActive;

  const send = (event: RestoreEvent) => {
    current.current = restoreReducer(current.current, event);
    setState(current.current);
  };
  const newId = () => {
    lastId.current += 1;
    return lastId.current;
  };
  const errorOf = (reason: unknown) => {
    const error = appErrorOf(reason);
    if (error?.kind === "maintenance") markActive.current();
    return error;
  };

  const cancelRust = () => unwrap(commands.backupRestoreCancel()).catch(ignore);
  /** Sent at once, to stop a running prepare; what comes next waits for its answer. */
  const abandon = () => {
    quiet.current = Promise.all([quiet.current, cancelRust()]);
  };

  /** The backup is gone: the list must not offer it while it is read again. */
  const forget = ({ source }: Chosen) => {
    if (source.kind === "listed") {
      client.setQueryData<BackupFile[]>(BACKUP_LIST_KEY, (files) => files?.filter(({ id }) => id !== source.id));
    }
    void client.invalidateQueries({ queryKey: BACKUP_KEY });
  };

  const runPrepare = async (id: number, chosen: Chosen, before: Promise<unknown>) => {
    const preparing = () => (current.current.name === "prepare" && current.current.id === id ? current.current : null);
    /** Since when the sentence on screen is there. Not on the clock of the Mac, which can be set back. */
    let since = 0;
    let latest: RestoreProgress_Serialize | null = null;
    let next: ReturnType<typeof setTimeout> | undefined;
    const show = setTimeout(() => {
      since = performance.now();
      send({ type: "prepare_shown", id });
    }, SHOW_AFTER_MS);
    const held = () => Math.max(0, since + HOLD_MS - performance.now());
    const advance = () => {
      clearTimeout(next);
      const step = preparing();
      if (!step || !latest) return;
      if (step.phase !== latest.phase) {
        // The phases that end meanwhile are skipped.
        if (step.shown && held() > 0) {
          next = setTimeout(advance, held());
          return;
        }
        since = performance.now();
      }
      send({ type: "progress", id, ...latest });
    };

    let off = ignore;
    let answer: RestoreEvent | null = null;
    try {
      await before;
      off = await listenDuring(events.backupRestoreProgress, "backup_restore_progress", ({ phase, pct }) => {
        latest = { phase, pct: pct ?? null };
        advance();
      });
      if (!preparing()) return;
      const preview = await unwrap(commands.backupRestorePrepare(chosen.source));
      // Given up while it ended: the cancel may have come before the copy.
      if (!preparing()) await cancelRust();
      answer = { type: "prepared", id, preview };
    } catch (reason) {
      const error = errorOf(reason);
      if (error?.kind === "not_found") forget(chosen);
      if (preparing()) answer = { type: "prepare_failed", id, error };
    } finally {
      off();
      clearTimeout(show);
      clearTimeout(next);
    }
    if (preparing()?.shown) await sleep(held());
    if (answer) send(answer);
  };

  const prepare = (chosen: Chosen, afterKey = false) => {
    const id = newId();
    send({ type: "prepare", id, chosen, afterKey });
    quiet.current = runPrepare(id, chosen, quiet.current);
  };

  const pickFile = async () => {
    const step = current.current;
    if (step.name !== "choose" || step.picking !== null) return;
    const id = newId();
    const waiting = () => current.current.name === "choose" && current.current.picking === id;
    send({ type: "pick", id });
    try {
      await quiet.current;
      if (!waiting()) return;
      const picked = await unwrap(commands.backupRestorePickFile());
      if (!waiting()) return;
      if (picked) prepare({ source: { kind: "picked", token: picked.token }, label: picked.file_name });
      else send({ type: "pick_ended", id, error: null });
    } catch (reason) {
      errorOf(reason);
      send({ type: "pick_ended", id, error: reason });
    }
  };

  const submitKey = async (text: string) => {
    const step = current.current;
    if (step.name !== "key" || step.importing !== null) return false;
    const id = newId();
    if (text.trim() === "") {
      send({ type: "key_missing", id });
      return false;
    }
    send({ type: "import", id });
    try {
      await unwrap(commands.backupRecoveryKeyImport(text));
    } catch (reason) {
      send({ type: "import_failed", id, error: errorOf(reason) });
      return false;
    }
    onKeyAccepted();
    const now = current.current;
    if (now.name === "key" && now.importing === id) prepare(now.chosen, true);
    return true;
  };

  const commit = async () => {
    const before = current.current;
    const id = newId();
    send({ type: "commit", id, at: performance.now() });
    const step = current.current;
    // Refused by the reducer: a second click, one before the step was read, or a step that has nothing prepared.
    if (step === before || step.name !== "restoring") return;
    let answer: RestoreEvent = { type: "committed", id };
    // Not the maintenance of the context: a refusal sets it too (`markActive`), and this commit can still be refused.
    const off = await listenDuring(events.maintenanceChanged, "maintenance_changed", ({ active }) => {
      if (active) send({ type: "locked", id });
    });
    try {
      await unwrap(commands.backupRestoreCommit(step.preview.prepared_id));
    } catch (reason) {
      answer = { type: "commit_failed", id, error: errorOf(reason) };
    } finally {
      off();
    }
    // The event that says so may still be on its way.
    const after = await unwrap(commands.maintenanceStatus()).catch(() => null);
    if (after?.restart_required) send({ type: "restart_required" });
    send(answer);
  };

  const { restartRequired = false } = maintenance;
  const restoring = state.name === "restoring";
  // biome-ignore lint/correctness/useExhaustiveDependencies: `send` only uses refs; `restoring` gives a commit that starts the state it starts in.
  useEffect(() => {
    if (restartRequired) send({ type: "restart_required" });
  }, [restartRequired, restoring]);

  return {
    state,
    open: () => send({ type: "open" }),
    choose: (chosen) => {
      const step = current.current;
      if (step.name === "closed" || (step.name === "choose" && step.picking === null)) prepare(chosen);
    },
    pickFile: () => void pickFile(),
    submitKey,
    editKey: () => send({ type: "key_edited" }),
    toConfirm: () => send({ type: "continue", at: performance.now() }),
    back: () => send({ type: "back" }),
    commit: () => void commit(),
    retry: () => {
      const step = current.current;
      if (step.name !== "error") return;
      if (step.call === "prepare") prepare(step.chosen, step.afterKey);
      else if (step.call === "import") send({ type: "ask_key" });
      else void commit();
    },
    prepareAgain: () => {
      const step = current.current;
      if (step.name === "error") prepare(step.chosen);
    },
    other: () => {
      abandon();
      send({ type: "other" });
    },
    close: () => {
      const { name } = current.current;
      if (name === "closed" || name === "restoring") return;
      // After a restore that succeeded, nothing is prepared any more.
      if (name !== "done") abandon();
      send({ type: "close" });
    },
  };
}
