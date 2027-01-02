/**
 * What later features add to the page of a matter (#73 decisions 17 and 18), without editing it: tabs, two header
 * slots and entries of the « … » menu. Call these when the feature is imported. Each returns its removal. Registering
 * an id again replaces the entry, and the removal of the replaced one then does nothing.
 */
import type { ComponentType } from "react";
import { createRegistry } from "@/app/registry";
import type { MessageKey } from "@/i18n";
import type { Matter } from "../../contacts/keys";

export interface MatterProps {
  matter: Matter;
}

export interface MatterTab {
  /** The end of the address. The first tab by `order` is `/dossiers/$id` alone. */
  id: string;
  label: MessageKey;
  /** Reserved: 10 Résumé, 20 Parties, 30 Notes, 40 Agenda, 50 Fichiers, 60 Temps, 70 Facturation. */
  order: number;
  /** May be `lazy`. It shows at least one control: only a tab without any would have to take the focus itself. */
  component: ComponentType<MatterProps>;
  /**
   * `⌘N` while the tab shows; without it, « Nouveau dossier ». Declared here because a `usePageNew` of the tab would
   * lose to the page's when both mount together.
   */
  onNew?: (matter: Matter) => void;
}

export type MatterHeaderSlot = "timer" | "pin";

/**
 * An entry of the « … » menu. « Modifier la référence… » stays first and « Archiver » or « Restaurer » last: `order`
 * only sorts the registered entries between them.
 */
export interface MatterAction {
  id: string;
  label: MessageKey;
  order: number;
  /** `opener` is the « … » button: where a dialog gives the focus back. */
  onSelect: (matter: Matter, opener: HTMLElement) => void;
}

function createOrdered<T extends { id: string; order: number }>() {
  const registry = createRegistry<T>();
  const removals = new Map<string, () => void>();
  return {
    register(entry: T): () => void {
      removals.get(entry.id)?.();
      const remove = registry.add(entry);
      removals.set(entry.id, remove);
      // Removing an entry that is no longer there removes nothing.
      return remove;
    },
    useSorted(): T[] {
      return registry.useEntries().toSorted((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    },
  };
}

const tabs = createOrdered<MatterTab>();
const actions = createOrdered<MatterAction>();
const slots = createRegistry<{ slot: MatterHeaderSlot; Component: ComponentType<MatterProps> }>();

export const registerMatterTab = tabs.register;
export const useMatterTabs = tabs.useSorted;
export const registerMatterAction = actions.register;
export const useMatterActions = actions.useSorted;

/** One component per slot, the last registration wins; an empty slot takes no room. */
export function registerMatterHeaderSlot(slot: MatterHeaderSlot, Component: ComponentType<MatterProps>): () => void {
  return slots.add({ slot, Component });
}

export function MatterHeaderSlotView({ slot, matter }: { slot: MatterHeaderSlot } & MatterProps) {
  const Component = slots.useEntries().findLast((entry) => entry.slot === slot)?.Component;
  return Component ? <Component matter={matter} /> : null;
}
