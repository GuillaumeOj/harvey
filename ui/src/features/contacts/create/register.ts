/** The two quick-create modals of the « + » menu (decision 13). */
import { Building2, User } from "lucide-react";
import { createElement } from "react";
import { registerQuickCreateModal } from "@/components/ui-kit/quick-create/host";
import { NewCompanyModal } from "./NewCompanyModal";
import { NewPersonModal } from "./NewPersonModal";

export function registerContactModals(): () => void {
  const removePerson = registerQuickCreateModal({
    id: "contacts.person",
    labelKey: "empty.personnes.action",
    icon: User,
    render: (onClose) => createElement(NewPersonModal, { onClose }),
  });
  const removeCompany = registerQuickCreateModal({
    id: "contacts.company",
    labelKey: "empty.societes.action",
    icon: Building2,
    render: (onClose) => createElement(NewCompanyModal, { onClose }),
  });
  return () => {
    removePerson();
    removeCompany();
  };
}
