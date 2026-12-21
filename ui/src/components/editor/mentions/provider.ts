/**
 * The `MentionProvider` (api-contract §3): what the `@` menu searches and how mention chips learn their current
 * label. The default provider reads the registered sources (empty in M1) and `mention_resolve`; a fake serves tests.
 * Nothing here logs: queries, labels and ids are document content.
 */

import { commands, unwrap } from "@/lib/ipc";
import type { MentionEntity } from "@/lib/richtext/document";
import { normalise } from "./normalise";

export type { MentionEntity };

export type MentionKey = `${MentionEntity}:${string}`;
export type MentionTarget = { entity: MentionEntity; id: string };
export type MentionCandidate = {
  entity: MentionEntity;
  id: string;
  /** Becomes the stored snapshot. */
  label: string;
  subtitle?: string;
  archived: boolean;
};
export type Resolved = { label: string; archived: boolean } | "deleted";
/** `limit` applies after ordering: with `includeArchived`, live candidates come first, then archived ones. */
export type SearchOptions = { includeArchived: boolean; limit: number; signal: AbortSignal };

export interface MentionProvider {
  /** Types that can be searched. A type not listed is hidden from the menu. */
  readonly types: readonly MentionEntity[];
  /** Candidates of `types` for `query` (≥ 1 char). The menu passes one type per call, so a rejection marks one group. */
  search(query: string, types: readonly MentionEntity[], opts: SearchOptions): Promise<MentionCandidate[]>;
  /** Current state of `targets`. A key missing from the map = unknown → the snapshot label. */
  resolve(targets: readonly MentionTarget[]): Promise<Map<MentionKey, Resolved>>;
}

export const mentionKey = (target: MentionTarget): MentionKey => `${target.entity}:${target.id}`;

// --- Sources ----------------------------------------------------------------------------------------------------

export type MentionSource = {
  entity: MentionEntity;
  search(query: string, opts: SearchOptions): Promise<MentionCandidate[]>;
};

const sources = new Map<MentionEntity, MentionSource>();

/** Registers the search source of an entity type, once, in the module that owns the entity's queries. */
export function registerMentionSource(source: MentionSource): void {
  if (sources.has(source.entity)) throw new Error(`A mention source is already registered for "${source.entity}"`);
  sources.set(source.entity, source);
}

/** Empties the registry. For tests only. */
export function clearMentionSources(): void {
  sources.clear();
}

export const defaultMentionProvider: MentionProvider = {
  get types() {
    return [...sources.keys()];
  },
  async search(query, types, opts) {
    const found = await Promise.all(types.map((type) => sources.get(type)?.search(query, opts) ?? []));
    return found.flat();
  },
  async resolve(targets) {
    const out = new Map<MentionKey, Resolved>();
    if (targets.length === 0) return out;
    const resolutions = await unwrap(commands.mentionResolve([...targets]));
    for (const [i, target] of targets.entries()) {
      const resolution = resolutions[i];
      if (resolution?.status === "present") {
        out.set(mentionKey(target), { label: resolution.label, archived: resolution.archived });
      } else if (resolution?.status === "deleted") {
        out.set(mentionKey(target), "deleted");
      }
    }
    return out;
  },
};

// --- Fake -------------------------------------------------------------------------------------------------------

export type FakeMentionFixtures = {
  /** Filtered accent- and case-insensitively by label. */
  candidates?: MentionCandidate[];
  resolved?: Partial<Record<MentionKey, Resolved>>;
  /** Default: the types present in `candidates`. */
  types?: MentionEntity[];
  delayMs?: number;
  failSearch?: MentionEntity[];
  failResolve?: boolean;
};

const abortError = () => new DOMException("Aborted", "AbortError");

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createFakeMentionProvider(fixtures: FakeMentionFixtures = {}): MentionProvider {
  const candidates = fixtures.candidates ?? [];
  const types = fixtures.types ?? [...new Set(candidates.map((c) => c.entity))];
  const delayMs = fixtures.delayMs ?? 0;
  return {
    types,
    async search(query, wanted, opts) {
      await wait(delayMs, opts.signal);
      if (wanted.some((type) => fixtures.failSearch?.includes(type))) throw new Error("search failed");
      const needle = normalise(query);
      const hits = candidates.filter(
        (c) =>
          wanted.includes(c.entity) && (opts.includeArchived || !c.archived) && normalise(c.label).includes(needle),
      );
      const ordered = [...hits.filter((c) => !c.archived), ...hits.filter((c) => c.archived)];
      return ordered.slice(0, opts.limit);
    },
    async resolve(targets) {
      await wait(delayMs);
      if (fixtures.failResolve) throw new Error("resolve failed");
      const out = new Map<MentionKey, Resolved>();
      for (const target of targets) {
        const resolved = fixtures.resolved?.[mentionKey(target)];
        if (resolved !== undefined) out.set(mentionKey(target), resolved);
      }
      return out;
    },
  };
}
