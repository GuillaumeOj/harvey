import { useSyncExternalStore } from "react";

/** A tiny observable list: later issues register entries at import time, the shell renders them. */
export function createRegistry<T>() {
  let entries: readonly T[] = [];
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const snapshot = () => entries;
  return {
    /** Adds `entry`; returns the function that removes it. */
    add(entry: T): () => void {
      entries = [...entries, entry];
      emit();
      return () => {
        entries = entries.filter((e) => e !== entry);
        emit();
      };
    },
    useEntries(): readonly T[] {
      return useSyncExternalStore(subscribe, snapshot);
    },
  };
}
