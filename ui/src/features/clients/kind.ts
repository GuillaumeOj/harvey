import { Building2, User } from "lucide-react";

/** How the two kinds of contact show. */
export const KIND = {
  person: { icon: User, label: "contacts.affiliation.field.person" },
  company: { icon: Building2, label: "contacts.affiliation.field.company" },
} as const;
