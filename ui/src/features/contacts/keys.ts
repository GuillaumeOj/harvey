import type { Company_Serialize, Person_Serialize } from "@/bindings";

export type ContactEntity = "person" | "company";

/** One person or one company. */
export type RecordRef<E extends ContactEntity = ContactEntity> = { entity: E; id: string };

export type Person = Person_Serialize;
export type Company = Company_Serialize;
export type Records = { person: Person; company: Company };

export const personName = ({ first_name, last_name }: { first_name: string | null; last_name: string }): string =>
  [first_name, last_name].filter(Boolean).join(" ");

/** `entity_changed` invalidates the `[entity]` prefix (lib/query/entityEvents.ts). */
export const detailKey = (ref: RecordRef) => [ref.entity, ref.id] as const;
export const listKey = (entity: ContactEntity, filter: object) => [entity, "list", filter] as const;

/** The mutation scope of a record, also the key of its autosave states. */
export const scopeId = (ref: RecordRef): string => `${ref.entity}:${ref.id}`;
