/**
 * The document ranges a batch of transactions changed, in final positions, merged: what the link and prop guards
 * rescan in `appendTransaction`. `extra` adds a step-specific range (an added link mark, an attribute step) that the
 * step map does not report.
 */
import type { Transaction } from "prosemirror-state";
import type { Step } from "prosemirror-transform";

export type Range = [number, number];

/** Sorted union of overlapping or touching ranges. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const merged: Range[] = [];
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

/** Changed ranges, merged after each step so the list stays short on long transactions, clamped to `size`. */
export function changedRanges(
  transactions: readonly Transaction[],
  size: number,
  extra?: (step: Step) => Range | undefined,
): Range[] {
  let ranges: Range[] = [];
  for (const step of transactions.flatMap((t) => t.steps)) {
    const map = step.getMap();
    const next: Range[] = ranges.map(([from, to]) => [map.map(from, -1), map.map(to, 1)]);
    const added = extra?.(step);
    if (added) next.push(added);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      next.push([newStart, newEnd]);
    });
    ranges = mergeRanges(next);
  }
  return ranges
    .map(([from, to]): Range => [Math.max(0, Math.min(from, size)), Math.min(to, size)])
    .filter(([from, to]) => from < to);
}
