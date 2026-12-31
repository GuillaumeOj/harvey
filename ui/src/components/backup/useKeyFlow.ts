import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import type { BackupCommands } from "@/lib/backup/commands";
import { type BackupAction, backupErrorMessage } from "@/lib/backup/messages";
import { appErrorOf } from "@/lib/errors";
import { events, listenWhileActive, unwrap } from "@/lib/ipc";
import { loadSheetFonts } from "./RecoverySheet";

export type KeyFlowPhase =
  | { kind: "loading" }
  /** The only place that holds the key: component state, gone with the component. */
  | { kind: "shown"; text: string }
  | { kind: "unreadable"; message: string }
  /** Confirmed, here or in the other window: Harvey does not show it any more. */
  | { kind: "confirmed" };

export interface KeyFlowOptions {
  /** The commands of the window that hosts the flow. */
  commands: Pick<BackupCommands, "keyExport" | "keyConfirmSaved" | "print">;
  announce: (message: string) => void;
  /** Rust says the key was confirmed before: another window did it, or the status shown was old. */
  onAlreadyConfirmed?: () => void;
  /** The Keychain has no key, or refused it. */
  onUnavailable?: () => void;
  /** The host shows why `confirm` failed; without it the flow does, under the checkbox. */
  onConfirmFailed?: (error: unknown) => void;
  /** The key was read, maybe after a refusal. */
  onAvailable?: () => void;
}

export interface KeyFlow {
  phase: KeyFlowPhase;
  busy: "print" | "file" | "confirm" | null;
  /** The key was saved to a file. */
  saved: boolean;
  /** Under the two buttons. */
  actionError: string | null;
  ticked: boolean;
  setTicked: (ticked: boolean) => void;
  /** Under the checkbox. */
  confirmError: string | null;
  checkboxRef: RefObject<HTMLButtonElement | null>;
  print: () => void;
  saveFile: () => void;
  /** Resolves to true once the key is confirmed. Otherwise the flow says what is missing. */
  confirm: () => Promise<boolean>;
  /** Reads the key again, after it could not be: the error comes back if it still cannot. */
  retry: () => void;
}

const isAlreadySaved = (error: unknown) => {
  const app = appErrorOf(error);
  return app?.kind === "conflict" && app.key === "backup.recovery_key_already_saved";
};

/**
 * Showing, printing, saving and confirming the recovery key (backup-ux.md §4.2), for the dialog of Réglages and for the
 * onboarding. The commands are called directly, never through a query or a mutation: their cache would keep the key.
 */
export function useKeyFlow(options: KeyFlowOptions): KeyFlow {
  const latest = useRef(options);
  latest.current = options;
  const [phase, setPhase] = useState<KeyFlowPhase>({ kind: "loading" });
  const [busy, setBusy] = useState<KeyFlow["busy"]>(null);
  const [saved, setSaved] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ticked, setTickedState] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const checkboxRef = useRef<HTMLButtonElement>(null);
  const working = useRef(false);
  // While Rust confirms, the key on screen must not change under it.
  const confirming = useRef(false);
  const alive = useRef(true);
  const reads = useRef(0);
  /** The read on its way: the key on screen may be an old one. */
  const reading = useRef<Promise<void> | null>(null);

  /** The key on screen, for the async code: dropped with the phase. */
  const key = useRef<string | null>(null);
  /** The kind of the phase, for the same code. */
  const shownKind = useRef<KeyFlowPhase["kind"]>("loading");

  /** Another key, or none: what was printed, saved or ticked was about the one before. */
  const show = useCallback((next: KeyFlowPhase) => {
    const text = next.kind === "shown" ? next.text : null;
    if (text !== null && key.current === text) return;
    key.current = text;
    shownKind.current = next.kind;
    setPhase(next);
    setSaved(false);
    setTickedState(false);
    setActionError(null);
    setConfirmError(null);
  }, []);

  const read = useCallback(async () => {
    if (confirming.current) return;
    reads.current += 1;
    const mine = reads.current;
    const current = () => alive.current && mine === reads.current && !confirming.current;
    try {
      const result = await unwrap(latest.current.commands.keyExport("display"));
      if (!current() || result.kind !== "displayed") return;
      show({ kind: "shown", text: result.text });
      latest.current.onAvailable?.();
    } catch (error) {
      if (!current()) return;
      if (isAlreadySaved(error)) {
        // Said already: by this flow, whose own confirmation announces a change too, or at an earlier one.
        if (shownKind.current === "confirmed") return;
        show({ kind: "confirmed" });
        latest.current.onAlreadyConfirmed?.();
        return;
      }
      show({ kind: "unreadable", message: backupErrorMessage(error) });
      if (appErrorOf(error)?.kind === "permission_denied") latest.current.onUnavailable?.();
    }
  }, [show]);

  const load = useCallback(async () => {
    const mine = read();
    reading.current = mine;
    await mine;
    if (reading.current === mine) reading.current = null;
  }, [read]);

  // Read once the listener is live, so that no change falls in between.
  useEffect(() => {
    alive.current = true;
    const reload = () => void load();
    const off = listenWhileActive(events.backupChanged, "backup_changed", reload, reload, reload);
    return () => {
      alive.current = false;
      key.current = null;
      off();
    };
  }, [load]);

  const run = async (kind: "print" | "file", action: BackupAction, work: () => Promise<void>) => {
    if (working.current || phase.kind !== "shown") return;
    working.current = true;
    setBusy(kind);
    setActionError(null);
    try {
      await work();
    } catch (error) {
      if (!alive.current) return;
      setActionError(backupErrorMessage(error, action));
      if (appErrorOf(error)?.kind === "permission_denied") latest.current.onUnavailable?.();
    } finally {
      working.current = false;
      if (alive.current) setBusy(null);
    }
  };

  const print = () =>
    void run("print", "print", async () => {
      await loadSheetFonts();
      // Closed meanwhile, or the key cannot be read any more: the sheet is gone, and the panel would print the window.
      if (key.current !== null) await unwrap(options.commands.print());
    });

  const saveFile = () =>
    void run("file", "key_file", async () => {
      const exported = key.current;
      const result = await unwrap(options.commands.keyExport("file"));
      if (!alive.current || result.kind !== "saved") return;
      latest.current.onAvailable?.();
      if (key.current !== exported) return;
      setSaved(true);
      options.announce(t("backup.key.file_done"));
    });

  const confirm = async (): Promise<boolean> => {
    if (phase.kind === "confirmed") return true;
    if (phase.kind !== "shown" || working.current) return false;
    if (!ticked) {
      setConfirmError(t("backup.key.checkbox_missing"));
      checkboxRef.current?.focus();
      return false;
    }
    working.current = true;
    setBusy("confirm");
    setConfirmError(null);
    const kept = key.current;
    try {
      // Rust confirms the active key, whichever it is: never one that this screen has not shown.
      while (reading.current) await reading.current;
      if (!alive.current || key.current !== kept) return false;
      confirming.current = true;
      await unwrap(options.commands.keyConfirmSaved());
      if (alive.current) show({ kind: "confirmed" });
      return true;
    } catch (error) {
      // Before the read below, which a confirmation on its way would turn away.
      confirming.current = false;
      if (alive.current) {
        if (latest.current.onConfirmFailed) latest.current.onConfirmFailed(error);
        else setConfirmError(backupErrorMessage(error));
        // A change that came meanwhile was not read.
        void load();
      }
      return false;
    } finally {
      confirming.current = false;
      working.current = false;
      if (alive.current) setBusy(null);
    }
  };

  const setTicked = (next: boolean) => {
    setTickedState(next);
    if (next) setConfirmError(null);
  };

  const retry = () => {
    show({ kind: "loading" });
    void load();
  };

  return {
    phase,
    busy,
    saved,
    actionError,
    ticked,
    setTicked,
    confirmError,
    checkboxRef,
    print,
    saveFile,
    confirm,
    retry,
  };
}
