/** What differs between the page of a person and that of a company, and between the pages of all records. */
import type { NavId } from "@/app/nav";
import type { ClientStage } from "@/bindings";
import type { MessageKey } from "@/i18n";
import type { ContactEntity, DeletableEntity } from "../keys";

export const ENTITY = {
  person: { other: "company", page: "/personnes/$id", affiliations: "contacts.group.companies" },
  company: { other: "person", page: "/societes/$id", affiliations: "contacts.group.persons" },
} as const satisfies Record<ContactEntity, object>;

/** What the words, the list and the section of a record depend on: a client record changes with its stage. */
export type RecordKind = ContactEntity | ClientStage;

const contact = (kind: ContactEntity) =>
  ({
    actions: `contacts.${kind}.actions`,
    archived: `contacts.${kind}.archived`,
    banner: `contacts.${kind}.banner`,
    deleteTitle: `contacts.${kind}.delete_title`,
    deleted: `contacts.${kind}.deleted`,
    modal: `contacts.${kind}`,
    restored: `contacts.${kind}.restored`,
    feminine: true,
  }) as const;

const client = (kind: ClientStage) =>
  ({
    entity: "client",
    actions: `clients.actions.${kind}`,
    archived: `clients.archived.${kind}`,
    // The stage of a deleted record is unknown.
    back: "clients.gone.back",
    banner: `clients.banner.${kind}`,
    deleteTitle: `clients.delete_title.${kind}`,
    deleted: `clients.deleted.${kind}`,
    modal: `clients.${kind}`,
    restored: `clients.restored.${kind}`,
    feminine: false,
  }) as const;

export const RECORD = {
  person: {
    ...contact("person"),
    entity: "person",
    section: "personnes",
    list: "/personnes",
    back: "contacts.gone.back_persons",
  },
  company: {
    ...contact("company"),
    entity: "company",
    section: "societes",
    list: "/societes",
    back: "contacts.gone.back_companies",
  },
  client: { ...client("client"), section: "clients", list: "/clients" },
  prospect: { ...client("prospect"), section: "prospects", list: "/prospects" },
} as const satisfies Record<
  RecordKind,
  {
    entity: DeletableEntity;
    /** In the sidebar, the breadcrumb and the window title. */
    section: NavId;
    list: string;
    /** The quick-create modal of `⌘N`. */
    modal: string;
    /** The archived pill. */
    feminine: boolean;
  } & Record<"actions" | "archived" | "back" | "banner" | "deleteTitle" | "deleted" | "restored", MessageKey>
>;
