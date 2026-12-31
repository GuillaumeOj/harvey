/** `ids` with `id` moved to `index` (clamped to the ends). */
export function moveTo(ids: readonly string[], id: string, index: number): string[] {
  const rest = ids.filter((x) => x !== id);
  const at = Math.min(Math.max(index, 0), rest.length);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/**
 * Where a dragged row lands: the number of the other rows whose vertical middle is above the pointer (ux §5.6). The
 * rects are the other rows' in display order.
 */
export function landingIndex(others: readonly { top: number; bottom: number }[], pointerY: number): number {
  return others.filter((r) => (r.top + r.bottom) / 2 < pointerY).length;
}

/** Same members, whatever the order: a refetch that adds or removes a value cancels a pick-up (ux §5.7). */
export function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/** Movement past which a pointer down on the handle becomes a drag (ux §5.6). */
export const DRAG_THRESHOLD_PX = 4;
/** Within this distance of the scroller's edge, the drag scrolls. */
export const AUTO_SCROLL_EDGE_PX = 40;
export const AUTO_SCROLL_STEP_PX = 12;
