/** The commands of the two entities under one shape. */
import type {
  CompanyCreate_Deserialize,
  CompanyPatch_Deserialize,
  PersonCreate_Deserialize,
  PersonPatch_Deserialize,
} from "@/bindings";
import { fromSameDatabase } from "@/lib/databaseReplaced";
import { commands, unwrap } from "@/lib/ipc";
import type { ContactEntity, Records } from "./keys";

export type Patches = { person: PersonPatch_Deserialize; company: CompanyPatch_Deserialize };

export type Creates = { person: PersonCreate_Deserialize; company: CompanyCreate_Deserialize };

type Api<E extends ContactEntity> = {
  create: (input: Creates[E]) => Promise<Records[E]>;
  get: (id: string) => Promise<Records[E]>;
  update: (id: string, patch: Patches[E], expectedUpdatedAt: string) => Promise<Records[E]>;
  archive: (id: string) => Promise<Records[E]>;
  restore: (id: string) => Promise<Records[E]>;
  remove: (id: string) => Promise<null>;
};

/** `unwrap` for the commands on records: an answer from before a restore never comes (`fromSameDatabase`). */
export const call: typeof unwrap = (result) => fromSameDatabase(unwrap(result));

export const API: { [E in ContactEntity]: Api<E> } = {
  person: {
    create: (input) => call(commands.personCreate(input)),
    get: (id) => call(commands.personGet(id)),
    update: (id, patch, expected) => call(commands.personUpdate(id, patch, expected)),
    archive: (id) => call(commands.personArchive(id)),
    restore: (id) => call(commands.personRestore(id)),
    remove: (id) => call(commands.personDelete(id)),
  },
  company: {
    create: (input) => call(commands.companyCreate(input)),
    get: (id) => call(commands.companyGet(id)),
    update: (id, patch, expected) => call(commands.companyUpdate(id, patch, expected)),
    archive: (id) => call(commands.companyArchive(id)),
    restore: (id) => call(commands.companyRestore(id)),
    remove: (id) => call(commands.companyDelete(id)),
  },
};
