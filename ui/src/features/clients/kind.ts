import { ENTITY_ICONS } from "@/components/editor/mentions/entity-icons";

/** How the two kinds of contact show. */
export const KIND = {
  person: { icon: ENTITY_ICONS.person, label: "contacts.affiliation.field.person" },
  company: { icon: ENTITY_ICONS.company, label: "contacts.affiliation.field.company" },
} as const;
