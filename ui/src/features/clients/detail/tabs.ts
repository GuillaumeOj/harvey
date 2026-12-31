/** The seven tabs of a client's page (clients-ux.md §7.2). They are fixed; a feature fills its own. */
import type { ComponentType } from "react";
import type { MessageKey } from "@/i18n";
import type { Client } from "../../contacts/keys";
import { Links } from "./Links";
import { Overview } from "./Overview";

/** In order. The id is the end of the address, but for the first one: `/clients/$id` alone. */
export const CLIENT_TABS = [
  { id: "apercu", label: "clients.tab.overview" },
  { id: "dossiers", label: "nav.dossiers" },
  { id: "notes", label: "contacts.group.notes" },
  { id: "agenda", label: "nav.agenda" },
  { id: "fichiers", label: "clients.tab.files" },
  { id: "facturation", label: "nav.facturation" },
  { id: "liens", label: "clients.tab.links" },
] as const satisfies readonly { id: string; label: MessageKey }[];

export type ClientTabId = (typeof CLIENT_TABS)[number]["id"];

type ClientTab = ComponentType<{ record: Client }>;

const components = new Map<ClientTabId, ClientTab>([
  ["apercu", Overview],
  ["liens", Links],
]);

/**
 * Replaces the « Bientôt disponible » of a tab; called when the feature is imported. The component shows at least one
 * control: only a tab without any can take the focus itself. Returns the removal.
 */
export function registerClientTab({ id, component }: { id: ClientTabId; component: ClientTab }): () => void {
  const previous = components.get(id);
  components.set(id, component);
  return () => {
    if (previous) components.set(id, previous);
    else components.delete(id);
  };
}

export const clientTab = (id: ClientTabId): ClientTab | undefined => components.get(id);
