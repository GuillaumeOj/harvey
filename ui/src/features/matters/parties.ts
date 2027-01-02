/**
 * The writes of the parties of a matter (#71, #73). One mutation scope per matter: two of them never cross in its
 * cached list. Each answer goes in that list; the write's `entity_changed` reads it again.
 */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { MatterPartyCreate_Deserialize, MatterPartyPatch_Deserialize } from "@/bindings";
import { unwrapRecord } from "@/lib/databaseReplaced";
import { commands, IpcError } from "@/lib/ipc";
import { API } from "../contacts/api";
import { isNotFound, isStale } from "../contacts/errors";
import type { ContactEntity } from "../contacts/keys";
import { inScope, referenceMissing } from "../contacts/writes";
import { type MatterParty, partiesKey } from "./queries";

const inPartiesScope = <T>(client: QueryClient, matterId: string, write: () => Promise<T>) =>
  inScope(client, `matter_party:${matterId}`, write);

async function change(
  client: QueryClient,
  matterId: string,
  next: (parties: MatterParty[]) => MatterParty[],
): Promise<void> {
  const queryKey = partiesKey(matterId);
  await client.cancelQueries({ queryKey, exact: true });
  if (client.getQueryData(queryKey) === undefined) {
    // Nothing to change. The first read, which may have been from before the write, starts again.
    void client.invalidateQueries({ queryKey, exact: true });
    return;
  }
  client.setQueryData<MatterParty[]>(queryKey, (parties) => parties && next(parties));
}

/** The stored parties, read again into the cache. */
async function reloadParties(client: QueryClient, matterId: string): Promise<MatterParty[]> {
  const queryKey = partiesKey(matterId);
  await client.cancelQueries({ queryKey, exact: true });
  const parties = await unwrapRecord(commands.matterPartyList(matterId));
  client.setQueryData(queryKey, parties);
  return parties;
}

export function addParty(
  client: QueryClient,
  matterId: string,
  input: MatterPartyCreate_Deserialize,
): Promise<MatterParty> {
  return inPartiesScope(client, matterId, async () => {
    const party = await unwrapRecord(commands.matterPartyAdd(matterId, input));
    await change(client, matterId, (parties) => [...parties.filter(({ id }) => id !== party.id), party]);
    return party;
  });
}

/**
 * Saves the dialog against the version it was opened on (`base`). Sent once, never retried over a change made
 * elsewhere: a stale one reads the list again, so that the dialog shows the stored values, and rejects.
 */
export function updateParty(
  client: QueryClient,
  base: MatterParty,
  patch: MatterPartyPatch_Deserialize,
): Promise<MatterParty> {
  return inPartiesScope(client, base.matter_id, async () => {
    try {
      const party = await unwrapRecord(commands.matterPartyUpdate(base.id, patch, base.updated_at));
      await change(client, base.matter_id, (parties) => parties.map((p) => (p.id === party.id ? party : p)));
      return party;
    } catch (error) {
      if (isStale(error)) await reloadParties(client, base.matter_id);
      throw error;
    }
  });
}

export function removeParty(client: QueryClient, party: MatterParty): Promise<void> {
  return inPartiesScope(client, party.matter_id, async () => {
    try {
      await unwrapRecord(commands.matterPartyRemove(party.id));
    } catch (error) {
      // Removed elsewhere: the wish is met.
      if (!isNotFound(error)) throw error;
    }
    await change(client, party.matter_id, (parties) => parties.filter(({ id }) => id !== party.id));
  });
}

/** What a refused write of a party was about. */
export type SentParty = Pick<MatterPartyPatch_Deserialize, "person_id" | "company_id" | "role_id"> & {
  matterId: string;
  /** The party edited, none for a new one. */
  partyId?: string;
};

/**
 * What to say of a write refused with `error`. `not_found` does not say what is gone: the matter, the party, the
 * person or company sent, else the role.
 */
export async function explainPartyMissing(client: QueryClient, sent: SentParty, error: unknown): Promise<unknown> {
  if (!isNotFound(error)) return error;
  try {
    const parties = await inPartiesScope(client, sent.matterId, () => reloadParties(client, sent.matterId));
    if (sent.partyId !== undefined && !parties.some(({ id }) => id === sent.partyId)) {
      return new IpcError({ kind: "conflict", key: "party.deleted_elsewhere" });
    }
  } catch (unread) {
    return unread;
  }
  for (const entity of ["person", "company"] satisfies ContactEntity[]) {
    const field = `${entity}_id` as const;
    const id = sent[field];
    if (!id) continue;
    try {
      await API[entity].get(id);
    } catch (unread) {
      if (!isNotFound(unread)) return unread;
      return new IpcError({ kind: "validation", field, key: "affiliation.party_gone" });
    }
  }
  return sent.role_id ? referenceMissing(client, "role_id") : error;
}

export function usePartyWrites(matterId: string) {
  const client = useQueryClient();
  return useMemo(
    () => ({
      add: (input: MatterPartyCreate_Deserialize) => addParty(client, matterId, input),
      update: (base: MatterParty, patch: MatterPartyPatch_Deserialize) => updateParty(client, base, patch),
      remove: (party: MatterParty) => removeParty(client, party),
    }),
    [client, matterId],
  );
}
