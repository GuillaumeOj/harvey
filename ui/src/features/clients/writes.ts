/**
 * The writes of clients and prospects (#59): those of `features/contacts/writes.ts`, one mutation scope per record.
 * A prospect's move and its conversion are in `move.ts`; a follow-up field autosaves with `saveFields`.
 */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { ClientArchived_Serialize as ClientArchived, ClientPatch_Deserialize } from "@/bindings";
import { unwrapRecord } from "@/lib/databaseReplaced";
import { commands } from "@/lib/ipc";
import { fieldsIdle } from "../contacts/autosave/fieldAutosave";
import { type Client, detailKey, type Matter, type RecordRef, scopeId } from "../contacts/keys";
import { inRecordScope, store, updateRecord, useCreateRecord, useDeleteRecord } from "../contacts/writes";

export const clientRef = (id: string): RecordRef<"client"> => ({ entity: "client", id });

/** `updateRecord` for a client. */
export const updateClient = (
  client: QueryClient,
  id: string,
  patch: ClientPatch_Deserialize,
  expectedUpdatedAt: string,
): Promise<Client | null> => updateRecord(client, clientRef(id), patch, expectedUpdatedAt);

/**
 * The matters that a client's command archived or restored: its answer holds the client only. Those in the cache follow
 * at once and are read again for their version; the lists wait for the `entity_changed`, as after any write.
 */
async function mattersMoved(client: QueryClient, ids: readonly string[], archivedAt: string | null): Promise<void> {
  if (ids.length === 0) return;
  const keys = ids.map((id) => detailKey({ entity: "matter", id }));
  await Promise.all(keys.map((queryKey) => client.cancelQueries({ queryKey, exact: true })));
  for (const queryKey of keys) {
    client.setQueryData<Matter>(queryKey, (matter) => matter && { ...matter, archived_at: archivedAt });
  }
  // Not awaited: the write is done, and a read that fails says so where it shows.
  for (const queryKey of keys) void client.invalidateQueries({ queryKey, exact: true });
}

/** Archives a client and, when asked, its open matters. The answer names those: « Annuler » restores them. */
export function archiveClient(client: QueryClient, id: string, archiveOpenMatters: boolean): Promise<ClientArchived> {
  const ref = clientRef(id);
  return inRecordScope(client, ref, async () => {
    const answer = await unwrapRecord(commands.clientArchive(id, archiveOpenMatters));
    await store(client, ref, answer.client);
    await mattersMoved(client, answer.matter_ids, answer.client.archived_at);
    return answer;
  });
}

/** Restores a client with the matters archived with it, all or nothing; without `matterIds`, the client alone. */
export function restoreClient(client: QueryClient, id: string, matterIds: string[]): Promise<Client> {
  const ref = clientRef(id);
  return inRecordScope(client, ref, async () => {
    const record = await unwrapRecord(commands.clientRestore(id, matterIds));
    await store(client, ref, record);
    await mattersMoved(client, matterIds, null);
    return record;
  });
}

/** The cached record once the writes already asked for have ended, for an action that must follow them. */
export async function settledClient(client: QueryClient, record: Client): Promise<Client> {
  const ref = clientRef(record.id);
  // A field changed again during its save is only sent after it.
  await fieldsIdle(scopeId(ref));
  await inRecordScope(client, ref, async () => {});
  return client.getQueryData<Client>(detailKey(ref)) ?? record;
}

export const useCreateClient = () => useCreateRecord("client");

/** Update, archive, restore and delete of one record, for its page. */
export function useClientWrites(id: string) {
  const client = useQueryClient();
  const remove = useDeleteRecord("client", id);
  return useMemo(
    () => ({
      archive: (archiveOpenMatters = false) => archiveClient(client, id, archiveOpenMatters),
      restore: (matterIds: string[] = []) => restoreClient(client, id, matterIds),
      remove,
      update: (patch: ClientPatch_Deserialize, expectedUpdatedAt: string) =>
        updateClient(client, id, patch, expectedUpdatedAt),
    }),
    [client, id, remove],
  );
}
