/** The writes of matters (#73): those of `features/contacts/writes.ts`, one mutation scope per record. */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { MatterCreate_Deserialize, MatterPatch_Deserialize } from "@/bindings";
import { commands, unwrap } from "@/lib/ipc";
import { isNotFound } from "../contacts/errors";
import type { RecordRef } from "../contacts/keys";
import { recordMissing, referenceMissing, updateRecord, useCreateRecord, useRecordWrites } from "../contacts/writes";

export const matterRef = (id: string): RecordRef<"matter"> => ({ entity: "matter", id });

export const useCreateMatter = () => useCreateRecord("matter");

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

/**
 * What to say of a creation refused with `error`. `not_found` does not say what is gone: the client, else the practice
 * area or the status that was sent.
 */
export async function explainCreateMissing(
  client: QueryClient,
  input: MatterCreate_Deserialize,
  error: unknown,
): Promise<unknown> {
  if (!isNotFound(error)) return error;
  const clientGone = await recordMissing({ entity: "client", id: input.client_id }, "client_id");
  if (clientGone !== null) return clientGone;
  const area = input.practice_area_id;
  if (area) {
    try {
      const areas = await unwrap(commands.mainRefList("practice_area"));
      if (!areas.some(({ id }) => id === area)) return referenceMissing(client, "practice_area_id");
    } catch (unread) {
      return unread;
    }
  }
  return input.status_id ? referenceMissing(client, "status_id") : error;
}
