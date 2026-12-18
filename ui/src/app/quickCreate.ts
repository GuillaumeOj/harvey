import type { LucideIcon } from "lucide-react";
import type { MessageKey } from "@/i18n";
import { createRegistry } from "./registry";

/** One entry of the toolbar's « + » menu. */
export interface QuickCreateEntry {
  id: string;
  labelKey: MessageKey;
  icon?: LucideIcon;
  /** `opener`: where focus goes back afterwards (the « + » button: the menu item is gone by then). */
  run: (opener?: HTMLElement) => void;
}

const registry = createRegistry<QuickCreateEntry>();

/** Adds an entry to the « + » menu; returns the function that removes it. Empty today: later issues fill it. */
export function registerQuickCreate(entry: QuickCreateEntry): () => void {
  return registry.add(entry);
}

/** The « + » menu entries, in registration order. */
export function useQuickCreateEntries(): readonly QuickCreateEntry[] {
  return registry.useEntries();
}
