/** « Nouveau dossier », in the « + » menu and opened from a page. */
import { createElement } from "react";
import { MatterIcon } from "@/components/icons/matter";
import { openQuickCreate, registerQuickCreateModal } from "@/components/ui-kit/quick-create/host";
import type { ClientChoice } from "./matterForm";
import { NewMatterModal } from "./NewMatterModal";

const ID = "matters.matter";

export function registerMatterModal(): () => void {
  return registerQuickCreateModal({
    id: ID,
    labelKey: "empty.dossiers.action",
    icon: MatterIcon,
    // Only `openNewMatter` gives arguments.
    render: (onClose, client) => createElement(NewMatterModal, { onClose, client: client as ClientChoice | undefined }),
  });
}

/** Opens « Nouveau dossier » with the client already chosen. */
export function openNewMatter(client: ClientChoice, opener?: HTMLElement): void {
  openQuickCreate(ID, opener, client);
}
