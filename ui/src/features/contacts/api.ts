/** The commands of persons, companies, clients and matters under one shape. */
import type {
  ClientCreate_Deserialize,
  ClientPatch_Deserialize,
  CompanyCreate_Deserialize,
  CompanyPatch_Deserialize,
  MatterCreate_Deserialize,
  MatterPatch_Deserialize,
  PersonCreate_Deserialize,
  PersonPatch_Deserialize,
} from "@/bindings";
import { unwrapRecord } from "@/lib/databaseReplaced";
import { commands } from "@/lib/ipc";
import type { DeletableEntity, RecordEntity, Records } from "./keys";

export type Patches = {
  person: PersonPatch_Deserialize;
  company: CompanyPatch_Deserialize;
  client: ClientPatch_Deserialize;
  matter: MatterPatch_Deserialize;
};

export type Creates = {
  person: PersonCreate_Deserialize;
  company: CompanyCreate_Deserialize;
  client: ClientCreate_Deserialize;
  matter: MatterCreate_Deserialize;
};

type Api<E extends RecordEntity> = {
  create: (input: Creates[E]) => Promise<Records[E]>;
  get: (id: string) => Promise<Records[E]>;
  update: (id: string, patch: Patches[E], expectedUpdatedAt: string) => Promise<Records[E]>;
  archive: (id: string) => Promise<Records[E]>;
  restore: (id: string) => Promise<Records[E]>;
};

export const API: { [E in RecordEntity]: Api<E> } = {
  person: {
    create: (input) => unwrapRecord(commands.personCreate(input)),
    get: (id) => unwrapRecord(commands.personGet(id)),
    update: (id, patch, expected) => unwrapRecord(commands.personUpdate(id, patch, expected)),
    archive: (id) => unwrapRecord(commands.personArchive(id)),
    restore: (id) => unwrapRecord(commands.personRestore(id)),
  },
  company: {
    create: (input) => unwrapRecord(commands.companyCreate(input)),
    get: (id) => unwrapRecord(commands.companyGet(id)),
    update: (id, patch, expected) => unwrapRecord(commands.companyUpdate(id, patch, expected)),
    archive: (id) => unwrapRecord(commands.companyArchive(id)),
    restore: (id) => unwrapRecord(commands.companyRestore(id)),
  },
  client: {
    create: (input) => unwrapRecord(commands.clientCreate(input)),
    get: (id) => unwrapRecord(commands.clientGet(id)),
    update: (id, patch, expected) => unwrapRecord(commands.clientUpdate(id, patch, expected)),
    // The record alone: `archiveClient` and `restoreClient` (clients/writes.ts) take its matters along.
    archive: async (id) => (await unwrapRecord(commands.clientArchive(id, false))).client,
    restore: (id) => unwrapRecord(commands.clientRestore(id, [])),
  },
  matter: {
    create: (input) => unwrapRecord(commands.matterCreate(input)),
    get: (id) => unwrapRecord(commands.matterGet(id, { record_recent: false })),
    update: (id, patch, expected) => unwrapRecord(commands.matterUpdate(id, patch, expected)),
    archive: (id) => unwrapRecord(commands.matterArchive(id)),
    restore: (id) => unwrapRecord(commands.matterRestore(id)),
  },
};

/** The hard deletes. */
export const REMOVE: Record<DeletableEntity, (id: string) => Promise<null>> = {
  person: (id) => unwrapRecord(commands.personDelete(id)),
  company: (id) => unwrapRecord(commands.companyDelete(id)),
  client: (id) => unwrapRecord(commands.clientDelete(id)),
};
