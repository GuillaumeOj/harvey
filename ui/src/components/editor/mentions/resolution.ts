/**
 * The resolution cache (api-contract §4): each chip reads the TanStack Query key `[entity, "mention", id]`, so
 * `entity_changed` on `person` refetches every person chip through `rootsFor`. A batcher per QueryClient and provider
 * collects the keys asked for in one tick and makes ONE `provider.resolve` (split at `MAX_RESOLVE_TARGETS`). Errors
 * reach no log: the chip falls back to its snapshot.
 */
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMentionProvider } from "./MentionProviderScope";
import { type MentionKey, type MentionProvider, type MentionTarget, mentionKey } from "./provider";

/** Mirror of `MAX_RESOLVE_TARGETS` in `harvey-core`. */
export const MAX_RESOLVE_TARGETS = 1_000;

/** A canonical lowercase UUIDv7 (RFC variant): the only ids `mention_resolve` accepts. */
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isMentionId = (id: string): boolean => UUID_V7.test(id);

export type MentionResolutionData =
  | { status: "present"; label: string; archived: boolean }
  | { status: "deleted" }
  | { status: "unknown" };

const UNKNOWN: MentionResolutionData = { status: "unknown" };

type Waiter = { resolve: (data: MentionResolutionData) => void; reject: (error: unknown) => void };

export type MentionBatcher = { request(target: MentionTarget): Promise<MentionResolutionData> };

export function createMentionBatcher(provider: MentionProvider): MentionBatcher {
  let pending = new Map<MentionKey, { target: MentionTarget; waiters: Waiter[] }>();
  let scheduled = false;

  async function resolveChunk(chunk: { target: MentionTarget; waiters: Waiter[] }[]) {
    try {
      const resolved = await provider.resolve(chunk.map((entry) => entry.target));
      for (const { target, waiters } of chunk) {
        const value = resolved.get(mentionKey(target));
        const data: MentionResolutionData =
          value === undefined
            ? UNKNOWN
            : value === "deleted"
              ? { status: "deleted" }
              : { status: "present", label: value.label, archived: value.archived };
        for (const waiter of waiters) waiter.resolve(data);
      }
    } catch (error) {
      for (const { waiters } of chunk) for (const waiter of waiters) waiter.reject(error);
    }
  }

  function flush() {
    const batch = [...pending.values()];
    pending = new Map();
    scheduled = false;
    const valid = batch.filter((entry) => {
      if (isMentionId(entry.target.id)) return true;
      for (const waiter of entry.waiters) waiter.resolve(UNKNOWN);
      return false;
    });
    for (let i = 0; i < valid.length; i += MAX_RESOLVE_TARGETS) {
      void resolveChunk(valid.slice(i, i + MAX_RESOLVE_TARGETS));
    }
  }

  return {
    request(target) {
      return new Promise((resolve, reject) => {
        const key = mentionKey(target);
        const entry = pending.get(key) ?? { target, waiters: [] };
        entry.waiters.push({ resolve, reject });
        pending.set(key, entry);
        if (!scheduled) {
          scheduled = true;
          setTimeout(flush, 0);
        }
      });
    },
  };
}

const batchers = new WeakMap<QueryClient, WeakMap<MentionProvider, MentionBatcher>>();

function batcherFor(client: QueryClient, provider: MentionProvider): MentionBatcher {
  const perProvider = batchers.get(client) ?? new WeakMap<MentionProvider, MentionBatcher>();
  batchers.set(client, perProvider);
  const batcher = perProvider.get(provider) ?? createMentionBatcher(provider);
  perProvider.set(provider, batcher);
  return batcher;
}

export const mentionQueryKey = (target: MentionTarget) => [target.entity, "mention", target.id] as const;

export type MentionResolution =
  | { status: "pending" }
  | { status: "unknown" }
  | { status: "present"; label: string; archived: boolean }
  | { status: "deleted" };

/** The current state of a chip's target. `pending` and `unknown` both mean "show the snapshot". */
export function useMentionResolution(target: MentionTarget): MentionResolution {
  const client = useQueryClient();
  const provider = useMentionProvider();
  const query = useQuery({
    queryKey: mentionQueryKey(target),
    queryFn: () => batcherFor(client, provider).request(target),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (query.data) return query.data;
  return query.isError ? UNKNOWN : { status: "pending" };
}
