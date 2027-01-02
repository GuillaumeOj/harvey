import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { type EntityChanged, events, listenWhileActive } from "@/lib/ipc";

/** Root keys of the views derived from every entity. */
export const DEFAULT_DERIVED: readonly string[] = ["dashboard", "search"];

/** Extra derived root keys per entity. Features extend it. */
export const DERIVED: Record<string, readonly string[]> = {
  // Affiliations and the names in the lists (#56 emits nothing for the two records).
  person_company: ["person", "company", "client"],
  contact_point: ["person", "company", "client"],
  // The name and the archived flag of the other side of an affiliation, of a client's contact, of a matter's client and
  // of a party.
  person: ["company", "client", "matter", "matter_party"],
  company: ["person", "client", "matter", "matter_party"],
  // An affiliation role's label, colour and deactivated flag; the statuses, sources and areas of a client; the status,
  // area and party roles of a matter.
  ref_value: ["person", "company", "client", "matter", "matter_party"],
  // `Person.client` and `Company.client`, the `in_use` of the reference values, and the client of a matter.
  client: ["person", "company", "ref_value", "matter"],
  // `matter_roles`, and the `in_use` of the reference values.
  matter: ["person", "company", "ref_value"],
  matter_party: ["person", "company", "ref_value"],
  // `Matter.pinned`. Not `recent_matter`: opening a matter must not read it again.
  pinned_matter: ["matter"],
  // The reference preview of a new matter.
  numbering_scheme: ["matter"],
  numbering_counter: ["matter"],
};

/** Lists `root` as derived from each of `entities`. Idempotent: a module may be evaluated again (HMR). */
export function deriveFrom(root: string, entities: readonly string[]): void {
  for (const entity of entities) {
    const roots = DERIVED[entity] ?? [];
    if (!roots.includes(root)) DERIVED[entity] = [...roots, root];
  }
}

const COALESCE_MS = 100;
const WILDCARD = "*";

/** Subscribes to `entity_changed`; returns the unsubscribe. Safe to call before the listener is registered. */
export function onEntityChanged(listener: (e: EntityChanged) => void, onListening?: () => void): () => void {
  return listenWhileActive(events.entityChanged, "entity_changed", listener, onListening);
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

  const reset = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    all = false;
    roots = new Set();
  };

  const flush = () => {
    const wholeCache = all;
    const keys = roots;
    reset();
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
    cancel: reset,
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
