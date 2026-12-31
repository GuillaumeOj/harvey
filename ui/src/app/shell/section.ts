import { useLayoutEffect, useSyncExternalStore } from "react";
import type { NavId } from "../nav";

let section: NavId | null = null;
const listeners = new Set<() => void>();

function setSection(next: NavId | null): void {
  if (next === section) return;
  section = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The section the page shown says it belongs to; `null`: the one its address starts with. */
export const useSection = (): NavId | null => useSyncExternalStore(subscribe, () => section);

/** The page belongs to `id` in the sidebar whatever its address: a prospect is at `/clients/$id`. */
export function usePageSection(id: NavId): void {
  useLayoutEffect(() => {
    setSection(id);
    return () => setSection(null);
  }, [id]);
}
