/** « Dupliquer le dossier » in the « … » menu of a matter: open, closed and archived ones alike. */
import { createElement } from "react";
import { openQuickCreate, registerQuickCreateModal } from "@/components/ui-kit/quick-create/host";
import type { Matter } from "../../contacts/keys";
import { registerMatterAction } from "../detail/registry";
import { DuplicateMatterModal } from "./DuplicateMatterModal";

const ID = "matters.duplicate";

export function registerDuplicateMatter(): () => void {
  const removeModal = registerQuickCreateModal({
    id: ID,
    labelKey: "matters.action.duplicate",
    menu: false,
    render: (onClose, matter) => createElement(DuplicateMatterModal, { onClose, matter: matter as Matter }),
  });
  const removeAction = registerMatterAction({
    id: ID,
    label: "matters.action.duplicate",
    order: 10,
    onSelect: (matter, opener) => openQuickCreate(ID, opener, matter),
  });
  return () => {
    removeAction();
    removeModal();
  };
}
