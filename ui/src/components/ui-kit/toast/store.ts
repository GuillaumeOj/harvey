import { t } from "@/i18n";
import { formatAppError, isAppError } from "@/lib/errors";

/**
 * The toast store (`kit-ux.md` §3). Plain functions callable outside React; `<Toaster />` renders `getToasts()`.
 * At most 3 are shown, newest first. Identical `success` / `error` / `info` messages within 1 s collapse into one;
 * an undo toast is never collapsed (each carries its own `onUndo`).
 */
export type ToastKind = "success" | "error" | "info" | "undo";

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
  durationMs: number;
  onUndo?: () => void | Promise<void>;
}

export const MAX_TOASTS = 3;
export const COLLAPSE_WINDOW_MS = 1000;
export const DEFAULT_DURATION_MS: Record<ToastKind, number> = { success: 4000, info: 4000, error: 8000, undo: 8000 };

interface Entry extends ToastItem {
  createdAt: number;
  undoneMessage?: string;
}

/** Time left of each toast and, while running, when its timer fires; the store dismisses a toast when it ends. */
const timers = new Map<
  string,
  { remaining: number; startedAt: number | null; handle?: ReturnType<typeof setTimeout> }
>();
let paused = false;

let entries: Entry[] = []; // oldest first
let snapshot: readonly ToastItem[] = [];
let nextId = 0;
const listeners = new Set<() => void>();

function startTimer(id: string): void {
  const timer = timers.get(id);
  if (!timer) return;
  timer.startedAt = Date.now();
  timer.handle = setTimeout(() => dismiss(id), timer.remaining);
}

function stopTimer(id: string): void {
  const timer = timers.get(id);
  if (!timer || timer.startedAt === null) return;
  clearTimeout(timer.handle);
  timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
  timer.startedAt = null;
}

/** Hover, focus or a background window freezes the countdown of every toast; the time left is kept. */
export function pauseToasts(): void {
  if (paused) return;
  paused = true;
  for (const id of timers.keys()) stopTimer(id);
}

export function resumeToasts(): void {
  if (!paused) return;
  paused = false;
  for (const id of timers.keys()) startTimer(id);
}

function publish(next: Entry[]): void {
  for (const id of timers.keys()) {
    if (!next.some((entry) => entry.id === id)) {
      stopTimer(id);
      timers.delete(id);
    }
  }
  entries = next;
  snapshot = [...next].reverse().map(({ createdAt: _c, undoneMessage: _u, ...item }) => item);
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The visible toasts, newest first. Referentially stable between changes (for `useSyncExternalStore`). */
export function getToasts(): readonly ToastItem[] {
  return snapshot;
}

/** Test helper: forgets every toast and listener-visible state. */
export function resetToasts(): void {
  nextId = 0;
  paused = false;
  publish([]);
}

function evictFor(list: Entry[]): Entry[] {
  const next = [...list];
  while (next.length > MAX_TOASTS) {
    const index = next.findIndex((entry) => entry.kind !== "undo");
    next.splice(index === -1 ? 0 : index, 1);
  }
  return next;
}

function add(kind: ToastKind, message: string, extra: Partial<Entry> = {}): string {
  const now = Date.now();
  if (kind !== "undo") {
    const same = entries.find(
      (entry) => entry.kind === kind && entry.message === message && now - entry.createdAt < COLLAPSE_WINDOW_MS,
    );
    if (same) return same.id;
  }
  nextId += 1;
  const entry: Entry = {
    id: `toast-${nextId}`,
    kind,
    message,
    durationMs: DEFAULT_DURATION_MS[kind],
    createdAt: now,
    ...extra,
  };
  timers.set(entry.id, { remaining: entry.durationMs, startedAt: null });
  publish(evictFor([...entries, entry]));
  if (timers.has(entry.id) && !paused) startTimer(entry.id);
  return entry.id;
}

function dismiss(id: string): void {
  if (entries.some((entry) => entry.id === id)) publish(entries.filter((entry) => entry.id !== id));
}

export const toast = {
  success: (message: string): string => add("success", message),
  error: (message: string): string => add("error", message),
  info: (message: string): string => add("info", message),
  dismiss,
};

/** The text of a failed undo: the generic line, then the `AppError`'s message on the next line when there is one. */
function undoFailedMessage(reason: unknown): string {
  const known = isAppError(reason) || (reason instanceof Error && "error" in reason && isAppError(reason.error));
  return known ? `${t("toast.undo.failed")}\n${formatAppError(reason)}` : t("toast.undo.failed");
}

/** A toast with *Annuler*. The undo window is `durationMs` (8 s by default); the action itself stays done after it. */
export function toastUndo(opts: {
  message: string;
  onUndo: () => void | Promise<void>;
  durationMs?: number;
  undoneMessage?: string;
}): string {
  return add("undo", opts.message, {
    durationMs: opts.durationMs ?? DEFAULT_DURATION_MS.undo,
    onUndo: opts.onUndo,
    ...(opts.undoneMessage !== undefined && { undoneMessage: opts.undoneMessage }),
  });
}

/**
 * One activation of *Annuler*: the toast closes at once, `onUndo` runs once, then an info toast confirms
 * (`undoneMessage` or « Action annulée ») or an error toast explains. A second call for the same id does nothing.
 */
export async function runUndo(id: string): Promise<void> {
  const entry = entries.find((e) => e.id === id && e.kind === "undo");
  if (!entry?.onUndo) return;
  dismiss(id);
  try {
    await entry.onUndo();
  } catch (reason) {
    toast.error(undoFailedMessage(reason));
    return;
  }
  toast.info(entry.undoneMessage ?? t("toast.undone"));
}
