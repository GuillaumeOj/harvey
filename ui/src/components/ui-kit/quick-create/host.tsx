import type { LucideIcon } from "lucide-react";
import { createContext, type ReactNode, useEffect, useSyncExternalStore } from "react";
import { registerQuickCreate } from "@/app/quickCreate";
import type { MessageKey } from "@/i18n";
import { currentFocus } from "@/lib/focus";

export interface QuickCreateModalEntry {
  id: string;
  labelKey: MessageKey;
  icon?: LucideIcon;
  /** `false`: no entry in the « + » menu, the modal is opened from a page only. */
  menu?: boolean;
  /**
   * The modal, open: `<QuickCreateModal open onOpenChange={(o) => !o && close()} …>`. `args` is what `openQuickCreate`
   * was given: `undefined` from the « + » menu.
   */
  render: (close: () => void, args?: unknown) => ReactNode;
}

interface State {
  entries: readonly QuickCreateModalEntry[];
  openId: string | null;
  /** Where focus goes back on close, taken when it opens. */
  returnTo: HTMLElement | null;
  /** The opening arguments, handed to the modal. */
  args: unknown;
}

let state: State = { entries: [], openId: null, returnTo: null, args: undefined };
const listeners = new Set<() => void>();

function update(change: Partial<State>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Registers a quick-create modal (spec decision 8): its entry in the « + » menu (`registerQuickCreate`, #40) and its
 * body, rendered by `<QuickCreateHost />`. Returns the function that removes both (and closes it if open).
 */
export function registerQuickCreateModal(entry: QuickCreateModalEntry): () => void {
  const { id, labelKey, icon, menu = true } = entry;
  const removeMenu = menu
    ? registerQuickCreate({ id, labelKey, ...(icon && { icon }), run: (opener) => openQuickCreate(id, opener) })
    : undefined;
  update({ entries: [...state.entries, entry] });
  return () => {
    removeMenu?.();
    update({
      entries: state.entries.filter((e) => e !== entry),
      openId: state.openId === id ? null : state.openId,
    });
  };
}

/**
 * Opens the registered modal `id` from anywhere (`⌘N` of a page). One at a time: ignored while another is open.
 * Focus goes back to `opener` on close, else to what has focus now. `args` goes to the modal's `render`; a feature that
 * takes some exports a typed function around this one.
 */
export function openQuickCreate(id: string, opener?: HTMLElement, args?: unknown): void {
  if (state.openId !== null || !state.entries.some((entry) => entry.id === id)) return;
  update({ openId: id, returnTo: opener ?? currentFocus(), args });
}

/** The element the host's open modal gives focus back to on close; `undefined` outside the host. */
export const QuickCreateReturnTo = createContext<HTMLElement | null | undefined>(undefined);

function close(): void {
  update({ openId: null, args: undefined });
}

/** Renders the open quick-create modal, if any. Mounted once in `AppShell`. */
export function QuickCreateHost() {
  const { entries, openId, returnTo, args } = useSyncExternalStore(subscribe, () => state);
  const entry = entries.find((e) => e.id === openId);
  // The state outlives the shell: without this the modal would be open again when the shell comes back.
  useEffect(() => close, []);
  // Keyed by id: each opening starts from a fresh modal (and form).
  return entry ? (
    <QuickCreateReturnTo.Provider key={entry.id} value={returnTo}>
      {entry.render(close, args)}
    </QuickCreateReturnTo.Provider>
  ) : null;
}
