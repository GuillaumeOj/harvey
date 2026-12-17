import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { type EntityChanged, events } from "@/lib/ipc";

/** Root keys of the views derived from every entity. */
export const DEFAULT_DERIVED: readonly string[] = ["dashboard", "search"];

/** Extra derived root keys per entity. Features extend it. */
export const DERIVED: Record<string, readonly string[]> = {};

const COALESCE_MS = 100;
const WILDCARD = "*";

/** Subscribes to `entity_changed`; returns the unsubscribe. Safe to call before the listener is registered. */
export function onEntityChanged(listener: (e: EntityChanged) => void, onListening?: () => void): () => void {
  let active = true;
  let off: (() => void) | null = null;
  events.entityChanged
    .listen((event) => listener(event.payload))
    .then(
      (unlisten) => {
        if (!active) return unlisten();
        off = unlisten;
        onListening?.();
      },
      // Only the registration failing is a listen failure: an error thrown by `onListening` is not swallowed here.
      () => console.error("entity_changed: listen failed"),
    );
  return () => {
    active = false;
    off?.();
    off = null;
  };
}

/** The root keys to invalidate for an event; `null` means everything. */
export function rootsFor(e: EntityChanged): string[] | null {
  if (e.entity === WILDCARD) return null;
  return [
    ...new Set([e.entity, ...DEFAULT_DERIVED, ...(Object.hasOwn(DERIVED, e.entity) ? (DERIVED[e.entity] ?? []) : [])]),
  ];
}

/** Collects events for 100 ms, then invalidates once. Returns `{ push, cancel }`. */
export function createInvalidator(client: QueryClient, delay = COALESCE_MS) {
  let roots = new Set<string>();
  let all = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    const wholeCache = all;
    const keys = roots;
    all = false;
    roots = new Set();
    if (wholeCache) void client.invalidateQueries();
    else for (const root of keys) void client.invalidateQueries({ queryKey: [root] });
  };

  return {
    push(e: EntityChanged) {
      const r = rootsFor(e);
      if (r === null) all = true;
      else for (const k of r) roots.add(k);
      timer ??= setTimeout(flush, delay);
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      all = false;
      roots = new Set();
    },
  };
}

/** Mount once under the `QueryClientProvider`: turns `entity_changed` into query invalidations. */
export function useEntityChangedInvalidation(): void {
  const client = useQueryClient();
  useEffect(() => {
    const invalidator = createInvalidator(client);
    // Events emitted before the listener is registered are lost: refetch everything once it is.
    const off = onEntityChanged(invalidator.push, () => invalidator.push({ entity: WILDCARD, ids: [], source: "app" }));
    return () => {
      off();
      invalidator.cancel();
    };
  }, [client]);
}
