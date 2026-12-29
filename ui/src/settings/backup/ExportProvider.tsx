import { createContext, type ReactNode, type RefObject, useContext, useRef, useState } from "react";
import { catalogs, type MessageKey, t, tn } from "@/i18n";
import { appErrorOf, formatAppError } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import {
  type AppError,
  commands,
  type ExportFormat,
  type ExportOutcome,
  type ExportProgress,
  events,
  listenWhileActive,
  unwrap,
} from "@/lib/ipc";
import { useAnnounce, useMaintenanceContext } from "../context";

/** An export shorter than this goes straight from rest to its result (ux §6). */
export const PROGRESS_DELAY_MS = 400;

export type ConfirmReason = Extract<ExportOutcome, { status: "needs_confirmation" }>["reason"];

export type ExportResult =
  | { kind: "done"; summary: string }
  | { kind: "error"; message: string; hint: string | undefined };

export interface ExportController {
  format: ExportFormat;
  setFormat: (format: ExportFormat) => void;
  /** A command is in flight: the panel is open or the export runs. */
  running: boolean;
  /** Set once the export has run long enough to be shown. */
  progress: ExportProgress | null;
  result: ExportResult | null;
  revealError: string | null;
  /** The destination needs a confirmation: the dialog is open. */
  confirm: ConfirmReason | null;
  dismissConfirm: () => void;
  /** « Exporter… », `null` while another section is shown. */
  buttonRef: RefObject<HTMLButtonElement | null>;
  /** Counts the commands that have answered. */
  settled: number;
  /** `confirmed`: export to the destination kept by the last call, with no panel. */
  start: (confirmed: boolean) => Promise<void>;
  reveal: () => Promise<void>;
}

const ExportContext = createContext<ExportController | null>(null);

export function useExport(): ExportController {
  const controller = useContext(ExportContext);
  if (!controller) throw new Error("useExport must be used inside an <ExportProvider>");
  return controller;
}

/** A `conflict` or `validation` with its own catalog message says it all; anything else gets its kind's message. */
function errorResult(error: AppError): ExportResult {
  if (error.kind === "conflict" || error.kind === "validation") {
    const key = `${error.kind}.${error.key}`;
    if (Object.hasOwn(catalogs.fr, key)) return { kind: "error", message: t(key as MessageKey), hint: undefined };
  }
  const hint = error.kind === "storage" ? undefined : t("settings.backup.export.error.retry_hint");
  return { kind: "error", message: formatAppError(error), hint };
}

/**
 * The state of the export, held above the sections: the format, the progress and the result survive a section change.
 * It lives as long as the window.
 */
export function ExportProvider({ children }: { children: ReactNode }) {
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const [format, setFormat] = useState<ExportFormat>("json");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmReason | null>(null);
  const [settled, setSettled] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  // Counts the exports: a reveal that answers after a newer one started is dropped.
  const generation = useRef(0);

  const start = async (confirmed: boolean) => {
    if (busy.current) return;
    busy.current = true;
    generation.current += 1;
    setRunning(true);
    setResult(null);
    setRevealError(null);

    let delay: ReturnType<typeof setTimeout> | undefined;
    let off = () => {};
    // The listener is in place before the command, and lives only as long as it: a late event changes nothing.
    await new Promise<void>((ready) => {
      off = listenWhileActive(
        events.exportProgress,
        "export_progress",
        (next) => {
          setProgress(next);
          delay ??= setTimeout(() => {
            setVisible(true);
            announce(t("settings.backup.export.progress.title"));
          }, PROGRESS_DELAY_MS);
        },
        ready,
        ready,
      );
    });

    try {
      const outcome = await unwrap(commands.exportAll(format, confirmed));
      if (outcome.status === "needs_confirmation") setConfirm(outcome.reason);
      if (outcome.status === "done") {
        const summary = t("settings.backup.export.done.summary", {
          rows: tn("settings.backup.export.done.rows", outcome.rows, { count: formatInteger(outcome.rows) }),
          tables: tn("settings.backup.export.done.tables", outcome.tables, { count: formatInteger(outcome.tables) }),
        });
        setResult({ kind: "done", summary });
        announce(t("settings.backup.export.done.announce", { summary }));
      }
    } catch (reason) {
      const error = appErrorOf(reason) ?? { kind: "internal" };
      if (error.kind === "maintenance") maintenance.markActive();
      else setResult(errorResult(error));
    } finally {
      off();
      clearTimeout(delay);
      busy.current = false;
      setRunning(false);
      setProgress(null);
      setVisible(false);
      setSettled((count) => count + 1);
    }
  };

  const reveal = async () => {
    const current = generation.current;
    // Cleared first, so that the same failure is read again.
    setRevealError(null);
    try {
      await unwrap(commands.exportReveal());
    } catch (reason) {
      if (generation.current !== current) return;
      setRevealError(
        appErrorOf(reason)?.kind === "not_found"
          ? t("settings.backup.export.reveal.not_found")
          : formatAppError(reason),
      );
    }
  };

  return (
    <ExportContext
      value={{
        format,
        setFormat,
        running,
        progress: visible ? progress : null,
        result,
        revealError,
        confirm,
        dismissConfirm: () => setConfirm(null),
        buttonRef,
        settled,
        start,
        reveal,
      }}
    >
      {children}
    </ExportContext>
  );
}
