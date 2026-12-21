/**
 * Search orchestration of the `@` menu (spec §3.9): one provider call per visible type, debounced 150 ms, the stale
 * calls aborted, per-group loading and error states. An empty query searches nothing. A controller lives for one
 * opening of the menu, so the archived toggle resets each time. Nothing is logged: a failing source only marks its group.
 */

import { type GroupState, MAX_PER_GROUP } from "./menu-logic";
import type { MentionCandidate, MentionEntity, MentionProvider } from "./provider";

export const SEARCH_DEBOUNCE_MS = 150;

export type SearchState = {
  query: string;
  includeArchived: boolean;
  groups: Partial<Record<MentionEntity, GroupState>>;
};

export type SearchController = {
  getState(): SearchState;
  subscribe(listener: () => void): () => void;
  setQuery(query: string): void;
  setIncludeArchived(include: boolean): void;
  dispose(): void;
};

export function createSearchController(
  provider: MentionProvider,
  debounceMs: number = SEARCH_DEBOUNCE_MS,
): SearchController {
  let state: SearchState = { query: "", includeArchived: false, groups: {} };
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;

  const emit = (next: SearchState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    controller?.abort();
    controller = null;
  };

  function run() {
    timer = null;
    const { includeArchived } = state;
    // The provider is promised a query of at least one character: no stray spaces around it.
    const query = state.query.trim();
    const mine = new AbortController();
    controller = mine;
    for (const type of provider.types) {
      // `new Promise` turns a source that throws before returning a promise into a failed group, not a stuck one.
      new Promise<readonly MentionCandidate[]>((resolve) =>
        resolve(provider.search(query, [type], { includeArchived, limit: MAX_PER_GROUP, signal: mine.signal })),
      )
        .then(
          (candidates): GroupState => ({ status: "ready", candidates }),
          (): GroupState => ({ status: "error" }),
        )
        .then((group) => {
          if (!mine.signal.aborted) emit({ ...state, groups: { ...state.groups, [type]: group } });
        });
    }
  }

  function schedule(immediate: boolean) {
    cancel();
    if (state.query.trim() === "") return emit({ ...state, groups: {} });
    emit({ ...state, groups: Object.fromEntries(provider.types.map((t) => [t, { status: "loading" }])) });
    if (immediate) run();
    else timer = setTimeout(run, debounceMs);
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setQuery(query) {
      state = { ...state, query };
      schedule(false);
    },
    setIncludeArchived(include) {
      if (include === state.includeArchived) return;
      state = { ...state, includeArchived: include };
      schedule(true);
    },
    dispose() {
      cancel();
      listeners.clear();
    },
  };
}
