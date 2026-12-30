/** The commands of the two entities under one shape. */
import type { CompanyPatch_Deserialize, PersonPatch_Deserialize } from "@/bindings";
import { commands, unwrap } from "@/lib/ipc";
import type { ContactEntity, Records } from "./keys";

export type Patches = { person: PersonPatch_Deserialize; company: CompanyPatch_Deserialize };

type Api<E extends ContactEntity> = {
  get: (id: string) => Promise<Records[E]>;
  update: (id: string, patch: Patches[E], expectedUpdatedAt: string) => Promise<Records[E]>;
  archive: (id: string) => Promise<Records[E]>;
  restore: (id: string) => Promise<Records[E]>;
  remove: (id: string) => Promise<null>;
};

export const API: { [E in ContactEntity]: Api<E> } = {
  person: {
    get: (id) => unwrap(commands.personGet(id)),
    update: (id, patch, expected) => unwrap(commands.personUpdate(id, patch, expected)),
    archive: (id) => unwrap(commands.personArchive(id)),
    restore: (id) => unwrap(commands.personRestore(id)),
    remove: (id) => unwrap(commands.personDelete(id)),
  },
  company: {
    get: (id) => unwrap(commands.companyGet(id)),
    update: (id, patch, expected) => unwrap(commands.companyUpdate(id, patch, expected)),
    archive: (id) => unwrap(commands.companyArchive(id)),
    restore: (id) => unwrap(commands.companyRestore(id)),
    remove: (id) => unwrap(commands.companyDelete(id)),
  },
};
