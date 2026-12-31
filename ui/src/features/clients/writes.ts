/**
 * The writes of clients and prospects (#59): those of `features/contacts/writes.ts`, one mutation scope per record.
 * A prospect's move and its conversion are in `move.ts`; a follow-up field autosaves with `saveFields`.
 */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { ClientPatch_Deserialize } from "@/bindings";
import { API } from "../contacts/api";
import { isStale } from "../contacts/errors";
import { isGone } from "../contacts/gone";
import type { Client, RecordRef } from "../contacts/keys";
import { inRecordScope, reload, store, useCreateRecord, useRecordWrites } from "../contacts/writes";

export const clientRef = (id: string): RecordRef<"client"> => ({ entity: "client", id });

/**
 * Saves a form (the billing dialog) against the version it was opened on. Sent once, never retried over a change made
 * elsewhere: a stale one reads the record again, so that the form shows the stored values, and rejects. A record
 * deleted by this window is left alone and resolves with `null`.
 */
export function updateClient(
  client: QueryClient,
  id: string,
  patch: ClientPatch_Deserialize,
  expectedUpdatedAt: string,
): Promise<Client | null> {
  const ref = clientRef(id);
  return inRecordScope(client, ref, async () => {
    if (isGone(ref)) return null;
    try {
      const record = await API.client.update(id, patch, expectedUpdatedAt);
      await store(client, ref, record);
      return record;
    } catch (error) {
      if (isStale(error)) await reload(client, ref);
      throw error;
    }
  });
}

export const useCreateClient = () => useCreateRecord("client");

/** Update, archive, restore and delete of one record, for its page. */
export function useClientWrites(id: string) {
  const client = useQueryClient();
  const writes = useRecordWrites("client", id);
  return useMemo(
    () => ({
      ...writes,
      update: (patch: ClientPatch_Deserialize, expectedUpdatedAt: string) =>
        updateClient(client, id, patch, expectedUpdatedAt),
    }),
    [client, id, writes],
  );
}
