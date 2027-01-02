/** The commands of persons, companies and clients under one shape. */
import type {
  ClientCreate_Deserialize,
  ClientPatch_Deserialize,
  CompanyCreate_Deserialize,
  CompanyPatch_Deserialize,
  PersonCreate_Deserialize,
  PersonPatch_Deserialize,
} from "@/bindings";
import { unwrapRecord } from "@/lib/databaseReplaced";
import { commands } from "@/lib/ipc";
import type { RecordEntity, Records } from "./keys";

export type Patches = {
  person: PersonPatch_Deserialize;
  company: CompanyPatch_Deserialize;
  client: ClientPatch_Deserialize;
};

export type Creates = {
  person: PersonCreate_Deserialize;
  company: CompanyCreate_Deserialize;
  client: ClientCreate_Deserialize;
};

type Api<E extends RecordEntity> = {
  create: (input: Creates[E]) => Promise<Records[E]>;
  get: (id: string) => Promise<Records[E]>;
  update: (id: string, patch: Patches[E], expectedUpdatedAt: string) => Promise<Records[E]>;
  archive: (id: string) => Promise<Records[E]>;
  restore: (id: string) => Promise<Records[E]>;
  remove: (id: string) => Promise<null>;
};

export const API: { [E in RecordEntity]: Api<E> } = {
  person: {
    create: (input) => unwrapRecord(commands.personCreate(input)),
    get: (id) => unwrapRecord(commands.personGet(id)),
    update: (id, patch, expected) => unwrapRecord(commands.personUpdate(id, patch, expected)),
    archive: (id) => unwrapRecord(commands.personArchive(id)),
    restore: (id) => unwrapRecord(commands.personRestore(id)),
    remove: (id) => unwrapRecord(commands.personDelete(id)),
  },
  company: {
    create: (input) => unwrapRecord(commands.companyCreate(input)),
    get: (id) => unwrapRecord(commands.companyGet(id)),
    update: (id, patch, expected) => unwrapRecord(commands.companyUpdate(id, patch, expected)),
    archive: (id) => unwrapRecord(commands.companyArchive(id)),
    restore: (id) => unwrapRecord(commands.companyRestore(id)),
    remove: (id) => unwrapRecord(commands.companyDelete(id)),
  },
  client: {
    create: (input) => unwrapRecord(commands.clientCreate(input)),
    get: (id) => unwrapRecord(commands.clientGet(id)),
    update: (id, patch, expected) => unwrapRecord(commands.clientUpdate(id, patch, expected)),
    archive: async (id) => (await unwrapRecord(commands.clientArchive(id, false))).client,
    restore: (id) => unwrapRecord(commands.clientRestore(id, [])),
    remove: (id) => unwrapRecord(commands.clientDelete(id)),
  },
};
