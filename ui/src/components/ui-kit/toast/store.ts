import { t } from "@/i18n";
import { formatAppError, isAppError } from "@/lib/errors";

/**
 * The toast store (`kit-ux.md` §3). Plain functions callable outside React; `<Toaster />` renders `getToasts()`.
 * At most 3 are shown, newest first. Identical `success` / `error` / `info` messages within 1 s collapse into one;
 * a toast with an action is never collapsed (each has its own), nor evicted, unless it is an error: its action only
 * leads somewhere.
 */
export type ToastKind = "success" | "error" | "info" | "undo";

/** What the button of a toast does: « Annuler », « Ouvrir la fiche ». */
export interface ToastAction {
  label: string;
  /** Its accessible name, where the label alone does not say what it acts on. */
  name?: string;
  run: () => void | Promise<void>;
}

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
  durationMs: number;
  action?: ToastAction;
}

export const MAX_TOASTS = 3;
export const COLLAPSE_WINDOW_MS = 1000;
export const DEFAULT_DURATION_MS: Record<ToastKind, number> = { success: 4000, info: 4000, error: 8000, undo: 8000 };
/** Long enough to reach the action. */
const ACTION_DURATION_MS = 8000;

interface Entry extends ToastItem {
  createdAt: number;
}

/** Never collapsed nor evicted: its action would be lost. */
const isKept = ({ kind, action }: Pick<ToastItem, "kind" | "action">): boolean =>
  action !== undefined && kind !== "error";

/** Time left of each toast and, while running, when its timer fires; the store dismisses a toast when it ends. */
const timers = new Map<
  string,
  { remaining: number; startedAt: number | null; handle?: ReturnType<typeof setTimeout> }
>();
let paused = false;

let entries: Entry[] = []; // visible, oldest first
/** Toasts waiting for room: all 3 visible ones are kept (`isKept`). Oldest first. */
let queue: Entry[] = [];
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
  for (const listener of listeners) listener();
}

export function resumeToasts(): void {
  if (!paused) return;
  paused = false;
  for (const id of timers.keys()) startTimer(id);
  for (const listener of listeners) listener();
}

/** Replaces the visible toasts, showing queued ones while there is room; a toast's countdown starts when shown. */
function publish(next: Entry[]): void {
  const shown = [...next];
  while (shown.length < MAX_TOASTS && queue.length > 0) shown.push(queue.shift() as Entry);
  for (const id of timers.keys()) {
    if (!shown.some((entry) => entry.id === id)) {
      stopTimer(id);
      timers.delete(id);
    }
  }
  for (const entry of shown) {
    if (timers.has(entry.id)) continue;
    timers.set(entry.id, { remaining: entry.durationMs, startedAt: null });
    if (!paused) startTimer(entry.id);
  }
  entries = shown;
  snapshot = [...shown].reverse().map(({ createdAt: _c, ...item }) => item);
  for (const listener of listeners) listener();
}

/** Whether the countdowns are frozen (hover, focus or a background window). */
export function areToastsPaused(): boolean {
  return paused;
}

/** Time left of the toast `id` in ms (frozen while paused); 0 for an unknown or finished one. */
export function getRemainingMs(id: string): number {
  const timer = timers.get(id);
  if (!timer) return 0;
  return timer.startedAt === null ? timer.remaining : Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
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
  toast.clear();
}

function add(kind: ToastKind, message: string, extra: Partial<Entry> = {}): string {
  const now = Date.now();
  if (!isKept({ kind, ...extra })) {
    const same = [...entries, ...queue].find(
      (entry) =>
        !isKept(entry) &&
        entry.kind === kind &&
        entry.message === message &&
        now - entry.createdAt < COLLAPSE_WINDOW_MS,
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
  if (entries.length < MAX_TOASTS) {
    publish([...entries, entry]);
    return entry.id;
  }
  // Full: the oldest plain toast makes room; when all are kept the new one waits its turn.
  const oldestPlain = entries.findIndex((e) => !isKept(e));
  if (oldestPlain === -1) {
    queue.push(entry);
    return entry.id;
  }
  publish([...entries.filter((_, i) => i !== oldestPlain), entry]);
  return entry.id;
}

function dismiss(id: string): void {
  if (queue.some((entry) => entry.id === id)) queue = queue.filter((entry) => entry.id !== id);
  if (entries.some((entry) => entry.id === id)) publish(entries.filter((entry) => entry.id !== id));
}

export const toast = {
  success: (message: string, { action }: { action?: ToastAction } = {}): string =>
    add("success", message, action && { action, durationMs: ACTION_DURATION_MS }),
  error: (message: string, { action }: { action?: ToastAction } = {}): string =>
    add("error", message, action && { action }),
  info: (message: string): string => add("info", message),
  dismiss,
  /** Drops every toast, the waiting ones included: after a restore, an « Annuler » would act on other data. */
  clear: (): void => {
    queue = [];
    publish([]);
  },
};

/** The text of a failed undo: the generic line, then the `AppError`'s message on the next line when there is one. */
function undoFailedMessage(reason: unknown): string {
  const known = isAppError(reason) || (reason instanceof Error && "error" in reason && isAppError(reason.error));
  return known ? `${t("toast.undo.failed")}\n${formatAppError(reason)}` : t("toast.undo.failed");
}

/**
 * A toast with *Annuler*. The undo window is `durationMs` (8 s by default); the action itself stays done after it. Once
 * undone, an info toast confirms (`undoneMessage` or « Action annulée ») or an error toast explains.
 */
export function toastUndo(opts: {
  message: string;
  onUndo: () => void | Promise<void>;
  durationMs?: number;
  undoneMessage?: string;
}): string {
  const run = async () => {
    try {
      await opts.onUndo();
    } catch (reason) {
      toast.error(undoFailedMessage(reason));
      return;
    }
    toast.info(opts.undoneMessage ?? t("toast.undone"));
  };
  return add("undo", opts.message, {
    durationMs: opts.durationMs ?? DEFAULT_DURATION_MS.undo,
    action: { label: t("toast.undo"), run },
  });
}

/** One activation of a toast's action: the toast closes at once. A second call for the same id does nothing. */
export async function runAction(id: string): Promise<void> {
  const action = entries.find((e) => e.id === id)?.action;
  if (!action) return;
  dismiss(id);
  await action.run();
}
