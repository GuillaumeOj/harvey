import type { Client_Serialize, Company_Serialize, Matter_Serialize, Person_Serialize } from "@/bindings";

export type ContactEntity = "person" | "company";

/** What the writes, the cache and the autosave of this folder handle: client records (#59) and matters (#73) too. */
export type RecordEntity = ContactEntity | "client" | "matter";

/** A matter is never deleted, only archived. */
export type DeletableEntity = Exclude<RecordEntity, "matter">;

/** One record: a person or a company unless the type says otherwise. */
export type RecordRef<E extends RecordEntity = ContactEntity> = { entity: E; id: string };

export type Person = Person_Serialize;
export type Company = Company_Serialize;
export type Client = Client_Serialize;
export type Matter = Matter_Serialize;
export type Records = { person: Person; company: Company; client: Client; matter: Matter };

export const personName = ({ first_name, last_name }: { first_name: string | null; last_name: string }): string =>
  [first_name, last_name].filter(Boolean).join(" ");

/** `entity_changed` invalidates the `[entity]` prefix (lib/query/entityEvents.ts). */
export const detailKey = (ref: RecordRef<RecordEntity>) => [ref.entity, ref.id] as const;
export const listKey = (entity: RecordEntity, filter: object) => [entity, "list", filter] as const;

/** The mutation scope of a record, also the key of its autosave states. */
export const scopeId = (ref: RecordRef<RecordEntity>): string => `${ref.entity}:${ref.id}`;
