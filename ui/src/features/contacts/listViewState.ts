/**
 * The search, filters and archived switch of each list, kept while the app runs so going back finds them (spec #58
 * decision 11). In memory only: they hold what the user typed. A restore forgets them (#66): the app starts afresh.
 */
import { useCallback, useSyncExternalStore } from "react";
import type { TableQuery } from "@/components/ui-kit/data-table/types";
import { onDatabaseReplaced } from "@/lib/databaseReplaced";

export type ListView =
  | "contacts.persons"
  | "contacts.companies"
  | "clients.clients"
  | "clients.prospects"
  | "matters.matters";
export type ListViewState = Pick<TableQuery, "search" | "filters" | "showArchived"> & {
  /** The history entry whose link last set the filters: going back to it finds what the user changed since. */
  link?: string;
};

export const NO_IDS: string[] = [];

/** The values chosen in a multiple choice filter; the same empty array while there are none. */
export const chosenIds = (view: ListViewState, filter: string): string[] => {
  const value = view.filters[filter];
  return Array.isArray(value) ? value : NO_IDS;
};

const INITIAL: ListViewState = { search: "", filters: {}, showArchived: false };

const states = new Map<ListView, ListViewState>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useListViewState(view: ListView): [ListViewState, (change: Partial<ListViewState>) => void] {
  const state = useSyncExternalStore(subscribe, () => states.get(view) ?? INITIAL);
  const update = useCallback(
    (change: Partial<ListViewState>) => {
      states.set(view, { ...(states.get(view) ?? INITIAL), ...change });
      for (const listener of listeners) listener();
    },
    [view],
  );
  return [state, update];
}

/** Back to the defaults. No list is on screen: a restore unmounts the app first, and the tests between two renders. */
export function resetListViewState(): void {
  states.clear();
}

onDatabaseReplaced(resetListViewState);
