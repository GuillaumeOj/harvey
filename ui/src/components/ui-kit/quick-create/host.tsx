import type { LucideIcon } from "lucide-react";
import { Fragment, type ReactNode, useSyncExternalStore } from "react";
import { registerQuickCreate } from "@/app/quickCreate";
import type { MessageKey } from "@/i18n";

export interface QuickCreateModalEntry {
  id: string;
  labelKey: MessageKey;
  icon?: LucideIcon;
  /** The modal, open: `<QuickCreateModal open onOpenChange={(o) => !o && close()} …>`. */
  render: (close: () => void) => ReactNode;
}

interface State {
  entries: readonly QuickCreateModalEntry[];
  openId: string | null;
}

let state: State = { entries: [], openId: null };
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
  const { id, labelKey, icon } = entry;
  const removeMenu = registerQuickCreate({ id, labelKey, ...(icon && { icon }), run: () => openQuickCreate(id) });
  update({ entries: [...state.entries, entry] });
  return () => {
    removeMenu();
    update({
      entries: state.entries.filter((e) => e !== entry),
      openId: state.openId === id ? null : state.openId,
    });
  };
}

/** Opens the registered modal `id` from anywhere (`⌘N` of a page). One at a time: ignored while another is open. */
export function openQuickCreate(id: string): void {
  if (state.openId !== null || !state.entries.some((entry) => entry.id === id)) return;
  update({ openId: id });
}

function close(): void {
  update({ openId: null });
}

/** Renders the open quick-create modal, if any. Mounted once in `AppShell`. */
export function QuickCreateHost() {
  const { entries, openId } = useSyncExternalStore(subscribe, () => state);
  const entry = entries.find((e) => e.id === openId);
  // Keyed by id: each opening starts from a fresh modal (and form).
  return entry ? <Fragment key={entry.id}>{entry.render(close)}</Fragment> : null;
}
