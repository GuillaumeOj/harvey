/**
 * Affiliation writes (#56), one scope per affiliation. An affiliation is cached inside its person and its company;
 * an answer replaces both entries, then both entities are read again (order, primary contact).
 */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { Affiliation_Serialize, AffiliationCreate_Deserialize, AffiliationPatch_Deserialize } from "@/bindings";
import { commands, IpcError, unwrap } from "@/lib/ipc";
import { ChangedElsewhere, isStale } from "./errors";
import { type Company, detailKey, type Person, type RecordRef, scopeId } from "./keys";
import { inScope, reload } from "./writes";

export type Affiliation = Affiliation_Serialize;

const PATCHED = ["role_id", "start_date", "end_date", "is_primary_contact"] as const;
type Patched = (typeof PATCHED)[number];

const storedValue = (affiliation: Affiliation, field: Patched) =>
  field === "role_id" ? affiliation.role.id : affiliation[field];

const sides = (affiliation: Affiliation): RecordRef[] => [
  { entity: "person", id: affiliation.person.id },
  { entity: "company", id: affiliation.company.id },
];

/** The newest cached copy of the affiliation, `undefined` when neither side holds it. */
function cached(client: QueryClient, base: Affiliation): Affiliation | undefined {
  let found: Affiliation | undefined;
  for (const ref of sides(base)) {
    const record = client.getQueryData<Person | Company>(detailKey(ref));
    const entry = record?.affiliations.find((a) => a.id === base.id);
    if (entry && (!found || entry.updated_at > found.updated_at)) found = entry;
  }
  return found;
}

/** Reads again every side that is cached (the person when none is), and returns the affiliation as stored. */
async function reloadAffiliation(client: QueryClient, base: Affiliation): Promise<Affiliation> {
  const held = sides(base).filter((ref) => client.getQueryData(detailKey(ref)) !== undefined);
  const read = held.length > 0 ? held : sides(base).slice(0, 1);
  // In each record's scope, so a read never lands over the answer of a write of that record.
  await Promise.all(read.map((ref) => inScope(client, scopeId(ref), () => reload(client, ref))));
  const fresh = cached(client, base);
  if (!fresh) throw new IpcError({ kind: "not_found" });
  return fresh;
}

/** Replaces (or with `null`, removes) the entry in both cached records, then has both entities read again. */
async function replace(client: QueryClient, base: Affiliation, next: Affiliation | null): Promise<void> {
  for (const ref of sides(base)) {
    await client.cancelQueries({ queryKey: detailKey(ref), exact: true });
    client.setQueryData<Person | Company>(detailKey(ref), (record) => {
      if (!record) return record;
      const affiliations = record.affiliations.flatMap((a) => (a.id !== base.id ? [a] : next ? [next] : []));
      return { ...record, affiliations };
    });
  }
  void client.invalidateQueries({ queryKey: ["person"] });
  void client.invalidateQueries({ queryKey: ["company"] });
}

export function createAffiliation(client: QueryClient, input: AffiliationCreate_Deserialize): Promise<Affiliation> {
  return inScope(client, null, async () => {
    const affiliation = await unwrap(commands.affiliationCreate(input));
    void client.invalidateQueries({ queryKey: ["person"] });
    void client.invalidateQueries({ queryKey: ["company"] });
    return affiliation;
  });
}

/**
 * Patches an affiliation as the dialog opened it (`base`). A patched field whose stored value moved meanwhile refuses
 * the whole write (`ChangedElsewhere`); a change of another field is sent over with the fresh version.
 */
export function updateAffiliation(
  client: QueryClient,
  base: Affiliation,
  patch: AffiliationPatch_Deserialize,
): Promise<Affiliation> {
  return inScope(client, `affiliation:${base.id}`, async () => {
    const attempt = async (current: Affiliation) => {
      const changed = PATCHED.filter((field) => {
        const wanted = patch[field];
        if (wanted === undefined || wanted === null) return false;
        const stored = storedValue(current, field);
        // `""` clears a date.
        return stored !== storedValue(base, field) && stored !== (wanted === "" ? null : wanted);
      });
      if (changed.length > 0) throw new ChangedElsewhere(changed);
      const answer = await unwrap(commands.affiliationUpdate(base.id, patch, current.updated_at));
      await replace(client, base, answer);
      return answer;
    };
    try {
      return await attempt(cached(client, base) ?? (await reloadAffiliation(client, base)));
    } catch (error) {
      if (!isStale(error)) throw error;
      return attempt(await reloadAffiliation(client, base));
    }
  });
}

export function deleteAffiliation(client: QueryClient, affiliation: Affiliation): Promise<void> {
  return inScope(client, `affiliation:${affiliation.id}`, async () => {
    await unwrap(commands.affiliationDelete(affiliation.id));
    await replace(client, affiliation, null);
  });
}

export function useAffiliationWrites() {
  const client = useQueryClient();
  return useMemo(
    () => ({
      create: (input: AffiliationCreate_Deserialize) => createAffiliation(client, input),
      update: (base: Affiliation, patch: AffiliationPatch_Deserialize) => updateAffiliation(client, base, patch),
      remove: (affiliation: Affiliation) => deleteAffiliation(client, affiliation),
    }),
    [client],
  );
}
