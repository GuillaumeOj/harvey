/** The segments of « Prospects actifs par statut » (dashboard-ux.md §6.1). */
import type { ProspectsByStatus_Serialize, RefTag_Serialize } from "@/bindings";

const MAX_SEGMENTS = 6;

export type Segment = {
  /** `null`: « Autres », the statuses folded together. */
  status: RefTag_Serialize | null;
  count: number;
  /** Whole percent; the shares add up to 100. */
  share: number;
};

/** Whole percentages of `counts` that add up to 100: the largest remainders get the points that rounding down leaves. */
function shares(counts: readonly number[], total: number): number[] {
  const floors = counts.map((count) => Math.floor((count * 100) / total));
  const left = 100 - floors.reduce((sum, share) => sum + share, 0);
  const favoured = counts
    .map((count, index) => ({ index, remainder: (count * 100) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index)
    .slice(0, left);
  for (const { index } of favoured) floors[index] = (floors[index] ?? 0) + 1;
  return floors;
}

/** In list order. Past six statuses, the five largest keep their own segment and the rest become « Autres », last. */
export function prospectSegments({ statuses }: ProspectsByStatus_Serialize) {
  const live = statuses.filter((entry) => entry.count > 0);
  const total = live.reduce((sum, entry) => sum + entry.count, 0);
  let kept: { status: RefTag_Serialize | null; count: number }[] = live;
  if (live.length > MAX_SEGMENTS) {
    const largest = new Set([...live].sort((a, b) => b.count - a.count).slice(0, MAX_SEGMENTS - 1));
    const own = live.filter((entry) => largest.has(entry));
    kept = [...own, { status: null, count: total - own.reduce((sum, entry) => sum + entry.count, 0) }];
  }
  const percents = shares(
    kept.map((entry) => entry.count),
    total,
  );
  const segments: Segment[] = kept.map(({ status, count }, index) => ({ status, count, share: percents[index] ?? 0 }));
  return { total, segments };
}
