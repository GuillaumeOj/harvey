/** What differs between the page of a person and that of a company, in the frame they share. */
import type { ContactEntity } from "../keys";

export const ENTITY = {
  person: {
    other: "company",
    page: "/personnes/$id",
    affiliations: "contacts.group.companies",
    title: "nav.personnes",
    list: "/personnes",
    back: "contacts.gone.back_persons",
    modal: "contacts.person",
  },
  company: {
    other: "person",
    page: "/societes/$id",
    affiliations: "contacts.group.persons",
    title: "nav.societes",
    list: "/societes",
    back: "contacts.gone.back_companies",
    modal: "contacts.company",
  },
} as const satisfies Record<ContactEntity, object>;
