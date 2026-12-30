/**
 * Every write of a person or a company from this window (spec #58 decision 4). Plain functions over the `QueryClient`,
 * so a save can still run once its page is gone. One mutation scope per record: each write reads the cached record when
 * it starts, and its answer replaces the cache.
 */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { CompanyCreate_Deserialize, PersonCreate_Deserialize } from "@/bindings";
import { commands, unwrap } from "@/lib/ipc";
import { API, type Patches } from "./api";
import { isStale } from "./errors";
import { forget, isGone, markGone, unmarkGone } from "./gone";
import { type ContactEntity, detailKey, type RecordRef, type Records, scopeId } from "./keys";

/** Runs `write` as a mutation of `scope`: the writes of one scope run one after the other. */
export function inScope<T>(client: QueryClient, scope: string | null, write: () => Promise<T>): Promise<T> {
  return client
    .getMutationCache()
    .build<T, unknown, void, unknown>(client, {
      mutationFn: write,
      gcTime: 0,
      ...(scope !== null && { scope: { id: scope } }),
    })
    .execute();
}

/** Puts an answer in the cache, after cancelling a refetch that may have read the row before the write. */
export async function store<E extends ContactEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
  record: Records[E],
): Promise<void> {
  await client.cancelQueries({ queryKey: detailKey(ref), exact: true });
  client.setQueryData(detailKey(ref), record);
}

/** The stored record, read again into the cache. Only for a write of the record's own scope. */
export async function reload<E extends ContactEntity>(client: QueryClient, ref: RecordRef<E>): Promise<Records[E]> {
  await client.cancelQueries({ queryKey: detailKey(ref), exact: true });
  const record = await API[ref.entity].get(ref.id);
  client.setQueryData(detailKey(ref), record);
  return record;
}

/**
 * Updates a record. `build` gets the record the write is made against and returns the patch, `null` for nothing to
 * send, or throws (`ChangedElsewhere`). A stale write reads the record again and runs `build` once more: it must
 * refuse whatever would overwrite a change made elsewhere. A record deleted by this window is left alone and
 * resolves with `null`.
 */
export function writeRecord<E extends ContactEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
  build: (current: Records[E]) => Patches[E] | null,
): Promise<Records[E] | null> {
  return inScope(client, scopeId(ref), async () => {
    if (isGone(ref)) return null;
    const attempt = async (current: Records[E]) => {
      const patch = build(current);
      if (patch === null) return current;
      const record = await API[ref.entity].update(ref.id, patch, current.updated_at);
      await store(client, ref, record);
      return record;
    };
    const cached = client.getQueryData<Records[E]>(detailKey(ref));
    try {
      return await attempt(cached ?? (await reload(client, ref)));
    } catch (error) {
      if (!isStale(error)) throw error;
      return attempt(await reload(client, ref));
    }
  });
}

const invalidateLists = (client: QueryClient, entity: ContactEntity) =>
  client.invalidateQueries({ queryKey: [entity, "list"] });

export type Creates = { person: PersonCreate_Deserialize; company: CompanyCreate_Deserialize };

export function createRecord<E extends ContactEntity>(
  client: QueryClient,
  entity: E,
  input: Creates[E],
): Promise<Records[E]> {
  return inScope(client, null, async () => {
    const record = (
      entity === "person"
        ? await unwrap(commands.personCreate(input as PersonCreate_Deserialize))
        : await unwrap(commands.companyCreate(input as CompanyCreate_Deserialize))
    ) as Records[E];
    client.setQueryData(detailKey({ entity, id: record.id }), record);
    void invalidateLists(client, entity);
    return record;
  });
}

function setArchived<E extends ContactEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
  archived: boolean,
): Promise<Records[E]> {
  return inScope(client, scopeId(ref), async () => {
    const record = await API[ref.entity][archived ? "archive" : "restore"](ref.id);
    await store(client, ref, record);
    void invalidateLists(client, ref.entity);
    return record;
  });
}

export const archiveRecord = <E extends ContactEntity>(client: QueryClient, ref: RecordRef<E>) =>
  setArchived(client, ref, true);

export const restoreRecord = <E extends ContactEntity>(client: QueryClient, ref: RecordRef<E>) =>
  setArchived(client, ref, false);

/** Hard delete. On success the unsaved state of the record is dropped; a refusal leaves everything as it was. */
export function deleteRecord(client: QueryClient, ref: RecordRef): Promise<void> {
  return inScope(client, scopeId(ref), async () => {
    markGone(ref);
    try {
      await API[ref.entity].remove(ref.id);
    } catch (error) {
      unmarkGone(ref);
      throw error;
    }
    forget(ref);
    await client.cancelQueries({ queryKey: detailKey(ref), exact: true });
    // A mounted page keeps what it shows until it navigates away (queries.ts).
    const query = client.getQueryCache().find({ queryKey: detailKey(ref), exact: true });
    if (query && query.getObserversCount() === 0) client.getQueryCache().remove(query);
    void invalidateLists(client, ref.entity);
  });
}

/** The writes of one record, for its page. */
export function useRecordWrites<E extends ContactEntity>(entity: E, id: string) {
  const client = useQueryClient();
  return useMemo(() => {
    const ref: RecordRef<E> = { entity, id };
    return {
      archive: () => archiveRecord(client, ref),
      restore: () => restoreRecord(client, ref),
      remove: () => deleteRecord(client, ref),
    };
  }, [client, entity, id]);
}

export function useCreateRecord<E extends ContactEntity>(entity: E) {
  const client = useQueryClient();
  return useMemo(() => (input: Creates[E]) => createRecord(client, entity, input), [client, entity]);
}
