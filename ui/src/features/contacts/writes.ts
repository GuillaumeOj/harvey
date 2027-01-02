/**
 * Every write of a record (person, company, client, matter) from this window (spec #58 decision 4). Plain functions over the `QueryClient`,
 * so a save can still run once its page is gone. One mutation scope per record: each write reads the cached record when
 * it starts, and its answer replaces the cache. Lists are read again by the write's `entity_changed`.
 */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { IpcError } from "@/lib/ipc";
import { refValueKeys } from "@/lib/reference/useRefList";
import { API, type Creates, type Patches, REMOVE } from "./api";
import { fieldsIdle } from "./autosave/fieldAutosave";
import { isNotFound, isStale, retryStale } from "./errors";
import { forget, isGone, markGone, unmarkGone } from "./gone";
import { type DeletableEntity, detailKey, type RecordEntity, type RecordRef, type Records, scopeId } from "./keys";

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

/** The cached record once the writes already asked for have ended, for an action that must follow them. */
export async function settledRecord<E extends RecordEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
): Promise<Records[E] | undefined> {
  // A field changed again during its save is only sent after it.
  await fieldsIdle(scopeId(ref));
  await inRecordScope(client, ref, async () => {});
  return client.getQueryData<Records[E]>(detailKey(ref));
}

/**
 * `inScope` for a write of `ref`. A record found deleted elsewhere is read again, so that its page says so without
 * waiting for the `entity_changed`.
 */
export function inRecordScope<T>(
  client: QueryClient,
  ref: RecordRef<RecordEntity>,
  write: () => Promise<T>,
): Promise<T> {
  return inScope(client, scopeId(ref), async () => {
    try {
      return await write();
    } catch (error) {
      if (isNotFound(error)) void client.invalidateQueries({ queryKey: detailKey(ref), exact: true });
      throw error;
    }
  });
}

/** What to say in `field` of a value deleted from its reference list meanwhile. The lists are read again. */
export function referenceMissing(client: QueryClient, field: string): IpcError {
  void client.invalidateQueries({ queryKey: refValueKeys.all });
  return new IpcError({ kind: "validation", field, key: "reference_missing" });
}

/**
 * After a `not_found` that does not say what is gone: the error to show in `field` for the record sent there, `null` when
 * it is still there.
 */
export async function recordMissing(ref: RecordRef<RecordEntity>, field: string): Promise<unknown> {
  try {
    await API[ref.entity].get(ref.id);
    return null;
  } catch (error) {
    if (!isNotFound(error)) return error;
    return new IpcError({ kind: "validation", field, key: "affiliation.party_gone" });
  }
}

/** Puts an answer in the cache, after cancelling a refetch that may have read the row before the write. */
export async function store<E extends RecordEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
  record: Records[E],
): Promise<void> {
  await client.cancelQueries({ queryKey: detailKey(ref), exact: true });
  client.setQueryData(detailKey(ref), record);
}

/** The stored record, read again into the cache. Only for a write of the record's own scope. */
export async function reload<E extends RecordEntity>(client: QueryClient, ref: RecordRef<E>): Promise<Records[E]> {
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
export function writeRecord<E extends RecordEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
  build: (current: Records[E]) => Patches[E] | null,
): Promise<Records[E] | null> {
  return inRecordScope(client, ref, async () => {
    if (isGone(ref)) return null;
    const attempt = async (current: Records[E]) => {
      const patch = build(current);
      if (patch === null) return current;
      const record = await API[ref.entity].update(ref.id, patch, current.updated_at);
      await store(client, ref, record);
      return record;
    };
    return retryStale(client.getQueryData<Records[E]>(detailKey(ref)), () => reload(client, ref), attempt);
  });
}

/**
 * Saves a form (a dialog) against the version it was opened on. Sent once, never retried over a change made
 * elsewhere: a stale one reads the record again, so that the form shows the stored values, and rejects. A record
 * deleted by this window is left alone and resolves with `null`.
 */
export function updateRecord<E extends RecordEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
  patch: Patches[E],
  expectedUpdatedAt: string,
): Promise<Records[E] | null> {
  return inRecordScope(client, ref, async () => {
    if (isGone(ref)) return null;
    try {
      const record = await API[ref.entity].update(ref.id, patch, expectedUpdatedAt);
      await store(client, ref, record);
      return record;
    } catch (error) {
      if (isStale(error)) await reload(client, ref);
      throw error;
    }
  });
}

/**
 * What to say of a write refused with `error` that sent a value of a reference list in `field`. `not_found` does not say
 * what is gone: when the record is still there, it is the value, deleted from its list meanwhile.
 */
export async function explainMissing(
  client: QueryClient,
  ref: RecordRef<RecordEntity>,
  field: string,
  error: unknown,
): Promise<unknown> {
  if (!isNotFound(error)) return error;
  try {
    await API[ref.entity].get(ref.id);
  } catch (unread) {
    return unread;
  }
  return referenceMissing(client, field);
}

export function createRecord<E extends RecordEntity>(
  client: QueryClient,
  entity: E,
  input: Creates[E],
): Promise<Records[E]> {
  return inScope(client, null, async () => {
    const record = await API[entity].create(input);
    client.setQueryData(detailKey({ entity, id: record.id }), record);
    return record;
  });
}

function setArchived<E extends RecordEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
  archived: boolean,
): Promise<Records[E]> {
  return inRecordScope(client, ref, async () => {
    const record = await API[ref.entity][archived ? "archive" : "restore"](ref.id);
    await store(client, ref, record);
    return record;
  });
}

export const archiveRecord = <E extends RecordEntity>(client: QueryClient, ref: RecordRef<E>) =>
  setArchived(client, ref, true);

export const restoreRecord = <E extends RecordEntity>(client: QueryClient, ref: RecordRef<E>) =>
  setArchived(client, ref, false);

/** Hard delete. On success the unsaved state of the record is dropped; a refusal leaves everything as it was. */
export function deleteRecord(client: QueryClient, ref: RecordRef<DeletableEntity>): Promise<void> {
  return inRecordScope(client, ref, async () => {
    markGone(ref);
    try {
      await REMOVE[ref.entity](ref.id);
    } catch (error) {
      unmarkGone(ref);
      throw error;
    }
    forget(ref);
    await client.cancelQueries({ queryKey: detailKey(ref), exact: true });
    // A mounted page keeps what it shows until it navigates away (queries.ts).
    const query = client.getQueryCache().find({ queryKey: detailKey(ref), exact: true });
    if (query && query.getObserversCount() === 0) client.getQueryCache().remove(query);
  });
}

/** Archive and restore of one record, for its page. */
export function useRecordWrites<E extends RecordEntity>(entity: E, id: string) {
  const client = useQueryClient();
  return useMemo(() => {
    const ref: RecordRef<E> = { entity, id };
    return {
      archive: () => archiveRecord(client, ref),
      restore: () => restoreRecord(client, ref),
    };
  }, [client, entity, id]);
}

/** The hard delete of one record, for its page. */
export function useDeleteRecord(entity: DeletableEntity, id: string) {
  const client = useQueryClient();
  return useCallback(() => deleteRecord(client, { entity, id }), [client, entity, id]);
}

export function useCreateRecord<E extends RecordEntity>(entity: E) {
  const client = useQueryClient();
  return useMemo(() => (input: Creates[E]) => createRecord(client, entity, input), [client, entity]);
}
