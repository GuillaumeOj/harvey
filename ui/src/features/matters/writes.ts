/** The writes of matters (#73): those of `features/contacts/writes.ts`, one mutation scope per record. */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { MatterCreate_Deserialize, MatterDuplicate_Deserialize, MatterPatch_Deserialize } from "@/bindings";
import { unwrapRecord } from "@/lib/databaseReplaced";
import { commands, unwrap } from "@/lib/ipc";
import { isNotFound } from "../contacts/errors";
import { detailKey, type RecordRef } from "../contacts/keys";
import {
  inRecordScope,
  inScope,
  recordMissing,
  referenceMissing,
  store,
  updateRecord,
  useCreateRecord,
  useRecordWrites,
} from "../contacts/writes";

export const matterRef = (id: string): RecordRef<"matter"> => ({ entity: "matter", id });

export const useCreateMatter = () => useCreateRecord("matter");

/** A new matter made from `sourceId` (#75); its page finds it in the cache. */
export function useDuplicateMatter(sourceId: string) {
  const client = useQueryClient();
  return useCallback(
    (input: MatterDuplicate_Deserialize) =>
      inScope(client, null, async () => {
        const record = await unwrap(commands.matterDuplicate(sourceId, input));
        client.setQueryData(detailKey(matterRef(record.id)), record);
        return record;
      }),
    [client, sourceId],
  );
}

/** Pins or unpins, after the writes of the matter already asked for. */
export const setMatterPinned = (client: QueryClient, id: string, pinned: boolean): Promise<void> =>
  inRecordScope(client, matterRef(id), async () => {
    const record = await unwrapRecord(pinned ? commands.matterPin(id) : commands.matterUnpin(id));
    await store(client, matterRef(id), record);
  });

/** Update (of a dialog, sent once), archive and restore of one matter, for its page. */
export function useMatterWrites(id: string) {
  const client = useQueryClient();
  const writes = useRecordWrites("matter", id);
  return useMemo(
    () => ({
      ...writes,
      update: (patch: MatterPatch_Deserialize, expectedUpdatedAt: string) =>
        updateRecord(client, matterRef(id), patch, expectedUpdatedAt),
    }),
    [client, id, writes],
  );
}

/** Whether the value `id` was deleted from its list meanwhile. */
export async function isValueGone(list: "practice_area" | "matter_status", id: string): Promise<boolean> {
  const values = await unwrap(commands.mainRefList(list));
  return !values.some((value) => value.id === id);
}

/**
 * What to say of a creation refused with `error`. `not_found` does not say what is gone: the client, else the practice
 * area or the status that was sent. Else it stays as it is: no active numbering scheme answers it too.
 */
export async function explainCreateMissing(
  client: QueryClient,
  input: MatterCreate_Deserialize,
  error: unknown,
): Promise<unknown> {
  if (!isNotFound(error)) return error;
  const clientGone = await recordMissing({ entity: "client", id: input.client_id }, "client_id");
  if (clientGone !== null) return clientGone;
  const sent = [
    ["practice_area", "practice_area_id"],
    ["matter_status", "status_id"],
  ] as const;
  for (const [list, field] of sent) {
    const id = input[field];
    if (!id) continue;
    try {
      if (await isValueGone(list, id)) return referenceMissing(client, field);
    } catch (unread) {
      return unread;
    }
  }
  return error;
}
