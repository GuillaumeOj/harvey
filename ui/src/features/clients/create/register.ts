/** The two quick-create modals of clients and prospects, in the « + » menu and opened from a page. */
import { UserPlus, Users } from "lucide-react";
import { createElement } from "react";
import type { ClientStage } from "@/bindings";
import { openQuickCreate, registerQuickCreateModal } from "@/components/ui-kit/quick-create/host";
import type { ContactChoice } from "../../contacts/ContactPicker";
import { NewClientModal } from "./NewClientModal";

const MODALS = [
  { stage: "client", labelKey: "empty.clients.action", icon: Users },
  { stage: "prospect", labelKey: "empty.prospects.action", icon: UserPlus },
] as const;

export function registerClientModals(): () => void {
  const removals = MODALS.map(({ stage, labelKey, icon }) =>
    registerQuickCreateModal({
      id: `clients.${stage}`,
      labelKey,
      icon,
      // Only `openNewClient` gives arguments.
      render: (onClose, contact) =>
        createElement(NewClientModal, { stage, onClose, contact: contact as ContactChoice | undefined }),
    }),
  );
  return () => {
    for (const remove of removals) remove();
  };
}

/** Opens « Nouveau client » or « Nouveau prospect » with the contact already chosen. */
export function openNewClient(stage: ClientStage, contact: ContactChoice, opener?: HTMLElement): void {
  openQuickCreate(`clients.${stage}`, opener, contact);
}
