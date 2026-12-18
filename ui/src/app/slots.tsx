import type { ComponentType } from "react";
import { createRegistry } from "./registry";

export type ToolbarSlot = "timer" | "approvals";

const registry = createRegistry<{ slot: ToolbarSlot; Component: ComponentType }>();

/**
 * Fills a toolbar slot: the timer chip (#85) or the approvals badge (#127). The last registration wins; returns the
 * function that removes it.
 */
export function registerToolbarSlot(slot: ToolbarSlot, Component: ComponentType): () => void {
  return registry.add({ slot, Component });
}

function Slot({ slot }: { slot: ToolbarSlot }) {
  const Component = registry.useEntries().findLast((entry) => entry.slot === slot)?.Component;
  // Empty: nothing rendered, so the slot takes no width.
  return Component ? <Component /> : null;
}

export function TimerChipSlot() {
  return <Slot slot="timer" />;
}

export function ApprovalsBadgeSlot() {
  return <Slot slot="approvals" />;
}
